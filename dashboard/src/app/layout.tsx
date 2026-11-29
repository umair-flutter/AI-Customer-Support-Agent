import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Support AI — Dashboard",
  description: "Manage your AI customer support agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
