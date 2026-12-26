import type { Metadata, Viewport } from "next";
import "./globals.css";
import ThemeToggle from "@/components/ThemeToggle";
import InstallBanner from "@/components/InstallBanner";

export const metadata: Metadata = {
  title: "HSC শিক্ষার্থী AI টিউটর",
  description:
    "HSC শিক্ষার্থীদের জন্য আপলোড করা বই থেকে বাংলায় প্রশ্নের উত্তর",
  applicationName: "HSC টিউটর",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "HSC টিউটর",
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#B8863B",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                var stored = localStorage.getItem('theme');
                var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                if (stored === 'dark' || (!stored && prefersDark)) {
                  document.documentElement.classList.add('dark');
                }
              })();
            `,
          }}
        />
      </head>
      <body className="flex h-dvh flex-col overflow-hidden bg-paper text-ink">
        <InstallBanner />
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        <ThemeToggle />
      </body>
    </html>
  );
}
