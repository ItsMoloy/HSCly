import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const EXTENSION_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
};

function pickExtension(file: File, mimeType: string): string {
  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop()?.toLowerCase()
    : undefined;
  if (nameExt && /^[a-z0-9]{2,5}$/.test(nameExt)) return nameExt;

  const baseMime = mimeType.split(";")[0].trim().toLowerCase();
  return EXTENSION_BY_MIME[baseMime] ?? "webm";
}

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "GROQ_API_KEY is not configured" },
        { status: 500 }
      );
    }

    const formData = await req.formData();
    const audio = formData.get("audio") ?? formData.get("file");

    if (!(audio instanceof File)) {
      return NextResponse.json(
        { error: "audio file is required" },
        { status: 400 }
      );
    }

    if (audio.size === 0) {
      return NextResponse.json(
        { error: "Audio recording is empty" },
        { status: 400 }
      );
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "Audio file is too large (max 25MB)" },
        { status: 413 }
      );
    }

    const mimeType = audio.type || "audio/webm";
    const extension = pickExtension(audio, mimeType);

    const groqForm = new FormData();
    groqForm.append(
      "file",
      audio,
      audio.name || `voice.${extension}`
    );
    groqForm.append("model", "whisper-large-v3");
    groqForm.append("language", "bn");
    groqForm.append("response_format", "json");

    const groqRes = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: groqForm,
      }
    );

    const data = await groqRes.json().catch(() => null);

    if (!groqRes.ok) {
      console.error("GROQ TRANSCRIPTION ERROR:", data);
      return NextResponse.json(
        {
          error:
            (typeof data?.error?.message === "string" &&
              data.error.message) ||
            "Voice transcription failed",
        },
        { status: groqRes.status }
      );
    }

    const text =
      typeof data?.text === "string" ? data.text.trim() : "";

    return NextResponse.json({ text });
  } catch (err) {
    console.error("VOICE API ERROR:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Voice transcription failed",
      },
      { status: 500 }
    );
  }
}
