"use client";

import { useState } from "react";

type FileUploadProps = {
  onUploaded?: () => void;
};

export default function FileUpload({ onUploaded }: FileUploadProps) {
  const [mode, setMode] = useState<"file" | "url">("file");
  const [url, setUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function submit(makeRequest: () => Promise<Response>) {
    setUploading(true);
    setStatus(null);

    try {
      const res = await makeRequest();
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        console.error("Non-JSON response:", text);
        throw new Error("সার্ভার ত্রুটি — টার্মিনাল দেখুন");
      }

      if (!res.ok) throw new Error(data.error || "আপলোড ব্যর্থ হয়েছে");

      setStatus({ type: "success", text: "বই সফলভাবে আপলোড হয়েছে।" });
      setUrl("");
      onUploaded?.();
    } catch (err) {
      setStatus({
        type: "error",
        text: err instanceof Error ? err.message : "আপলোড ব্যর্থ হয়েছে",
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    await submit(() => {
      const formData = new FormData();
      formData.append("file", file);
      return fetch("/api/upload", { method: "POST", body: formData });
    });

    input.value = "";
  }

  async function handleUrlSubmit() {
    if (!url.trim()) return;
    await submit(() =>
      fetch("/api/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      })
    );
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex gap-4 font-mono text-xs uppercase">
        <button
          type="button"
          onClick={() => setMode("file")}
          className={
            mode === "file"
              ? "font-bold text-ink underline"
              : "text-ink-soft hover:text-ink"
          }
        >
          ফাইল
        </button>
        <button
          type="button"
          onClick={() => setMode("url")}
          className={
            mode === "url"
              ? "font-bold text-ink underline"
              : "text-ink-soft hover:text-ink"
          }
        >
          URL
        </button>
      </div>

      {mode === "file" ? (
        <label
          className={`flex cursor-pointer flex-col items-center gap-3 rounded-md border border-line bg-paper p-8 text-center transition-colors hover:border-accent ${
            uploading ? "pointer-events-none opacity-60" : ""
          }`}
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft font-display text-lg text-accent">
            +
          </div>
          <p className="text-center font-mono text-xs uppercase tracking-wide text-ink-soft">
            {uploading
              ? "নথি পড়া হচ্ছে..."
              : "PDF · DOCX · TXT · MD · CSV · XLSX · PPTX"}
          </p>
          <input
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.pptx"
            onChange={handleUpload}
            disabled={uploading}
            className="hidden"
          />
        </label>
      ) : (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-paper p-5">
          <input
            type="url"
            placeholder="https://example.com/article"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={uploading}
            className="rounded-md border border-line bg-paper-raised px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          />
          <button
            type="button"
            onClick={handleUrlSubmit}
            disabled={uploading || !url.trim()}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {uploading ? "পেজ আনা হচ্ছে..." : "URL থেকে যোগ করুন"}
          </button>
        </div>
      )}

      {status && (
        <p
          role="status"
          className={`rounded-md border px-3 py-2 text-sm ${
            status.type === "success"
              ? "border-green-600/30 bg-green-600/10 text-green-700 dark:text-green-400"
              : "border-red-600/30 bg-red-600/10 text-red-700 dark:text-red-400"
          }`}
        >
          {status.text}
        </p>
      )}
    </div>
  );
}
