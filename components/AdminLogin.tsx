"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type AdminLoginProps = {
  configured?: boolean;
};

export default function AdminLogin({ configured = true }: AdminLoginProps) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !configured) return;

    if (!password) {
      setError("পাসওয়ার্ড লিখুন।");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(data?.error || "লগইন ব্যর্থ হয়েছে");
      }

      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "লগইন ব্যর্থ হয়েছে"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-full items-center justify-center bg-paper px-4 py-10 text-ink">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-paper-raised p-6 shadow-sm sm:p-7">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="h-6 w-6"
            aria-hidden="true"
          >
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" strokeLinecap="round" />
          </svg>
        </div>

        <h1 className="mt-5 font-display text-2xl font-semibold tracking-tight">
          অ্যাডমিন লগইন
        </h1>

        <p className="mt-2 text-sm leading-6 text-ink-soft">
          বই আপলোড ও ব্যবস্থাপনার জন্য অ্যাডমিন পাসওয়ার্ড দিন।
        </p>

        {!configured && (
          <p className="mt-4 rounded-xl border border-red-600/30 bg-red-600/10 px-3 py-2 text-xs leading-5 text-red-700 dark:text-red-400">
            ADMIN_PASSWORD সেট করা নেই। `.env.local` ফাইলে ADMIN_PASSWORD
            যোগ করে সার্ভার রিস্টার্ট করুন।
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="admin-password"
              className="text-sm font-medium"
            >
              পাসওয়ার্ড
            </label>

            <div className="relative mt-1.5">
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                disabled={submitting || !configured}
                placeholder="অ্যাডমিন পাসওয়ার্ড"
                className="w-full rounded-xl border border-line bg-paper px-3 py-2.5 pr-16 text-sm text-ink outline-none focus:border-accent disabled:opacity-60"
              />

              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                disabled={!configured}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-medium text-ink-soft transition hover:text-ink disabled:opacity-50"
              >
                {showPassword ? "লুকাও" : "দেখাও"}
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-red-600/30 bg-red-600/10 px-3 py-2 text-xs leading-5 text-red-700 dark:text-red-400"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || !configured || !password}
            className="w-full rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "যাচাই হচ্ছে..." : "প্রবেশ করুন"}
          </button>
        </form>

        <Link
          href="/"
          className="mt-5 inline-flex text-sm text-ink-soft transition hover:text-ink"
        >
          ← শিক্ষার্থী চ্যাটে ফিরে যান
        </Link>
      </div>
    </main>
  );
}
