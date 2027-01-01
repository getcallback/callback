"use client";

import { ReportHere } from "@/components/settings/report";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <>
    <title>This page did not load | Callback</title>{/* for a page that failed before it had a name */}
    <Page narrow news title="This page did not load" intro="Your files are safe. If it happens again, restart your computer.">
      <Button onClick={retry}>Try again</Button>
      <ReportHere />
      {/* Of an error on the server the browser gets only a number, which helps nobody. */}
      {!error.digest && <details className="fold mt-10 text-sm"><summary className="py-3 font-semibold">What went wrong</summary><p className="break-words text-quiet">{error.message}</p></details>}
    </Page>
  </>;
}
