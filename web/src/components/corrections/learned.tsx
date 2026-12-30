"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Press } from "@/components/ui/press";
import type { Correction } from "@/lib/agent/types";
import { QUIET } from "@/components/you/change";
import { dayWords } from "@/lib/interviews/words.mjs";
import { ended } from "@/lib/typeset.mjs";
import { takeBack } from "./wrong";

const SAID: Record<string, string> = { closed: "You said it has closed", open: "You said it is still open", not_real: "You said it is not real", real: "You said it is real", not_them: "You said it is another company", pay: "You said the pay is wrong", place: "You said the place is wrong", level: "You said the level is wrong", no: "You said it is not for you" };
const AT_FIRST = 6;

/** What they told me was wrong and what I do about it since. Removing one puts everything back. */
export function Learned({ corrections }: { corrections: Correction[] }) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async (id: string) => {
    setBusy(id);
    const wrong = await takeBack(id);
    setProblem(wrong);
    setBusy(null);
    if (!wrong) router.refresh();
  };
  return (
    <div className="max-w-reading">
      <ul role="list" className="rows border-b border-line">
        {(all ? corrections : corrections.slice(0, AT_FIRST)).map(({ id, kind, line, at, company, title, now }) => (
          <li key={id} className="group flex items-start justify-between gap-6">
            <div className="min-w-0">
              <p className="break-words font-medium">{title ? `${title} at ${company}` : company}</p>
              <p className="break-words text-sm">{ended(`${!title && kind === "not_them" ? "You said I read about another company" : SAID[kind]}${line && `: “${line}”`}`)} {now}</p>
              <p className="text-xs text-quiet">{dayWords(new Date(at).toLocaleDateString("en-CA"))}</p>
            </div>
            <Press type="button" disabled={busy === id} onClick={() => remove(id)} aria-label={`Remove what you said about ${title ? `${title} at ${company}` : company}`} className={QUIET}>{busy === id ? "Removing" : "Remove"}</Press>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      {!all && corrections.length > AT_FIRST && <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-11 link text-sm">Show all {corrections.length}</button>}
    </div>
  );
}
