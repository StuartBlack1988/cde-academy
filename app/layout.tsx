import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CDE Academy",
  description: "Online diabetes education for health professionals.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col antialiased">{children}</body>
    </html>
  );
}
