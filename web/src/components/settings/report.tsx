"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { send } from "@/components/you/post";
import { copyText } from "@/lib/copy";

/** The same where they cannot go to Settings, because there is no menu yet or the page itself failed. It opens where they are, so nothing they wrote is lost. */
export const ReportHere = () => (
  <details className="mt-10 max-w-reading text-sm">
    <summary className="text-quiet">Something is wrong</summary>
    <div className="py-3"><Report /></div>
  </details>
);

/** One button that copies what helps to find a problem, and then shows all of it, so they see what they share. */
export function Report() {
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = async () => {
    setCopied(false);
    setProblem(null);
    const asked = send<{ text: string }>("/api/report", undefined, "GET");
    const wrong = await copyText(asked.then(({ data, error }) => data?.text ?? Promise.reject(new Error(error!))));
    const { data, error } = await asked;
    setText(data?.text ?? null);
    setProblem(error ?? wrong);
    setCopied(!error && !wrong);
  };
  return (
    <div className="space-y-4">
      <p>This copies the versions, your computer, your browser, and the kinds of recent errors with their place in my code. Paste it in <a href="https://github.com/getcallback/callback/issues/new?template=bug.yml" target="_blank" rel="noreferrer" className="link">a report on GitHub</a>, where you need an account. No name, company, link or text of yours is in it.</p>
      <p>Somebody may have had the same. You need no account to <a href="https://github.com/getcallback/callback/issues?q=is%3Aissue" target="_blank" rel="noreferrer" className="link">read what is known</a>.</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" onClick={copy}>Copy details for a report</Button>
        <p role="status" className="text-sm font-medium text-good">{copied && "Copied. This is all of it:"}</p>
      </div>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
      {text && <p className="whitespace-pre-wrap break-words rounded-xl bg-fill px-3 py-3 text-sm">{text}</p>}
    </div>
  );
}
