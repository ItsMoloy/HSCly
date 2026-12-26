import { GoogleGenAI } from "@google/genai";

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const CHAT_MODEL = "gemini-2.5-flash";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY!,
});

export const geminiEmbed = {
  async embedContent({
    content,
    outputDimensionality,
  }: {
    content: {
      role: string;
      parts: { text: string }[];
    };
    outputDimensionality?: number;
  }) {
    const text = content.parts.map((part) => part.text).join("");

    const response = await ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: text,
      config: {
        outputDimensionality,
      },
    });

    return {
      embedding: {
        values: response.embeddings?.[0]?.values ?? [],
      },
    };
  },

  async embedMany({
    contents,
    outputDimensionality,
  }: {
    contents: string[];
    outputDimensionality?: number;
  }) {
    if (contents.length === 0) return [];

    // The SDK sends `contents` arrays to Gemini's batchEmbedContents endpoint,
    // embedding every item in a single API request.
    const response = await ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: contents.map((text) => ({
        role: "user",
        parts: [{ text }],
      })),
      config: {
        outputDimensionality,
      },
    });

    return (response.embeddings ?? []).map(
      (embedding) => embedding.values ?? []
    );
  },
};

const CHAT_MODELS = [CHAT_MODEL, "gemini-3.5-flash-lite"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const geminiChat = {
  async generateContent({
    prompt,
    systemInstruction,
  }: {
    prompt: string;
    systemInstruction?: string;
  }) {
    let lastError: unknown;

    for (const model of CHAT_MODELS) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: systemInstruction ? { systemInstruction } : undefined,
          });

          return {
            response: {
              text: () => response.text ?? "",
            },
          };
        } catch (err) {
          lastError = err;
          const status = (err as { status?: number })?.status;

          if (status === 404) break; // model not available, try the next one
          if (status !== 503 && status !== 429 && status !== 500) throw err;

          await sleep(1000 * attempt);
        }
      }
    }

    throw lastError;
  },
};
