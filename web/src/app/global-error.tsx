"use client";

import "./globals.css";
import { ReportHere } from "@/components/settings/report";

/** What is around every page failed, so this stands without any of it. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body className="font-sans">
        <main className="mx-auto max-w-reading px-5 py-24">
          <title>Callback did not load</title>
          <h1 className="text-2xl font-semibold">Callback did not load</h1>
          <p className="mt-1 text-quiet">Your files are safe. Load this page again. If it stays like this, restart your computer and open Callback once more.</p>
          <ReportHere />
        </main>
      </body>
    </html>
  );
}
