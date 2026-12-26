import { config } from "dotenv";
import { FileState, GoogleGenAI } from "@google/genai";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";

const PROJECT_ROOT = process.cwd();

config({ path: path.join(PROJECT_ROOT, ".env.local"), quiet: true });

const RAW_PDFS_DIR = path.join(PROJECT_ROOT, "raw_pdfs");
const CONVERTED_TXT_DIR = path.join(PROJECT_ROOT, "converted_txt");
const PRIMARY_MODEL =
  process.env.GEMINI_PDF_MODEL?.trim() || "gemini-2.5-flash";
const FALLBACK_MODELS = ["gemini-3.5-flash-lite"];
const DELAY_BETWEEN_FILES_MS = 5000;
const MAX_OUTPUT_TOKENS = 65536;
const MAX_PAGES_SINGLE_REQUEST = 50;
const SPLIT_CHUNK_PAGES = 30;
const MIN_CHARS_PER_PAGE = 50;
const MAX_RATE_LIMIT_RETRIES = 5;
const RATE_LIMIT_BASE_DELAY_MS = 15000;
const RATE_LIMIT_MAX_DELAY_MS = 120000;
const EXTRACTION_PROMPT =
  "Extract every single word, heading, table, and math/physics formula from this PDF accurately in clean Unicode Bengali and English. Preserve the exact content without summarizing, skipping, or adding anything.";

let activeModel = PRIMARY_MODEL;

type SourcePdf = {
  relativePath: string;
  inputPath: string;
};

type PendingFile = {
  relativePath: string;
  inputPath: string;
  outputPath: string;
};

type PdfChunk = {
  path: string;
  startPage: number;
  endPage: number;
};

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

function isGeminiAuthError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 401 || status === 403) return true;

  return /API key not valid|UNAUTHENTICATED|ACCESS_TOKEN_TYPE_UNSUPPORTED|PERMISSION_DENIED/i.test(
    getErrorMessage(error)
  );
}

function isRateLimitError(error: unknown): boolean {
  if (getErrorStatus(error) === 429) return true;

  return /RESOURCE_EXHAUSTED|rate limit exceeded|quota exceeded|too many requests|\b429\b/i.test(
    getErrorMessage(error)
  );
}

function isModelUnavailableError(error: unknown): boolean {
  const message = getErrorMessage(error);
  if (/no longer available to new users/i.test(message)) return true;

  return (
    getErrorStatus(error) === 404 &&
    (/models\/[\w.-]+/i.test(message) || /NOT_FOUND/i.test(message))
  );
}

function isMaxTokensError(error: unknown): boolean {
  return /finishReason=MAX_TOKENS|MAX_TOKENS/i.test(getErrorMessage(error));
}

function getRetryDelayMs(error: unknown, retryNumber: number): number {
  const message = getErrorMessage(error);
  const retryDelayMatch = message.match(
    /retryDelay["']?\s*:\s*["'](\d+(?:\.\d+)?)s/i
  );

  if (retryDelayMatch) {
    const seconds = Number(retryDelayMatch[1]);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.ceil(seconds * 1000) + 1000;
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
      if (!isRateLimitError(error) || retryNumber >= MAX_RATE_LIMIT_RETRIES) {
        throw error;
      }

      retryNumber += 1;
      const delayMs = getRetryDelayMs(error, retryNumber);

      console.warn(
        `  Rate limit (429) during ${operationName}. Retry ${retryNumber}/${MAX_RATE_LIMIT_RETRIES} in ${Math.ceil(
          delayMs / 1000
        )}s...`
      );
      await sleep(delayMs);
    }
  }
}

async function collectPdfFiles(
  dir: string,
  relativeDir = ""
): Promise<SourcePdf[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: SourcePdf[] = [];

  for (const entry of entries) {
    const relativePath = relativeDir
      ? path.join(relativeDir, entry.name)
      : entry.name;
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      found.push(...(await collectPdfFiles(fullPath, relativePath)));
    } else if (
      entry.isFile() &&
      entry.name.toLowerCase().endsWith(".pdf")
    ) {
      found.push({
        relativePath,
        inputPath: fullPath,
      });
    }
  }

  return found;
}

function getOutputPath(relativePdfPath: string): string {
  const parsed = path.parse(relativePdfPath);
  return path.join(CONVERTED_TXT_DIR, parsed.dir, `${parsed.name}.txt`);
}

async function generateExtraction(
  ai: GoogleGenAI,
  fileUri: string,
  mimeType: string
) {
  const candidateModels = Array.from(
    new Set([activeModel, ...FALLBACK_MODELS])
  );

  for (let index = 0; index < candidateModels.length; index += 1) {
    const model = candidateModels[index];

    try {
      const response = await withRateLimitRetry(
        `Gemini extraction (${model})`,
        () =>
          ai.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    fileData: {
                      fileUri,
                      mimeType,
                    },
                  },
                  { text: EXTRACTION_PROMPT },
                ],
              },
            ],
            config: {
              temperature: 0,
              maxOutputTokens: MAX_OUTPUT_TOKENS,
            },
          })
      );

      if (model !== activeModel) {
        console.warn(
          `  Switching to ${model} for this and remaining PDFs.`
        );
        activeModel = model;
      }

      return { response, model };
    } catch (error) {
      const nextModel = candidateModels[index + 1];

      if (nextModel && isModelUnavailableError(error)) {
        console.warn(
          `  Model ${model} is unavailable for this API key; trying ${nextModel}...`
        );
        continue;
      }

      throw error;
    }
  }

  throw new Error("No Gemini model was available for extraction.");
}

async function extractPdfText(
  ai: GoogleGenAI,
  pdfPath: string
): Promise<string> {
  const displayName = path.basename(pdfPath);

  let file = await withRateLimitRetry("PDF upload", () =>
    ai.files.upload({
      file: pdfPath,
      config: {
        mimeType: "application/pdf",
        displayName,
      },
    })
  );

  const uploadedName = file.name;

  try {
    let attempts = 0;

    while (file.state === FileState.PROCESSING) {
      const fileName = file.name;
      if (!fileName) {
        throw new Error("Uploaded PDF has no file name.");
      }
      if (attempts >= 150) {
        throw new Error(
          "Timed out waiting for Gemini to finish processing the PDF."
        );
      }

      attempts += 1;
      await sleep(2000);
      file = await withRateLimitRetry("file status check", () =>
        ai.files.get({ name: fileName })
      );
    }

    if (file.state === FileState.FAILED) {
      throw new Error(
        `Gemini failed to process the PDF: ${
          file.error?.message ?? "unknown error"
        }`
      );
    }

    if (!file.uri) {
      throw new Error("Uploaded PDF has no file URI.");
    }

    const { response, model } = await generateExtraction(
      ai,
      file.uri,
      file.mimeType ?? "application/pdf"
    );

    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason && String(finishReason) !== "STOP") {
      throw new Error(
        `Gemini (${model}) stopped before finishing (finishReason=${String(
          finishReason
        )}). Increase capacity or split this PDF and run again.`
      );
    }

    const extractedText = response.text;
    if (!extractedText || !extractedText.trim()) {
      throw new Error(`Gemini (${model}) returned no text for this PDF.`);
    }

    return extractedText;
  } finally {
    if (uploadedName) {
      try {
        await ai.files.delete({ name: uploadedName });
      } catch (cleanupError) {
        console.warn(
          `  Warning: could not delete uploaded file ${uploadedName}: ${getErrorMessage(
            cleanupError
          )}`
        );
      }
    }
  }
}

async function getPdfPageCount(pdfPath: string): Promise<number> {
  const bytes = await readFile(pdfPath);
  const document = await PDFDocument.load(bytes);

  return document.getPageCount();
}

async function splitPdfIntoChunks(
  pdfPath: string,
  chunkSize: number,
  outputDir: string
): Promise<PdfChunk[]> {
  const bytes = await readFile(pdfPath);
  const source = await PDFDocument.load(bytes);
  const totalPages = source.getPageCount();
  const baseName = path.parse(pdfPath).name;
  const chunks: PdfChunk[] = [];

  for (let start = 0; start < totalPages; start += chunkSize) {
    const end = Math.min(start + chunkSize, totalPages);
    const target = await PDFDocument.create();
    const pageIndices = Array.from(
      { length: end - start },
      (_, index) => start + index
    );
    const copiedPages = await target.copyPages(source, pageIndices);

    for (const page of copiedPages) {
      target.addPage(page);
    }

    const chunkPath = path.join(
      outputDir,
      `${baseName}__pages_${start + 1}-${end}.pdf`
    );

    await writeFile(chunkPath, await target.save());
    chunks.push({
      path: chunkPath,
      startPage: start + 1,
      endPage: end,
    });
  }

  return chunks;
}

async function extractPdfInChunks(
  ai: GoogleGenAI,
  pdfPath: string,
  totalPages: number,
  requestedChunkPages: number
): Promise<string> {
  const chunkPages = Math.max(
    1,
    Math.min(requestedChunkPages, SPLIT_CHUNK_PAGES)
  );
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "hsc-pdf-chunk-"));
  const fileName = path.basename(pdfPath);

  try {
    const chunks = await splitPdfIntoChunks(pdfPath, chunkPages, tempDir);

    console.log(
      `  Splitting ${fileName} (${totalPages} pages) into ${chunks.length} part(s): ${chunks
        .map((chunk) => `${chunk.startPage}-${chunk.endPage}`)
        .join(", ")}`
    );

    const parts: string[] = [];

    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];

      console.log(
        `  Extracting part ${index + 1}/${chunks.length}: pages ${chunk.startPage}-${chunk.endPage}`
      );

      const partText = await extractPdfText(ai, chunk.path);
      parts.push(partText);

      if (index < chunks.length - 1) {
        console.log(
          `  Waiting ${DELAY_BETWEEN_FILES_MS / 1000} seconds before next part...`
        );
        await sleep(DELAY_BETWEEN_FILES_MS);
      }
    }

    return parts.join("\n\n");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function extractPdfWithChunking(
  ai: GoogleGenAI,
  pdfPath: string
): Promise<string> {
  const totalPages = await getPdfPageCount(pdfPath);

  if (totalPages > MAX_PAGES_SINGLE_REQUEST) {
    console.log(
      `  PDF has ${totalPages} pages (over ${MAX_PAGES_SINGLE_REQUEST}); splitting before extraction.`
    );
    return extractPdfInChunks(
      ai,
      pdfPath,
      totalPages,
      SPLIT_CHUNK_PAGES
    );
  }

  try {
    const extractedText = await extractPdfText(ai, pdfPath);

    if (
      totalPages >= 2 &&
      extractedText.trim().length < totalPages * MIN_CHARS_PER_PAGE
    ) {
      console.warn(
        `  Extracted text looks incomplete (${extractedText.trim().length} chars for ${totalPages} pages); splitting and retrying...`
      );
      return extractPdfInChunks(
        ai,
        pdfPath,
        totalPages,
        Math.ceil(totalPages / 2)
      );
    }

    return extractedText;
  } catch (error) {
    if (isMaxTokensError(error) && totalPages > 1) {
      console.warn(
        `  Extraction hit MAX_TOKENS (${totalPages} pages); splitting and retrying...`
      );
      return extractPdfInChunks(
        ai,
        pdfPath,
        totalPages,
        Math.ceil(totalPages / 2)
      );
    }

    throw error;
  }
}

async function main(): Promise<void> {
  await mkdir(RAW_PDFS_DIR, { recursive: true });
  await mkdir(CONVERTED_TXT_DIR, { recursive: true });

  console.log(`Input folder:  ${path.relative(PROJECT_ROOT, RAW_PDFS_DIR)}/`);
  console.log(
    `Output folder: ${path.relative(PROJECT_ROOT, CONVERTED_TXT_DIR)}/`
  );
  console.log(
    `Model: ${PRIMARY_MODEL} (fallback: ${FALLBACK_MODELS.join(", ")}), maxOutputTokens: ${MAX_OUTPUT_TOKENS}`
  );

  const pdfFiles = (await collectPdfFiles(RAW_PDFS_DIR)).sort((a, b) =>
    naturalCompare(a.relativePath, b.relativePath)
  );

  if (pdfFiles.length === 0) {
    console.log(
      "No PDF files found in raw_pdfs/. Add your PDFs there and run `npm run convert-pdfs` again."
    );
    return;
  }

  console.log(`Found ${pdfFiles.length} PDF file(s) recursively.`);

  const pendingFiles: PendingFile[] = [];

  for (const pdf of pdfFiles) {
    const outputPath = getOutputPath(pdf.relativePath);

    if (existsSync(outputPath)) {
      console.log(`Skipping (already converted): ${pdf.relativePath}`);
      continue;
    }

    pendingFiles.push({
      relativePath: pdf.relativePath,
      inputPath: pdf.inputPath,
      outputPath,
    });
  }

  if (pendingFiles.length === 0) {
    console.log("All PDF files are already converted. Nothing to do.");
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is missing. Add it to .env.local before running this script."
    );
  }

  const ai = new GoogleGenAI({ apiKey });

  console.log(
    `Converting ${pendingFiles.length} PDF(s) in natural numeric order...`
  );

  let converted = 0;
  let failed = 0;

  for (let index = 0; index < pendingFiles.length; index += 1) {
    const { relativePath, inputPath, outputPath } = pendingFiles[index];
    const progress = `${index + 1}/${pendingFiles.length}`;

    console.log(`\n[${progress}] Uploading and extracting: ${relativePath}`);

    try {
      const extractedText = await extractPdfWithChunking(ai, inputPath);
      await mkdir(path.dirname(outputPath), { recursive: true });
      await writeFile(outputPath, extractedText, "utf8");
      converted += 1;
      console.log(`Converted ${progress}: ${relativePath}`);
      console.log(
        `Saved: ${path.relative(PROJECT_ROOT, outputPath)} (${extractedText.length.toLocaleString()} chars)`
      );
    } catch (error) {
      failed += 1;
      console.error(`Failed (${progress}): ${relativePath}`);
      console.error(`  ${getErrorMessage(error)}`);

      if (isGeminiAuthError(error)) {
        console.error(
          "Gemini API key was rejected. Fix GEMINI_API_KEY in .env.local and run the script again."
        );
        break;
      }
    }

    if (index < pendingFiles.length - 1) {
      console.log(
        `Waiting ${DELAY_BETWEEN_FILES_MS / 1000} seconds before the next file...`
      );
      await sleep(DELAY_BETWEEN_FILES_MS);
    }
  }

  const notAttempted = pendingFiles.length - converted - failed;
  console.log(
    `\nFinished: ${converted} converted, ${failed} failed, ${notAttempted} not attempted.`
  );

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`\nConverter stopped: ${getErrorMessage(error)}`);
  process.exitCode = 1;
});
