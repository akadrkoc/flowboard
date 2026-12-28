import type { Metadata } from "next";
import SessionWrapper from "@/components/SessionWrapper";
import "./globals.css";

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
      <body className="font-sans antialiased">
        <SessionWrapper>{children}</SessionWrapper>
      </body>
    </html>
  );
}
