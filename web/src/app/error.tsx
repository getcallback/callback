"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <>
    <title>This page did not load | Callback</title>{/* for a page that failed before it had a name */}
    <Page title="This page did not load" intro="Your files are safe. If it happens again, restart your computer and open Callback once more.">
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={retry}>Try again</Button>
        <Link href="/settings#report" className="link">Report it</Link>
      </div>
      {/* Of an error on the server the browser gets only a number, which helps nobody. */}
      {!error.digest && <details className="mt-10 max-w-reading border-t border-line text-sm"><summary className="py-3 font-semibold">What went wrong</summary><p className="break-words text-quiet">{error.message}</p></details>}
    </Page>
  </>;
}
