import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/noto-sans-jp";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { AppDataProvider } from "@/components/app-data";
import { AppShell } from "@/components/layout/app-shell";
import { Toaster } from "@/components/ui/sonner";
import { ServiceWorkerRegister } from "@/components/sw-register";

export const metadata: Metadata = {
  title: { default: "ワーホリ資金プランナー", template: "%s | ワーホリ資金プランナー" },
  description: "ワーキングホリデーに向けて、目標から逆算してお金の使い方と働き方を管理する個人用アプリ",
  manifest: "/manifest.webmanifest",
  applicationName: "ワーホリ資金",
  appleWebApp: { capable: true, title: "ワーホリ資金", statusBarStyle: "default" },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192" }],
    apple: "/icons/apple-touch-icon.png",
  },
  robots: { index: false, follow: false },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f5f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1120" },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <body className="min-h-dvh">
        <ThemeProvider>
          <AppDataProvider>
            <AppShell>{children}</AppShell>
            <Toaster position="top-center" richColors closeButton />
          </AppDataProvider>
        </ThemeProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
