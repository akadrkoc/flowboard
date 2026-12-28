import type { Metadata } from "next";
import localFont from "next/font/local";
import SessionWrapper from "@/components/SessionWrapper";
import "./globals.css";

// Bundled so that builds do not depend on Google Fonts.
const inter = localFont({
  src: "./fonts/InterLatinVF.woff2",
  weight: "100 900",
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "FlowBoard — Collaborative Task Management",
  description:
    "A collaborative project management tool with real-time Kanban boards, drag-and-drop, and team analytics.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className={`${inter.variable} font-sans antialiased`}>
        <SessionWrapper>{children}</SessionWrapper>
      </body>
    </html>
  );
}
