import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";

export const metadata: Metadata = {
  // Each page sets its own title; the template adds the site name.
  title: { default: "CDE Academy", template: "%s | CDE Academy" },
  description: "Online diabetes education for health professionals.",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Every page renders per request, so its scripts carry that request's CSP nonce (see middleware.ts).
  await connection();
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col antialiased">
        {/* Every page's <main> has id="main". */}
        <a href="#main" className="skip-link">
          Skip to main content
        </a>
        {children}
      </body>
    </html>
  );
}
