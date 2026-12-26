"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import FileUpload from "@/components/FileUpload";

type DocumentRow = {
  id: string;
  filename: string;
  uploaded_at: string;
};

export default function AdminDashboard() {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadDocuments = useCallback(async (): Promise<DocumentRow[]> => {
    const res = await fetch("/api/documents", { cache: "no-store" });

    if (res.status === 401) {
      router.refresh();
      throw new Error("অ্যাডমিন সেশন শেষ হয়ে গেছে। আবার লগইন করুন।");
    }

    if (!res.ok) {
      throw new Error("বইয়ের তালিকা লোড করা যায়নি");
    }

    const data = await res.json();
    return data.documents || data;
  }, [router]);

  const refreshDocuments = useCallback(async () => {
    setError(null);
    try {
      const docs = await loadDocuments();
      setDocuments(docs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "কিছু ভুল হয়েছে");
    } finally {
      setLoading(false);
    }
  }, [loadDocuments]);

  useEffect(() => {
    let cancelled = false;

    loadDocuments()
      .then((docs) => {
        if (!cancelled) setDocuments(docs);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "কিছু ভুল হয়েছে");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [loadDocuments]);

  async function handleDelete(id: string) {
    const confirmed = window.confirm(
      "আপনি কি নিশ্চিত যে এই বইটি মুছে ফেলতে চান? এর সব অংশ স্থায়ীভাবে মুছে যাবে।"
    );
    if (!confirmed) return;

    try {
      setDeleting(id);
      const res = await fetch(`/api/documents/${id}`, {
        method: "DELETE",
      });

      if (res.status === 401) {
        router.refresh();
        return;
      }

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(
          data?.error ?? `বই মোছা যায়নি (${res.status})`
        );
      }

      setDocuments((current) => current.filter((doc) => doc.id !== id));
    } catch (err) {
      alert(err instanceof Error ? err.message : "বই মোছা যায়নি");
    } finally {
      setDeleting(null);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
      router.refresh();
    } catch {
      setLoggingOut(false);
    }
  }

  return (
    <main className="min-h-full bg-paper text-ink">
      <header className="sticky top-0 z-10 border-b border-line bg-paper-raised">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3 pr-20 sm:px-6 sm:pr-24">
          <Link
            href="/"
            className="rounded-lg border border-line bg-paper px-3 py-2 text-sm font-medium transition hover:border-accent"
          >
            ← শিক্ষার্থী চ্যাট
          </Link>

          <div className="flex items-center gap-2">
            <span className="hidden font-mono text-xs uppercase tracking-wide text-ink-soft sm:inline">
              অ্যাডমিন প্যানেল
            </span>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="rounded-lg border border-line bg-paper px-3 py-2 text-xs font-medium text-ink-soft transition hover:border-accent hover:text-ink disabled:opacity-50"
            >
              {loggingOut ? "লগআউট হচ্ছে..." : "লগআউট"}
            </button>
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            বই আপলোড ও ব্যবস্থাপনা
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-soft">
            এখানে নতুন বই বা নথি যোগ করুন। আপলোড করা সব বই থেকেই শিক্ষার্থীরা
            প্রশ্নের উত্তর পাবে। বই মুছে ফেললে তার সব অংশ স্থায়ীভাবে মুছে যাবে।
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className="h-fit rounded-2xl border border-line bg-paper-raised p-5 shadow-sm sm:p-6">
            <h2 className="font-display text-lg font-semibold">নতুন বই যোগ করুন</h2>
            <p className="mt-1 text-sm text-ink-soft">
              ফাইল আপলোড করুন বা কোনো পেজের URL দিন।
            </p>
            <div className="mt-5">
              <FileUpload onUploaded={refreshDocuments} />
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-paper-raised p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-display text-lg font-semibold">
                আপলোড করা বই
              </h2>
              {!loading && !error && (
                <span className="rounded-full border border-line bg-paper px-2.5 py-1 font-mono text-[11px] text-ink-soft">
                  {documents.length} টি
                </span>
              )}
            </div>

            {error && (
              <div className="rounded-xl border border-red-600/30 bg-red-600/10 p-4 text-sm text-red-700 dark:text-red-400">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={refreshDocuments}
                  className="mt-3 rounded-lg border border-current px-3 py-1.5 text-xs font-medium"
                >
                  আবার চেষ্টা করুন
                </button>
              </div>
            )}

            {loading ? (
              <div className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-ink-soft">
                বইয়ের তালিকা লোড হচ্ছে...
              </div>
            ) : error ? null : documents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-8 text-center">
                <p className="font-medium">এখনও কোনো বই আপলোড করা হয়নি</p>
                <p className="mt-1 text-sm text-ink-soft">
                  বাঁ দিক থেকে প্রথম বইটি যোগ করুন।
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {documents.map((doc) => (
                  <li
                    key={doc.id}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-paper p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft font-display text-xs font-semibold text-accent">
                        বই
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {doc.filename}
                        </p>
                        <p className="mt-1 text-xs text-ink-soft">
                          {new Date(doc.uploaded_at).toLocaleDateString("bn-BD")}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDelete(doc.id)}
                      disabled={deleting === doc.id}
                      className="shrink-0 self-start rounded-lg border border-line px-3 py-2 text-xs font-medium text-ink-soft transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
                    >
                      {deleting === doc.id ? "মুছে ফেলা হচ্ছে..." : "মুছে ফেলুন"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
