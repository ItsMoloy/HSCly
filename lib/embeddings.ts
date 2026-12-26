import { geminiEmbed } from "./gemini";

export const EMBEDDING_API_BATCH_SIZE = 30;

export async function embedText(text: string): Promise<number[]> {
  const result = await geminiEmbed.embedContent({
    content: {
      role: "user",
      parts: [{ text }],
    },
    outputDimensionality: 768,
  });

  return result.embedding.values;
}

export async function embedMany(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  return geminiEmbed.embedMany({
    contents: texts,
    outputDimensionality: 768,
  });
}

export async function embedBatch(
  texts: string[]
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const embeddings: number[][] = [];

  for (
    let start = 0;
    start < texts.length;
    start += EMBEDDING_API_BATCH_SIZE
  ) {
    const batch = texts.slice(start, start + EMBEDDING_API_BATCH_SIZE);
    const batchEmbeddings = await embedMany(batch);
    embeddings.push(...batchEmbeddings);
  }

  return embeddings;
}
