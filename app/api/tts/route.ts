import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { stripMarkdownForSpeech } from "@/lib/speechText";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEFAULT_VOICE = "bn-BD-NabanitaNeural";
const MALE_VOICE = "bn-BD-PradeepNeural";
const ALLOWED_VOICES = new Set([DEFAULT_VOICE, MALE_VOICE]);
const MAX_SPEECH_CHARS = 800;
const GOOGLE_TTS_MAX_CHARS = 180;
const GOOGLE_TTS_TIMEOUT_MS = 8000;

function resolveVoice(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_VOICE;

  const trimmed = value.trim();
  if (ALLOWED_VOICES.has(trimmed)) return trimmed;

  if (trimmed === "male" || trimmed === "পুরুষ") return MALE_VOICE;
  if (trimmed === "female" || trimmed === "নারী") return DEFAULT_VOICE;

  return DEFAULT_VOICE;
}

function isValidMp3Buffer(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;

  // ID3v2 tag.
  if (buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33) {
    return true;
  }

  // MPEG audio frame sync.
  return buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
}

function limitSpeechText(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;

  const candidate = normalized.slice(0, maxChars);
  const lastSentenceEnd = Math.max(
    candidate.lastIndexOf("।"),
    candidate.lastIndexOf("."),
    candidate.lastIndexOf("!"),
    candidate.lastIndexOf("?")
  );

  if (lastSentenceEnd >= Math.floor(maxChars * 0.5)) {
    return candidate.slice(0, lastSentenceEnd + 1).trim();
  }

  return candidate.trim();
}

function splitForGoogleTts(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const chunks: string[] = [];
  let remaining = normalized;

  while (remaining.length > maxChars) {
    const candidate = remaining.slice(0, maxChars);
    const boundary = Math.max(
      candidate.lastIndexOf("।"),
      candidate.lastIndexOf("."),
      candidate.lastIndexOf("!"),
      candidate.lastIndexOf("?"),
      candidate.lastIndexOf(" ")
    );

    const cut =
      boundary >= Math.floor(maxChars * 0.5) ? boundary + 1 : maxChars;
    const chunk = remaining.slice(0, cut).trim();

    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

async function synthesizeEdgeSpeech(
  text: string,
  voice: string
): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 10000,
    synthesisTimeoutMs: 15000,
  });

  try {
    await tts.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
    );

    const { audioStream } = tts.toStream(text, { rate: 0.95 });
    const chunks: Buffer[] = [];

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let ended = false;

      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        if (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        } else {
          resolve();
        }
      };

      audioStream.on("data", (chunk: Buffer | Uint8Array | string) => {
        chunks.push(
          typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk)
        );
      });

      audioStream.once("end", () => {
        ended = true;
        finish();
      });

      audioStream.once("error", (streamError) => finish(streamError));

      audioStream.once("close", () => {
        if (!ended) {
          finish(new Error("Edge TTS audio stream closed before completion."));
        }
      });
    });

    const audio = Buffer.concat(chunks);

    if (audio.length === 0) {
      throw new Error("Edge TTS returned empty audio.");
    }

    if (!isValidMp3Buffer(audio)) {
      throw new Error("Edge TTS returned invalid MP3 audio bytes.");
    }

    return audio;
  } finally {
    tts.close();
  }
}

async function fetchGoogleTtsChunk(chunk: string): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=bn&client=tw-ob&q=${encodeURIComponent(
    chunk
  )}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GOOGLE_TTS_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "audio/mpeg,audio/*;q=0.9,*/*;q=0.8",
        Referer: "https://translate.google.com/",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      },
      cache: "no-store",
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Google TTS returned HTTP ${response.status}.`);
    }

    const audio = Buffer.from(await response.arrayBuffer());

    if (audio.length === 0) {
      throw new Error("Google TTS returned empty audio.");
    }

    if (!isValidMp3Buffer(audio)) {
      throw new Error("Google TTS returned invalid MP3 audio bytes.");
    }

    return audio;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function synthesizeGoogleSpeech(text: string): Promise<Buffer> {
  const chunks = splitForGoogleTts(text, GOOGLE_TTS_MAX_CHARS);

  if (chunks.length === 0) {
    throw new Error("No text chunks available for Google TTS.");
  }

  const audioChunks: Buffer[] = [];

  for (const chunk of chunks) {
    audioChunks.push(await fetchGoogleTtsChunk(chunk));
  }

  const audio = Buffer.concat(audioChunks);

  if (audio.length === 0) {
    throw new Error("Google TTS returned empty audio.");
  }

  return audio;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "অনুরোধটি সঠিকভাবে পাঠানো হয়নি।" },
        { status: 400 }
      );
    }

    const rawText = typeof body.text === "string" ? body.text : "";
    const cleanText = stripMarkdownForSpeech(rawText);
    const speechText = limitSpeechText(cleanText, MAX_SPEECH_CHARS);

    if (!speechText) {
      return NextResponse.json(
        { error: "শোনানোর জন্য কোনো লেখা পাওয়া যায়নি।" },
        { status: 400 }
      );
    }

    const voice = resolveVoice(body.voice);
    console.log(
      `[tts] Synthesizing speech (voice=${voice}, chars=${speechText.length}, originalChars=${cleanText.length})`
    );

    let audio: Buffer;
    let engine = "edge";

    try {
      audio = await synthesizeEdgeSpeech(speechText, voice);
    } catch (edgeError) {
      engine = "google";
      const edgeMessage =
        edgeError instanceof Error ? edgeError.message : String(edgeError);
      console.warn(
        `[tts] Edge TTS failed (${edgeMessage}); falling back to Google Translate TTS.`
      );
      audio = await synthesizeGoogleSpeech(speechText);
    }

    console.log(
      `[tts] Speech generated successfully (engine=${engine}, voice=${voice}, bytes=${audio.length})`
    );

    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audio.length),
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (err) {
    console.error(
      "[tts] Speech synthesis failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    );

    return NextResponse.json(
      { error: "ভয়েস তৈরি করা যায়নি।" },
      { status: 502 }
    );
  }
}
