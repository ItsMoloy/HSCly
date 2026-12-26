"use client";

import { useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const DISMISSED_KEY = "hsc_install_banner_dismissed";

export default function InstallBanner() {
  const [visible, setVisible] = useState(false);
  const [platform, setPlatform] = useState<"ios" | "android" | null>(null);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.error("Service worker registration failed:", err);
      });
    }

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true;

    if (standalone) return;

    const ua = navigator.userAgent;
    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);

    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
      dismissed = false;
    }

    let showTimer: number | undefined;
    if ((isIOS || isAndroid) && !dismissed) {
      showTimer = window.setTimeout(() => {
        setPlatform(isIOS ? "ios" : "android");
        setVisible(true);
      }, 0);
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setVisible(false);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);

    return () => {
      if (showTimer !== undefined) window.clearTimeout(showTimer);
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt
      );
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  function dismiss() {
    setVisible(false);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Ignore storage errors.
    }
  }

  async function handleInstall() {
    if (!deferredPrompt) {
      setShowHelp(true);
      return;
    }

    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setVisible(false);
      }
      setDeferredPrompt(null);
    } catch {
      setShowHelp(true);
    }
  }

  const helpSteps =
    platform === "ios"
      ? [
          "Safari-তে এই পেজটি খুলুন।",
          "নিচের Share (⬆️) বাটনে চাপুন।",
          "'Add to Home Screen' বা 'হোম স্ক্রিনে যোগ করুন' বেছে নিন।",
        ]
      : platform === "android"
        ? [
            "Chrome-এ উপরের ডানদিকের ⋮ মেনুতে চাপুন।",
            "'Add to Home screen' বা 'হোম স্ক্রিনে যোগ করুন' বেছে নিন।",
            "নিশ্চিত করতে 'Add' চাপুন — Play Store লাগবে না।",
          ]
        : [
            "ব্রাউজার মেনু থেকে 'Install app' বা 'Add to Home screen' বেছে নিন।",
          ];

  return (
    <>
      {visible && (
        <div className="shrink-0 border-b border-line bg-accent-soft text-ink">
          <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 pr-20 sm:flex-nowrap sm:px-6 sm:pr-24">
            <p className="min-w-0 flex-1 text-xs leading-5 sm:text-sm">
              <span className="font-semibold">📱 HSC টিউটর অ্যাপ</span>
              <span className="hidden sm:inline">
                {" "}
                — Play Store ছাড়াই ফোনের হোম স্ক্রিনে যোগ করুন
              </span>
            </p>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleInstall}
                className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-white transition hover:opacity-90 sm:text-sm"
              >
                App Download করুন
              </button>
              <button
                type="button"
                onClick={dismiss}
                aria-label="ইনস্টল ব্যানার বন্ধ করুন"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-paper text-base text-ink-soft transition hover:text-ink"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      )}

      {showHelp && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-help-title"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-line bg-paper-raised p-5 text-ink shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2
              id="install-help-title"
              className="font-display text-lg font-semibold"
            >
              অ্যাপ ইনস্টল করুন
            </h2>
            <p className="mt-2 text-sm leading-6 text-ink-soft">
              Play Store ছাড়াই ব্রাউজার থেকে ফোনে অ্যাপের মতো ইনস্টল করুন:
            </p>

            <ol className="mt-4 space-y-2.5 text-sm leading-6">
              {helpSteps.map((step, index) => (
                <li key={index} className="flex gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-[11px] font-semibold text-accent">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>

            <button
              type="button"
              onClick={() => setShowHelp(false)}
              className="mt-5 w-full rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:opacity-90"
            >
              ঠিক আছে
            </button>
          </div>
        </div>
      )}
    </>
  );
}
