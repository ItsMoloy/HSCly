"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  FileText,
  FolderOpen,
  Layers,
  Search,
  Trash2,
  X,
} from "lucide-react";
import FileUpload from "@/components/FileUpload";

type DocumentRow = {
  id: string;
  filename: string;
  uploaded_at: string;
  chunk_count: number;
};

type DocumentGroup = {
  label: string;
  documents: DocumentRow[];
  totalChunks: number;
};

const GROUP_ORDER = [
  "Biology 1st Paper",
  "Biology 2nd Paper",
  "Biology",
  "Physics 1st Paper",
  "Physics 2nd Paper",
  "Physics",
  "Chemistry 1st Paper",
  "Chemistry 2nd Paper",
  "Chemistry",
  "Higher Math 1st Paper",
  "Higher Math 2nd Paper",
  "Higher Math",
  "Bangla",
  "English",
  "ICT",
  "All Files",
];

function normalizeName(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/[_\-().]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getGroupLabel(filename: string): string {
  const name = normalizeName(filename);
  const paper = /\b(?:2nd|second)\b/.test(name)
    ? "2nd"
    : /\b(?:1st|first)\b/.test(name)
      ? "1st"
      : null;

  if (/\b(?:bio|biology)\b/.test(name)) {
    return paper ? `Biology ${paper} Paper` : "Biology";
  }

  if (/\b(?:phy|physics)\b/.test(name)) {
    return paper ? `Physics ${paper} Paper` : "Physics";
  }

  if (/\b(?:chem|chemistry)\b/.test(name)) {
    return paper ? `Chemistry ${paper} Paper` : "Chemistry";
  }

  if (/\b(?:math|maths|mathematics)\b/.test(name)) {
    return paper ? `Higher Math ${paper} Paper` : "Higher Math";
  }

  if (/\b(?:bangla|bengali)\b/.test(name)) return "Bangla";
  if (/\benglish\b/.test(name)) return "English";
  if (/\bict\b/.test(name)) return "ICT";

  return "All Files";
}

function buildGroups(documents: DocumentRow[]): DocumentGroup[] {
  const groups = new Map<string, DocumentGroup>();

  for (const doc of documents) {
    const label = getGroupLabel(doc.filename);
    const existing = groups.get(label) ?? {
      label,
      documents: [],
      totalChunks: 0,
    };

    existing.documents.push(doc);
    existing.totalChunks += doc.chunk_count;
    groups.set(label, existing);
  }

  return Array.from(groups.values()).sort((a, b) => {
    const aIndex = GROUP_ORDER.indexOf(a.label);
    const bIndex = GROUP_ORDER.indexOf(b.label);
    const aOrder = aIndex === -1 ? GROUP_ORDER.length - 1 : aIndex;
    const bOrder = bIndex === -1 ? GROUP_ORDER.length - 1 : bIndex;

    return aOrder - bOrder || a.label.localeCompare(b.label);
  });
}

function formatNumber(value: number): string {
  return value.toLocaleString("bn-BD");
}

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleDateString("bn-BD", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function AdminDashboard() {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    new Set()
  );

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
    const rawDocuments = Array.isArray(data.documents)
      ? data.documents
      : Array.isArray(data)
        ? data
        : [];

    return rawDocuments.map((doc: DocumentRow) => ({
      id: doc.id,
      filename: doc.filename,
      uploaded_at: doc.uploaded_at,
      chunk_count:
        typeof doc.chunk_count === "number" ? doc.chunk_count : 0,
    }));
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

  function toggleGroup(label: string) {
    setCollapsedGroups((current) => {
      const next = new Set(current);

      if (next.has(label)) {
        next.delete(label);
      } else {
        next.add(label);
      }

      return next;
    });
  }

  async function handleDelete(doc: DocumentRow) {
    const confirmed = window.confirm(
      `আপনি কি নিশ্চিত যে "${doc.filename}" বইটি মুছে ফেলতে চান? এর ${formatNumber(
        doc.chunk_count
      )} টি অংশ স্থায়ীভাবে মুছে যাবে।`
    );
    if (!confirmed) return;

    try {
      setDeleting(doc.id);
      const res = await fetch(`/api/documents/${doc.id}`, {
        method: "DELETE",
      });

      if (res.status === 401) {
        router.refresh();
        return;
      }

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(data?.error ?? `বই মোছা যায়নি (${res.status})`);
      }

      setDocuments((current) =>
        current.filter((item) => item.id !== doc.id)
      );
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

  const totalChunks = documents.reduce(
    (sum, doc) => sum + doc.chunk_count,
    0
  );
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredDocuments = normalizedQuery
    ? documents.filter((doc) => {
        const groupLabel = getGroupLabel(doc.filename);
        return (
          doc.filename.toLowerCase().includes(normalizedQuery) ||
          groupLabel.toLowerCase().includes(normalizedQuery)
        );
      })
    : documents;
  const groups = buildGroups(filteredDocuments);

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
        <div className="mb-6">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            বই আপলোড ও ব্যবস্থাপনা
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-soft">
            এখানে নতুন বই বা নথি যোগ করুন। আপলোড করা সব বই থেকেই শিক্ষার্থীরা
            প্রশ্নের উত্তর পাবে। বই মুছে ফেললে তার সব অংশ স্থায়ীভাবে মুছে যাবে।
          </p>
        </div>

        <div className="mb-6 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-line bg-paper-raised p-5 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">
                  মোট বই/ফাইল সংখ্যা
                </p>
                <p className="mt-2 font-display text-3xl font-semibold tracking-tight">
                  {loading ? "…" : error ? "—" : formatNumber(documents.length)}
                </p>
                <p className="mt-1 text-xs text-ink-soft">Total Files</p>
              </div>
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <BookOpen size={20} aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-paper-raised p-5 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">
                  মোট ডেটা চাঙ্ক সংখ্যা
                </p>
                <p className="mt-2 font-display text-3xl font-semibold tracking-tight">
                  {loading ? "…" : error ? "—" : formatNumber(totalChunks)}
                </p>
                <p className="mt-1 text-xs text-ink-soft">Total Chunks</p>
              </div>
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Layers size={20} aria-hidden="true" />
              </div>
            </div>
          </div>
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
                  {normalizedQuery
                    ? `${formatNumber(filteredDocuments.length)} / ${formatNumber(
                        documents.length
                      )} টি`
                    : `${formatNumber(documents.length)} টি`}
                </span>
              )}
            </div>

            <div className="relative mb-4">
              <Search
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="ফাইলের নাম বা বিষয় দিয়ে খুঁজুন..."
                aria-label="ফাইল খুঁজুন"
                disabled={loading || Boolean(error)}
                className="w-full rounded-xl border border-line bg-paper py-2.5 pl-9 pr-9 text-sm text-ink outline-none transition placeholder:text-ink-soft/70 focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="সার্চ মুছুন"
                  className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-ink-soft transition hover:bg-paper-raised hover:text-ink"
                >
                  <X size={14} aria-hidden="true" />
                </button>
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
            ) : groups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-8 text-center">
                <p className="font-medium">কোনো ফাইল পাওয়া যায়নি</p>
                <p className="mt-1 text-sm text-ink-soft">
                  &ldquo;{searchQuery.trim()}&rdquo; এর সাথে মিলে এমন কোনো ফাইল নেই।
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="mt-3 rounded-lg border border-line px-3 py-1.5 text-xs font-medium transition hover:border-accent"
                >
                  সার্চ মুছুন
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {groups.map((group) => {
                  const isExpanded = !collapsedGroups.has(group.label);

                  return (
                    <section
                      key={group.label}
                      className="overflow-hidden rounded-xl border border-line bg-paper"
                    >
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.label)}
                        aria-expanded={isExpanded}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-accent-soft/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                            <FolderOpen size={17} aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-ink">
                              {group.label}
                            </p>
                            <p className="mt-0.5 text-xs text-ink-soft">
                              {formatNumber(group.documents.length)} টি ফাইল ·{" "}
                              {formatNumber(group.totalChunks)} চাঙ্ক
                            </p>
                          </div>
                        </div>
                        <ChevronDown
                          size={18}
                          aria-hidden="true"
                          className={`shrink-0 text-ink-soft transition-transform duration-200 ${
                            isExpanded ? "rotate-180" : ""
                          }`}
                        />
                      </button>

                      {isExpanded && (
                        <ul className="divide-y divide-line border-t border-line">
                          {group.documents.map((doc) => (
                            <li
                              key={doc.id}
                              className="flex flex-col gap-3 bg-paper px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="flex min-w-0 items-start gap-3">
                                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-paper-raised font-display text-[10px] font-semibold uppercase text-accent">
                                  TXT
                                </div>
                                <div className="min-w-0">
                                  <p className="break-words text-sm font-medium leading-5 text-ink">
                                    {doc.filename}
                                  </p>
                                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                                    <span className="inline-flex items-center gap-1.5">
                                      <CalendarDays
                                        size={13}
                                        aria-hidden="true"
                                      />
                                      {formatDate(doc.uploaded_at)}
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper-raised px-2 py-0.5 font-mono text-[11px] text-ink-soft">
                                      <FileText size={12} aria-hidden="true" />
                                      {formatNumber(doc.chunk_count)} চাঙ্ক
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleDelete(doc)}
                                disabled={deleting === doc.id}
                                className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-line px-3 py-2 text-xs font-medium text-ink-soft transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                {deleting === doc.id
                                  ? "মুছে ফেলা হচ্ছে..."
                                  : "মুছে ফেলুন"}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
