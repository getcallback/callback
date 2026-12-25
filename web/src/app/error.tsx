"use client";

import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <Page title="This page did not load" intro="Your files are safe. Try again, and if it keeps happening, restart Callback.">
      <Button onClick={retry}>Try again</Button>
      <details className="mt-10 max-w-reading border-t border-line text-sm"><summary className="py-3 font-semibold">What went wrong</summary><p className="break-words text-quiet">{error.message}</p></details>
    </Page>
  );
}
