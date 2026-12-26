import { config } from "dotenv";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const PROJECT_ROOT = process.cwd();
const CONVERTED_TXT_DIR = path.join(PROJECT_ROOT, "converted_txt");
const EMBEDDING_BATCH_DELAY_MS = 2000;
const EMBEDDING_DIMENSIONS = 768;
const MAX_RATE_LIMIT_RETRIES = 5;
const MAX_RATE_LIMIT_WAIT_MS = 120000;
const RATE_LIMIT_BASE_DELAY_MS = 15000;
const RATE_LIMIT_MAX_DELAY_MS = 120000;

// Load secrets before dynamically importing app modules such as lib/gemini.ts,
// which read environment variables at module evaluation time.
config({ path: path.join(PROJECT_ROOT, ".env.local"), quiet: true });

type SourceTxt = {
  relativePath: string;
  inputPath: string;
  fileName: string;
};

class DailyQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DailyQuotaExceededError";
  }
}

const naturalCollator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;

  const status = (error as { status?: unknown }).status;
  if (typeof status === "number") return status;

  const code = (error as { code?: unknown }).code;
  if (typeof code === "number") return code;

  return undefined;
}

function isRateLimitError(error: unknown): boolean {
  if (getErrorStatus(error) === 429) return true;

  return /RESOURCE_EXHAUSTED|rate limit exceeded|quota exceeded|too many requests|\b429\b/i.test(
    getErrorMessage(error)
  );
}

function getRetryDelayMs(error: unknown, retryNumber: number): number {
  const message = getErrorMessage(error);
  const retryDelayMatch = message.match(
    /retryDelay["']?\s*:\s*["'](\d+(?:\.\d+)?)s/i
  );

  if (retryDelayMatch) {
    const seconds = Number(retryDelayMatch[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.ceil(seconds * 1000);
    }
  }

  return Math.min(
    RATE_LIMIT_MAX_DELAY_MS,
    RATE_LIMIT_BASE_DELAY_MS * retryNumber
  );
}

async function withRateLimitRetry<T>(
  operationName: string,
  operation: () => Promise<T>
): Promise<T> {
  let retryNumber = 0;

  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (!isRateLimitError(error)) {
        throw error;
      }

      const delayMs = getRetryDelayMs(error, retryNumber + 1);

      if (delayMs > MAX_RATE_LIMIT_WAIT_MS) {
        throw new DailyQuotaExceededError(
          `Gemini rate limit requested a wait of ${Math.ceil(
            delayMs / 1000
          )} seconds (> ${MAX_RATE_LIMIT_WAIT_MS / 1000}s), which means the daily API quota is likely exhausted.`
        );
      }

      if (retryNumber >= MAX_RATE_LIMIT_RETRIES) {
        throw error;
      }

      retryNumber += 1;

      console.warn(
        `    Rate limit (429) during ${operationName}. Retry ${retryNumber}/${MAX_RATE_LIMIT_RETRIES} in ${Math.ceil(
          delayMs / 1000
        )}s...`
      );
      await sleep(delayMs);
    }
  }
}

async function collectTxtFiles(
  dir: string,
  relativeDir = ""
): Promise<SourceTxt[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: SourceTxt[] = [];

  for (const entry of entries) {
    const relativePath = relativeDir
      ? path.join(relativeDir, entry.name)
      : entry.name;
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      found.push(...(await collectTxtFiles(fullPath, relativePath)));
    } else if (
      entry.isFile() &&
      entry.name.toLowerCase().endsWith(".txt")
    ) {
      found.push({
        relativePath,
        inputPath: fullPath,
        fileName: entry.name,
      });
    }
  }

  return found;
}

async function main(): Promise<void> {
  // Imported after dotenv config so lib/gemini.ts sees GEMINI_API_KEY.
  const { chunkText } = await import("../lib/chunkText");
  const { EMBEDDING_API_BATCH_SIZE, embedMany } = await import(
    "../lib/embeddings"
  );
  const { getSupabaseServerClient } = await import("../lib/supabase");

  if (!existsSync(CONVERTED_TXT_DIR)) {
    throw new Error(
      "converted_txt/ folder not found. Run `npm run convert-pdfs` first."
    );
  }

  const txtFiles = (await collectTxtFiles(CONVERTED_TXT_DIR)).sort((a, b) =>
    naturalCompare(a.relativePath, b.relativePath)
  );

  console.log(`Source folder: ${path.relative(PROJECT_ROOT, CONVERTED_TXT_DIR)}/`);
  console.log(`Found ${txtFiles.length} .txt file(s) recursively.`);

  if (txtFiles.length === 0) {
    console.log("No .txt files found. Nothing to upload.");
    return;
  }

  const supabase = getSupabaseServerClient();

  console.log(
    `Batch embedding: ${EMBEDDING_API_BATCH_SIZE} chunks per single batchEmbedContents request, delay between batches: ${
      EMBEDDING_BATCH_DELAY_MS / 1000
    }s`
  );

  let uploadedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let totalChunksInserted = 0;
  let stoppedForQuota = false;

  for (let fileIndex = 0; fileIndex < txtFiles.length; fileIndex += 1) {
    const file = txtFiles[fileIndex];
    const progress = `[${fileIndex + 1}/${txtFiles.length}]`;
    let insertedDocumentId: string | null = null;

    console.log(
      `\n${progress} Checking: ${file.relativePath} [filename=${file.fileName}]`
    );

    try {
      // Verify existing documents by looking at their actual chunks. Documents
      // with 0 chunks are leftovers from an interrupted upload and are removed
      // so this file can be uploaded cleanly.
      const { data: matchingDocs, error: matchingDocsError } = await supabase
        .from("documents")
        .select("id")
        .eq("filename", file.fileName);

      if (matchingDocsError) {
        throw new Error(
          `Could not check documents table: ${matchingDocsError.message}`
        );
      }

      let hasUploadedChunks = false;
      let existingChunkCount = 0;

      for (const existingDoc of matchingDocs ?? []) {
        const existingDocumentId = String(existingDoc.id);
        const { count, error: chunkCountError } = await supabase
          .from("chunks")
          .select("*", { count: "exact", head: true })
          .eq("document_id", existingDocumentId);

        if (chunkCountError) {
          throw new Error(
            `Could not count chunks for document ${existingDocumentId}: ${chunkCountError.message}`
          );
        }

        const chunkCount = count ?? 0;

        if (chunkCount > 0) {
          hasUploadedChunks = true;
          existingChunkCount += chunkCount;
          console.log(
            `  Verified existing document ${existingDocumentId} has ${chunkCount} chunk(s).`
          );
        } else {
          console.log(
            `  Found empty document record ${existingDocumentId} with 0 chunks; deleting it so this file can be re-uploaded...`
          );

          const { error: deleteEmptyError } = await supabase
            .from("documents")
            .delete()
            .eq("id", existingDocumentId);

          if (deleteEmptyError) {
            throw new Error(
              `Failed to delete empty document record ${existingDocumentId}: ${deleteEmptyError.message}`
            );
          }

          console.log(
            `  Deleted empty document record ${existingDocumentId}.`
          );
        }
      }

      if (hasUploadedChunks) {
        skippedCount += 1;
        console.log(
          `${progress} Skipping (already uploaded with ${existingChunkCount} chunk(s)): ${file.relativePath}`
        );
        continue;
      }

      console.log(
        `${progress} Uploading: ${file.relativePath} [filename=${file.fileName}]`
      );

      const text = await readFile(file.inputPath, "utf8");
      if (!text.trim()) {
        throw new Error("File contains no text.");
      }

      const chunks = chunkText(text);
      if (chunks.length === 0) {
        throw new Error("Chunking produced no chunks.");
      }

      console.log(
        `  Read ${text.length.toLocaleString()} chars -> ${chunks.length} chunk(s)`
      );

      const { data: doc, error: docError } = await supabase
        .from("documents")
        .insert({ filename: file.fileName })
        .select("id")
        .single();

      if (docError || !doc?.id) {
        throw new Error(
          `Failed to insert document record: ${
            docError?.message ?? "no document id returned"
          }`
        );
      }

      const documentId = String(doc.id);
      insertedDocumentId = documentId;
      console.log(`  Inserted document record: ${documentId}`);

      const totalBatches = Math.ceil(
        chunks.length / EMBEDDING_API_BATCH_SIZE
      );
      const embeddings: number[][] = [];

      for (
        let batchIndex = 0;
        batchIndex < totalBatches;
        batchIndex += 1
      ) {
        const start = batchIndex * EMBEDDING_API_BATCH_SIZE;
        const end = Math.min(
          start + EMBEDDING_API_BATCH_SIZE,
          chunks.length
        );
        const batch = chunks.slice(start, end);

        console.log(
          `  Embedding batch ${batchIndex + 1}/${totalBatches}: ${
            batch.length
          } chunk(s) (${
            start + 1
          }-${end} of ${chunks.length}) in one batchEmbedContents request...`
        );

        const batchEmbeddings = await withRateLimitRetry(
          `embedding batch ${batchIndex + 1}/${totalBatches}`,
          () => embedMany(batch)
        );

        if (batchEmbeddings.length !== batch.length) {
          throw new Error(
            `Embedding batch returned ${batchEmbeddings.length} vectors for ${batch.length} chunks.`
          );
        }

        for (let i = 0; i < batchEmbeddings.length; i += 1) {
          const embedding = batchEmbeddings[i];
          if (
            !Array.isArray(embedding) ||
            embedding.length !== EMBEDDING_DIMENSIONS
          ) {
            throw new Error(
              `Chunk ${start + i + 1} has invalid embedding dimension: ${
                Array.isArray(embedding) ? embedding.length : "not an array"
              } (expected ${EMBEDDING_DIMENSIONS})`
            );
          }
        }

        embeddings.push(...batchEmbeddings);

        if (batchIndex < totalBatches - 1) {
          console.log(
            `  Waiting ${EMBEDDING_BATCH_DELAY_MS / 1000} seconds before next batch...`
          );
          await sleep(EMBEDDING_BATCH_DELAY_MS);
        }
      }

      const rows = chunks.map((content, i) => ({
        document_id: documentId,
        content,
        chunk_index: i,
        embedding: embeddings[i],
      }));

      console.log(`  Inserting ${rows.length} chunk(s) into chunks table...`);

      const { error: chunksError } = await supabase
        .from("chunks")
        .insert(rows);

      if (chunksError) {
        throw new Error(`Failed to insert chunks: ${chunksError.message}`);
      }

      insertedDocumentId = null;
      uploadedCount += 1;
      totalChunksInserted += rows.length;

      console.log(
        `${progress} Uploaded: ${file.relativePath} (${rows.length} chunks)`
      );
    } catch (error) {
      failedCount += 1;
      console.error(`${progress} Failed: ${file.relativePath}`);
      console.error(`  ${getErrorMessage(error)}`);

      if (insertedDocumentId) {
        console.log(
          `  Cleaning up document record ${insertedDocumentId} and any partial chunks...`
        );

        const { error: cleanupError } = await supabase
          .from("documents")
          .delete()
          .eq("id", insertedDocumentId);

        if (cleanupError) {
          console.error(
            `  Warning: cleanup failed for document ${insertedDocumentId}: ${cleanupError.message}`
          );
        }
      }

      if (error instanceof DailyQuotaExceededError) {
        stoppedForQuota = true;
        console.error(`\nStopping upload early: ${error.message}`);
        console.error(
          "No long sleep was attempted. Run `npm run upload-txt` again after the quota resets or with another API key."
        );
        break;
      }
    }
  }

  console.log(
    `\nFinished: ${uploadedCount} uploaded, ${skippedCount} skipped, ${failedCount} failed, ${totalChunksInserted} total chunks inserted${
      stoppedForQuota ? " (stopped early due to daily quota)" : ""
    }.`
  );

  if (failedCount > 0 || stoppedForQuota) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`\nUpload stopped: ${getErrorMessage(error)}`);
  process.exitCode = 1;
});
