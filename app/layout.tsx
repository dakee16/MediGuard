import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "../lib/auth-context";

// Atkinson Hyperlegible Next: built for legibility (1 / l / I and 0 / O are distinct), which matters for doses.
const sans = Atkinson_Hyperlegible_Next({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  adjustFontFallback: false, // Next has no fallback metrics for this font; skip the size-adjust shim.
});

export const metadata: Metadata = {
  title: "CMPSC 448 Final Project: Nexus",
  description:
    "MediGuard is a personal AI assistant for everything you take. Scan, schedule, refill, and never miss a dose.",
  metadataBase: new URL("https://mediguard.app"),
  openGraph: {
    title: "MediGuard",
    description: "A personal AI assistant for everything you take.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#121110",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" style={{ colorScheme: "dark" }} className={sans.variable}>
      <body className="font-sans antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
