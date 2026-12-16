import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vobiz AI SDK agent",
  description: "Chat with your Vobiz account through the Vobiz MCP Server and the Vercel AI SDK.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
