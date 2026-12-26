"use client";

import { useEffect, useRef, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import type { ChatMessage } from "@/lib/types";
import PaymentModal from "@/components/PaymentModal";

type Message = ChatMessage & {
  id: string;
  sources?: string[];
};

const SUGGESTIONS = [
  "বইয়ের গুরুত্বপূর্ণ বিষয়গুলো সংক্ষেপে বলো",
  "এই বিষয়টি সহজ ভাষায় ব্যাখ্যা করো",
  "পরীক্ষার জন্য গুরুত্বপূর্ণ পয়েন্টগুলো কী কী?",
];

const ERROR_REPLY =
  "দুঃখিত, এই মুহূর্তে উত্তর দেওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।";

const DEVICE_ID_KEY = "hsc_tutor_device_id";
const AUTO_SPEAK_KEY = "hsc_auto_speak";

let messageCounter = 0;

function createMessageId(): string {
  messageCounter += 1;
  return `${Date.now()}-${messageCounter}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function getInitialAutoSpeak(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const stored = localStorage.getItem(AUTO_SPEAK_KEY);
    return stored === null ? true : stored === "1";
  } catch {
    return true;
  }
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, "")
    .replace(/```/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/`/g, "")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/#+\s*/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*[-]{3,}\s*$/gm, "")
    .replace(/(^|\s)-(\s|$)/g, "$1$2")
    .replace(/\*+/g, "")
    .replace(/[#*`]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function getSpeechVoices(): Promise<SpeechSynthesisVoice[]> {
  return new Promise((resolve) => {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      resolve([]);
      return;
    }

    const synth = window.speechSynthesis;
    const existing = synth.getVoices();

    if (existing.length > 0) {
      resolve(existing);
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      synth.removeEventListener("voiceschanged", finish);
      resolve(synth.getVoices());
    };

    synth.addEventListener("voiceschanged", finish);
    window.setTimeout(finish, 1000);
  });
}

function selectBengaliVoice(
  voices: SpeechSynthesisVoice[]
): SpeechSynthesisVoice | null {
  const bengaliVoices = voices.filter((voice) =>
    voice.lang.toLowerCase().replace("_", "-").startsWith("bn")
  );

  const normalized = (voice: SpeechSynthesisVoice) =>
    voice.lang.toLowerCase().replace("_", "-");

  return (
    bengaliVoices.find((voice) => normalized(voice) === "bn-bd") ??
    bengaliVoices.find((voice) => normalized(voice) === "bn-in") ??
    bengaliVoices.find((voice) => normalized(voice).startsWith("bn")) ??
    null
  );
}

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;

    const id =
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";

  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
  ];

  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

function extensionFromMimeType(mimeType: string): string {
  const base = mimeType.toLowerCase();
  if (base.includes("webm")) return "webm";
  if (base.includes("mp4")) return "mp4";
  if (base.includes("m4a")) return "m4a";
  if (base.includes("ogg")) return "ogg";
  if (base.includes("wav")) return "wav";
  if (base.includes("mpeg")) return "mp3";
  return "webm";
}

function toBengaliDigits(value: number): string {
  return String(value).replace(/\d/g, (digit) => "০১২৩৪৫৬৭৮৯"[Number(digit)]);
}

export default function Home() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [freeRemaining, setFreeRemaining] = useState<number | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState("none");

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const [autoSpeak, setAutoSpeak] = useState<boolean>(getInitialAutoSpeak);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const unmountedRef = useRef(false);
  const speechTokenRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      speechTokenRef.current += 1;

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      utteranceRef.current = null;

      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    };
  }, []);

  function stopSpeaking() {
    speechTokenRef.current += 1;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    utteranceRef.current = null;
    setSpeakingId(null);
  }

  function updateAutoSpeakPreference(next: boolean) {
    setAutoSpeak(next);
    try {
      localStorage.setItem(AUTO_SPEAK_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors.
    }
  }

  function toggleAutoSpeak() {
    const next = !autoSpeak;
    updateAutoSpeakPreference(next);

    if (!next) {
      stopSpeaking();
    }
  }

  async function speakText(text: string, messageId: string) {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      return;
    }

    const cleanText = stripMarkdownForSpeech(text);
    if (!cleanText) return;

    speechTokenRef.current += 1;
    const token = speechTokenRef.current;

    window.speechSynthesis.cancel();
    utteranceRef.current = null;
    setSpeakingId(messageId);

    const voices = await getSpeechVoices();
    if (token !== speechTokenRef.current) return;

    const voice = selectBengaliVoice(voices);
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = voice?.lang ?? "bn-BD";
    if (voice) utterance.voice = voice;
    utterance.rate = 0.95;
    utterance.pitch = 1;

    utterance.onend = () => {
      if (token !== speechTokenRef.current) return;
      utteranceRef.current = null;
      setSpeakingId((current) => (current === messageId ? null : current));
    };

    utterance.onerror = (event) => {
      if (token !== speechTokenRef.current) return;
      if (event.error !== "canceled" && event.error !== "interrupted") {
        console.error("Speech synthesis error:", event.error);
      }
      utteranceRef.current = null;
      setSpeakingId((current) => (current === messageId ? null : current));
    };

    utteranceRef.current = utterance;
    window.speechSynthesis.speak(utterance);
  }

  function handleSpeakMessage(message: Message) {
    if (speakingId === message.id) {
      stopSpeaking();
      return;
    }

    void speakText(message.content, message.id);
  }

  async function sendMessage(
    text?: string,
    options?: { forceSpeak?: boolean }
  ) {
    const question = (text ?? input).trim();
    if (!question || loading) return;

    const id = deviceId || getOrCreateDeviceId();
    if (!deviceId) setDeviceId(id);

    stopSpeaking();

    setMessages((prev) => [
      ...prev,
      { id: createMessageId(), role: "user", content: question },
    ]);
    setInput("");
    setLoading(true);

    try {
      let res: Response;
      try {
        res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, deviceId: id }),
        });
      } catch (networkErr) {
        console.error("Chat network error:", networkErr);
        throw new Error(ERROR_REPLY);
      }

      const data = await res.json().catch(() => null);

      if (res.status === 402) {
        setPaymentStatus(
          typeof data?.paymentStatus === "string" ? data.paymentStatus : "none"
        );
        setPaymentModalOpen(true);
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string" && data.error.trim()
            ? data.error
            : ERROR_REPLY
        );
      }

      const answerText =
        typeof data?.answer === "string" && data.answer.trim()
          ? data.answer
          : ERROR_REPLY;
      const assistantId = createMessageId();

      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: "assistant",
          content: answerText,
          sources: Array.isArray(data.sourceChunks)
            ? data.sourceChunks
            : [],
        },
      ]);

      if (options?.forceSpeak || autoSpeak) {
        void speakText(answerText, assistantId);
      }

      if (typeof data.freeQuestionsRemaining === "number") {
        setFreeRemaining(data.freeQuestionsRemaining);
      } else if (data.freeQuestionsRemaining === null) {
        setFreeRemaining(null);
      }
    } catch (err) {
      const errorText =
        err instanceof Error && err.message ? err.message : ERROR_REPLY;
      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId(),
          role: "assistant",
          content: errorText,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function transcribeAndSend(blob: Blob, mimeType: string) {
    setTranscribing(true);
    setVoiceError(null);
    let text = "";

    try {
      const extension = extensionFromMimeType(mimeType);
      const formData = new FormData();
      formData.append("audio", blob, `voice.${extension}`);

      const res = await fetch("/api/voice", {
        method: "POST",
        body: formData,
      });
      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(data?.error || "ভয়েস প্রসেস করা যায়নি");
      }

      text = typeof data?.text === "string" ? data.text.trim() : "";
      if (!text) {
        setVoiceError("কিছু শোনা যায়নি। স্পষ্ট করে আবার বলুন।");
      }
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : "ভয়েস প্রসেস করা যায়নি"
      );
    } finally {
      setTranscribing(false);
    }

    if (text && !unmountedRef.current) {
      if (!autoSpeak) {
        updateAutoSpeakPreference(true);
      }
      await sendMessage(text, { forceSpeak: true });
    }
  }

  async function startRecording() {
    setVoiceError(null);

    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setVoiceError(
        "এই ব্রাউজারে ভয়েস রেকর্ডিং সমর্থিত নয়। Chrome বা Safari ব্যবহার করুন।"
      );
      return;
    }

    let stream: MediaStream | null = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      const chunks: Blob[] = [];

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        if (mediaStreamRef.current === stream) {
          mediaStreamRef.current = null;
        }
        mediaRecorderRef.current = null;
        setRecording(false);

        if (unmountedRef.current) return;

        const recordedType =
          recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks, { type: recordedType });

        if (blob.size === 0) {
          setVoiceError("কোনো অডিও রেকর্ড হয়নি। আবার চেষ্টা করুন।");
          return;
        }

        void transcribeAndSend(blob, recordedType);
      };

      recorder.onerror = () => {
        setRecording(false);
        setVoiceError("রেকর্ডিংয়ে সমস্যা হয়েছে। আবার চেষ্টা করুন।");
        stream?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      stream?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;

      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setVoiceError(
          "মাইক্রোফোনের অনুমতি দেওয়া হয়নি। ব্রাউজার সেটিংস থেকে অনুমতি দিন।"
        );
      } else if (name === "NotFoundError") {
        setVoiceError("এই ডিভাইসে মাইক্রোফোন পাওয়া যায়নি।");
      } else {
        setVoiceError("রেকর্ডিং শুরু করা যায়নি। আবার চেষ্টা করুন।");
      }
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      setRecording(false);
    }
  }

  function toggleRecording() {
    if (transcribing || loading) return;

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      stopRecording();
    } else {
      void startRecording();
    }
  }

  return (
    <>
      <main className="flex h-full min-h-0 flex-col overflow-hidden bg-paper text-ink">
        <header className="shrink-0 border-b border-line bg-paper-raised">
          <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-3 pr-20 sm:px-6 sm:pr-24">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft font-display text-xs font-semibold text-accent">
              HSC
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-display text-base font-semibold leading-tight sm:text-lg">
                HSC শিক্ষার্থী AI টিউটর
              </h1>
              <p className="truncate text-[11px] text-ink-soft sm:text-xs">
                আপলোড করা সব বই থেকে বাংলায় উত্তর
              </p>
            </div>
            <button
              type="button"
              onClick={toggleAutoSpeak}
              aria-pressed={autoSpeak}
              suppressHydrationWarning
              title={
                autoSpeak
                  ? "উত্তর স্বয়ংক্রিয়ভাবে শোনানো বন্ধ করুন"
                  : "উত্তর স্বয়ংক্রিয়ভাবে শোনানো চালু করুন"
              }
              className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition sm:text-xs ${
                autoSpeak
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line bg-paper text-ink-soft hover:border-accent hover:text-ink"
              }`}
            >
              ভয়েস উত্তর: {autoSpeak ? "চালু" : "বন্ধ"}
            </button>
          </div>
        </header>

        <section className="mx-auto flex w-full max-w-3xl flex-1 flex-col overflow-hidden px-3 sm:px-6">
          <div className="flex-1 overflow-y-auto py-4 sm:py-6">
            {messages.length === 0 ? (
              <div className="flex min-h-full flex-col items-center justify-center px-2 py-8 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-paper-raised font-display text-lg font-semibold text-accent shadow-sm">
                  HSC
                </div>

                <h2 className="mt-5 font-display text-xl font-semibold tracking-tight sm:text-2xl">
                  কী শিখতে চাও?
                </h2>

                <p className="mt-2 max-w-md text-sm leading-6 text-ink-soft">
                  তোমার প্রশ্ন বাংলায় লেখো বা মাইক্রোফোনে বলে জমা দাও — আমি
                  আপলোড করা বই থেকে খুঁজে সহজ ভাষায় উত্তর দেব।
                </p>

                <div className="mt-6 grid w-full max-w-xl gap-2.5 sm:grid-cols-3">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => sendMessage(suggestion)}
                      disabled={loading}
                      className="rounded-xl border border-line bg-paper-raised p-3 text-left text-sm leading-6 transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-50 sm:p-4"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-5 sm:space-y-7">
                {messages.map((message) => {
                  const isAssistant = message.role === "assistant";
                  const isSpeaking = speakingId === message.id;

                  return (
                    <div
                      key={message.id}
                      className={`flex ${
                        isAssistant ? "justify-start" : "justify-end"
                      }`}
                    >
                      <div
                        className={`flex max-w-[92%] items-start gap-2 sm:max-w-[82%] ${
                          isAssistant ? "justify-start" : "justify-end"
                        }`}
                      >
                        <div
                          className={`min-w-0 ${
                            isAssistant
                              ? "max-w-[calc(100%-2.5rem)] items-start"
                              : "items-end"
                          }`}
                        >
                          <div
                            className={`whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-sm leading-7 ${
                              isAssistant
                                ? "rounded-bl-md border border-line bg-paper-raised text-ink shadow-sm"
                                : "rounded-br-md bg-ink text-paper"
                            }`}
                          >
                            {message.content}
                          </div>

                          {message.sources && message.sources.length > 0 && (
                            <details className="mt-2 max-w-full rounded-xl border border-line bg-paper-raised text-xs">
                              <summary className="cursor-pointer px-3 py-2 font-medium text-ink-soft hover:text-ink">
                                উৎস দেখো ({message.sources.length}টি অংশ)
                              </summary>
                              <div className="space-y-3 border-t border-line px-3 py-3">
                                {message.sources.map((source, sourceIndex) => (
                                  <div key={sourceIndex}>
                                    <p className="mb-1 font-mono text-[10px] uppercase text-ink-soft">
                                      উৎস {sourceIndex + 1}
                                    </p>
                                    <p className="whitespace-pre-wrap break-words text-xs leading-5 text-ink-soft">
                                      {source}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>

                        {isAssistant && (
                          <button
                            type="button"
                            onClick={() => handleSpeakMessage(message)}
                            aria-label={
                              isSpeaking ? "ভয়েস বন্ধ করো" : "উত্তর শোনো"
                            }
                            title={isSpeaking ? "ভয়েস বন্ধ করো" : "উত্তর শোনো"}
                            className={`mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
                              isSpeaking
                                ? "border-accent bg-accent-soft text-accent"
                                : "border-line bg-paper-raised text-ink-soft hover:border-accent hover:text-accent"
                            }`}
                          >
                            {isSpeaking ? (
                              <Square className="h-3.5 w-3.5 fill-current" />
                            ) : (
                              <Volume2 className="h-4 w-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {loading && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl rounded-bl-md border border-line bg-paper-raised px-4 py-3 shadow-sm">
                      <div className="flex items-center gap-1.5">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-soft" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-soft" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-soft" />
                      </div>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-line bg-paper py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="rounded-2xl border border-line bg-paper-raised p-2 shadow-sm"
            >
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={toggleRecording}
                  disabled={loading || transcribing}
                  aria-label={
                    recording
                      ? "রেকর্ডিং থামাও"
                      : transcribing
                        ? "ভয়েস প্রসেস হচ্ছে"
                        : "মাইক্রোফোনে প্রশ্ন বলো"
                  }
                  title={
                    recording
                      ? "রেকর্ডিং থামাও"
                      : "মাইক্রোফোনে প্রশ্ন বলো"
                  }
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    recording
                      ? "animate-pulse border-red-500 bg-red-500 text-white"
                      : "border-line bg-paper text-ink-soft hover:border-accent hover:text-accent"
                  }`}
                >
                  {transcribing ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  ) : recording ? (
                    <span className="h-4 w-4 rounded-sm bg-white" />
                  ) : (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      className="h-5 w-5"
                      aria-hidden="true"
                    >
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path
                        d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"
                        strokeLinecap="round"
                      />
                    </svg>
                  )}
                </button>

                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  rows={1}
                  placeholder="বাংলায় তোমার প্রশ্ন লেখো..."
                  className="max-h-32 min-h-12 flex-1 resize-none bg-transparent px-2 py-3 text-base leading-6 outline-none placeholder:text-ink-soft sm:text-sm"
                />

                <button
                  type="submit"
                  disabled={loading || !input.trim()}
                  aria-label="প্রশ্ন পাঠাও"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-lg text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {loading ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  ) : (
                    "↑"
                  )}
                </button>
              </div>
            </form>

            {recording && (
              <p className="mt-2 text-center text-xs font-medium text-red-600 dark:text-red-400">
                ● রেকর্ড হচ্ছে... থামাতে মাইক্রোফোন বাটনে চাপুন
              </p>
            )}

            {transcribing && (
              <p className="mt-2 text-center text-xs text-accent">
                ভয়েস থেকে বাংলা লেখা তৈরি হচ্ছে...
              </p>
            )}

            {voiceError && (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-red-600/30 bg-red-600/10 px-3 py-2 text-center text-xs leading-5 text-red-700 dark:text-red-400"
              >
                {voiceError}
              </p>
            )}

            <p className="mt-2 text-center text-[11px] text-ink-soft">
              উত্তর শুধু আপলোড করা বইয়ের ভিত্তিতে বাংলায় দেওয়া হয়।
              {freeRemaining !== null && (
                <>
                  {" "}
                  ফ্রি প্রশ্ন বাকি: {toBengaliDigits(freeRemaining)} টি।
                </>
              )}
            </p>
          </div>
        </section>
      </main>

      <PaymentModal
        open={paymentModalOpen}
        deviceId={deviceId}
        paymentPending={paymentStatus === "pending"}
        onClose={() => setPaymentModalOpen(false)}
      />
    </>
  );
}
