import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { stripMarkdownForSpeech } from "@/lib/speechText";

export const runtime = "nodejs";
export const maxDuration = 60;

const DEFAULT_VOICE = "bn-BD-NabanitaNeural";
const MALE_VOICE = "bn-BD-PradeepNeural";
const ALLOWED_VOICES = new Set([DEFAULT_VOICE, MALE_VOICE]);
const MAX_SPEECH_CHARS = 5000;

function resolveVoice(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_VOICE;

  const trimmed = value.trim();
  if (ALLOWED_VOICES.has(trimmed)) return trimmed;

  if (trimmed === "male" || trimmed === "পুরুষ") return MALE_VOICE;
  if (trimmed === "female" || trimmed === "নারী") return DEFAULT_VOICE;

  return DEFAULT_VOICE;
}

async function synthesizeSpeech(
  text: string,
  voice: string
): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 15000,
    synthesisTimeoutMs: 45000,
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

    return audio;
  } finally {
    tts.close();
  }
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

    if (!cleanText) {
      return NextResponse.json(
        { error: "শোনানোর জন্য কোনো লেখা পাওয়া যায়নি।" },
        { status: 400 }
      );
    }

    if (cleanText.length > MAX_SPEECH_CHARS) {
      return NextResponse.json(
        {
          error:
            "উত্তরটি ভয়েসে শোনানোর জন্য খুব বড়। অনুগ্রহ করে ছোট অংশে শুনুন।",
        },
        { status: 413 }
      );
    }

    const voice = resolveVoice(body.voice);
    console.log(
      `[tts] Synthesizing speech (voice=${voice}, chars=${cleanText.length})`
    );

    const audio = await synthesizeSpeech(cleanText, voice);

    console.log(
      `[tts] Speech generated successfully (voice=${voice}, bytes=${audio.length})`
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
      "[tts] Edge TTS synthesis failed:",
      err instanceof Error ? `${err.name}: ${err.message}` : String(err)
    );

    return NextResponse.json(
      { error: "ভয়েস তৈরি করা যায়নি।" },
      { status: 502 }
    );
  }
}
