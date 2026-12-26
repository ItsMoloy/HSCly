"use client";

import { useEffect, useState } from "react";

const PAYMENT_NUMBER = "017XXXXXXXX";

const PLANS = [
  {
    id: "monthly",
    title: "মাসিক",
    price: "৯৯ টাকা",
    detail: "১ মাস আনলিমিটেড প্রশ্ন",
  },
  {
    id: "full",
    title: "ফুল কোর্স",
    price: "২৯৯ টাকা",
    detail: "পুরো কোর্সের জন্য আনলিমিটেড প্রশ্ন",
  },
] as const;

type PlanId = (typeof PLANS)[number]["id"];

type PaymentModalProps = {
  open: boolean;
  deviceId: string | null;
  paymentPending?: boolean;
  onClose: () => void;
};

export default function PaymentModal({
  open,
  deviceId,
  paymentPending = false,
  onClose,
}: PaymentModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<PlanId>("monthly");
  const [senderNumber, setSenderNumber] = useState("");
  const [trxId, setTrxId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmitted(false);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(PAYMENT_NUMBER);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable on some mobile browsers.
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;

    if (!deviceId) {
      setError("ডিভাইস আইডি পাওয়া যায়নি। পেজ রিলোড করে আবার চেষ্টা করুন।");
      return;
    }

    if (!senderNumber.trim()) {
      setError("যে নম্বর থেকে Send Money করেছেন সেটি লিখুন।");
      return;
    }

    if (trxId.trim().length < 4) {
      setError("সঠিক TrxID লিখুন।");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          plan: selectedPlan,
          senderNumber: senderNumber.trim(),
          trxId: trxId.trim(),
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error(data?.error || "পেমেন্ট জমা দেওয়া যায়নি");
      }

      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "পেমেন্ট জমা দেওয়া যায়নি"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-black/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="my-auto w-full max-w-md rounded-2xl border border-line bg-paper-raised p-5 text-ink shadow-xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="payment-modal-title"
              className="font-display text-xl font-semibold"
            >
              আরও প্রশ্ন করতে চান?
            </h2>
            <p className="mt-1 text-sm leading-6 text-ink-soft">
              আপনার ৫টি ফ্রি প্রশ্ন শেষ হয়ে গেছে। আনলিমিটেড প্রশ্নের জন্য
              নিচের যেকোনো একটি প্ল্যান নিন।
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="বন্ধ করুন"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line text-lg text-ink-soft transition hover:border-accent hover:text-ink disabled:opacity-50"
          >
            ×
          </button>
        </div>

        {paymentPending && !submitted && (
          <p className="mt-4 rounded-xl border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-300">
            আপনার আগের পেমেন্ট যাচাইয়ের জন্য অপেক্ষমাণ আছে। অনুমোদনের পর
            আনলিমিটেড প্রশ্ন করতে পারবেন।
          </p>
        )}

        {submitted ? (
          <div className="mt-5">
            <div className="rounded-xl border border-green-600/30 bg-green-600/10 p-4 text-sm leading-6 text-green-800 dark:text-green-300">
              <p className="font-semibold">পেমেন্ট সফলভাবে জমা হয়েছে!</p>
              <p className="mt-1">
                আপনার TrxID যাচাই করে অ্যাডমিন অনুমোদন দেবেন। অনুমোদনের পর
                একই ব্রাউজারে আনলিমিটেড প্রশ্ন করতে পারবেন।
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="mt-5 w-full rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white transition hover:opacity-90"
            >
              ঠিক আছে
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <p className="text-sm font-medium">প্ল্যান নির্বাচন করুন</p>
              <div className="mt-2 grid grid-cols-2 gap-2.5">
                {PLANS.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setSelectedPlan(plan.id)}
                    className={`rounded-xl border p-3 text-left transition ${
                      selectedPlan === plan.id
                        ? "border-accent bg-accent-soft"
                        : "border-line bg-paper hover:border-accent"
                    }`}
                  >
                    <span className="block text-sm font-semibold">
                      {plan.title}
                    </span>
                    <span className="mt-0.5 block font-display text-lg font-semibold text-accent">
                      {plan.price}
                    </span>
                    <span className="mt-1 block text-[11px] leading-4 text-ink-soft">
                      {plan.detail}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-paper p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">
                bKash / Nagad Personal
              </p>
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="font-mono text-lg font-semibold tracking-wide">
                  {PAYMENT_NUMBER}
                </p>
                <button
                  type="button"
                  onClick={copyNumber}
                  className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-ink-soft transition hover:border-accent hover:text-ink"
                >
                  {copied ? "কপি হয়েছে" : "কপি করুন"}
                </button>
              </div>
              <p className="mt-2 text-xs leading-5 text-ink-soft">
                উপরের নম্বরে <span className="font-medium text-ink">Send Money</span>{" "}
                করে নিচে Sender Number ও TrxID লিখুন।
              </p>
            </div>

            <div>
              <label
                htmlFor="payment-sender-number"
                className="text-sm font-medium"
              >
                Sender Number
              </label>
              <input
                id="payment-sender-number"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="যে নম্বর থেকে টাকা পাঠিয়েছেন (01XXXXXXXXX)"
                value={senderNumber}
                onChange={(e) => setSenderNumber(e.target.value)}
                disabled={submitting}
                className="mt-1.5 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-sm text-ink outline-none focus:border-accent"
              />
            </div>

            <div>
              <label
                htmlFor="payment-trx-id"
                className="text-sm font-medium"
              >
                TrxID
              </label>
              <input
                id="payment-trx-id"
                type="text"
                autoCapitalize="characters"
                placeholder="যেমন: 9AB1CD2EF3"
                value={trxId}
                onChange={(e) => setTrxId(e.target.value)}
                disabled={submitting}
                className="mt-1.5 w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-sm text-ink outline-none focus:border-accent"
              />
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
              disabled={submitting}
              className="w-full rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "জমা হচ্ছে..." : "পেমেন্ট জমা দিন"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
