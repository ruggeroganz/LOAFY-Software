import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Nav } from "@/components/nav";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "LOAFY Ops", template: "%s · LOAFY Ops" },
  description: "Stock, orders and reorder planning for LOAFY",
  appleWebApp: { capable: true, title: "LOAFY Ops", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#1f4d3a", width: "device-width", initialScale: 1 };

// Every page shows live stock, so nothing is rendered ahead of time.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full font-sans">
        <Nav />
        <main className="mx-auto w-full max-w-6xl px-4 pt-6 pb-28 sm:pb-12">{children}</main>
      </body>
    </html>
  );
}
