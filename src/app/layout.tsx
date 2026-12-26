import type { Metadata, Viewport } from "next";
import { APPLE_ICON } from "@/lib/apple-icon";
import "./globals.css";

export const metadata: Metadata = {
  title: "Command Center",
  description: "Work and home in one place.",
  // The installed app (CC21): its own window and name on the Mac, the PC and the iPhone.
  applicationName: "Command Center",
  appleWebApp: { capable: true, title: "Command Center", statusBarStyle: "default" },
  other: { "mobile-web-app-capable": "yes" },
  icons: { icon: [{ url: "/icons/icon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#221f4f",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* use-credentials: the browser asks for this file with the login cookie, or the Cloudflare login answers instead. */}
        <link rel="manifest" href="/app.webmanifest" crossOrigin="use-credentials" />
        <link rel="apple-touch-icon" sizes="180x180" href={APPLE_ICON} />
      </head>
      <body>{children}</body>
    </html>
  );
}
