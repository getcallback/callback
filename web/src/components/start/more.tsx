"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { AsWide } from "@/components/ui/press";
import { copyText } from "@/lib/copy";
import { cvUploadError } from "@/lib/cv/upload.mjs";
import type { Act } from "./first-meeting";

/** What they take to an AI they talk to. It marks its guesses, so that I can show them as such. */
const ASK_AI = `I am looking for a new job, and an agent helps me with it. Write down what you know about me from our talks, so that I can check it and pass it on.

1. What I did: at each job and in my own projects, what I built or changed, what I used, and what came of it, with the numbers I gave you.
2. What I want next: the kind of work, the places or remote work, the pay, the size of the company, and what I never want again.
3. Why I look for a new job, and when I could start.

Use short lines. Write only what I told you or what we worked on together. Start a line with "Guess:" when you are not sure, and leave out what you do not know. Write nothing about my health, my family, my beliefs or other people.`;

const and = new Intl.ListFormat("en-GB");

export type Extra = { github: string; ai: string };

/** One quiet line under what I ask for first. Whoever has more for me to read opens it, and is asked less afterwards. The file is saved at once, and the rest goes with their CV. */
export function More({ file, extra, busy, error, act, onExtra, children }: { /** The PDF I have. */ file: string | null; extra: Extra; busy: boolean; error: string | null; act: Act; onExtra: (extra: Extra) => void; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const [wrong, setWrong] = useState<{ copy?: string | null; file?: string | null }>({});
  const picker = useRef<HTMLInputElement>(null);
  const badAddress = error && /GitHub/.test(error) ? error : null;
  const [open, setOpen] = useState(false);
  const [told, setTold] = useState(error);
  if (told !== error) { setTold(error); if (error) setOpen(true); } // it stands beside what it is about
  const address = useRef<HTMLInputElement>(null);
  // It can be far below the sheet that they dropped their CV on.
  useEffect(() => { if (badAddress && open) address.current?.focus(); }, [badAddress, open]);
  const give = async (given?: File) => {
    if (!given || busy) return;
    const problem = cvUploadError(given);
    setWrong({ file: problem });
    if (problem) return;
    const form = new FormData();
    form.set("file", given);
    form.set("more", "profile");
    await act(form);
  };
  const have = [file && "your LinkedIn page", extra.github.trim() && "your GitHub", extra.ai.trim() && "what your AI knows"].filter(Boolean) as string[];
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-8 border-y border-line">
      <summary className="py-3 text-sm font-medium hover:text-link">{have.length ? `I also read ${and.format(have)}` : "Give me your LinkedIn or GitHub too, and I ask you less"}</summary>
      <div className="grid gap-6 pb-6 pt-1">
        <p className="text-pretty text-sm text-quiet">All of this is optional. I show you what I found, and only what you tick counts. Then I ask you less.</p>
        <div>
          <Field label="What your AI already knows" hint="Do you talk to ChatGPT, Claude or another AI? Ask it this, and paste its answer here."><Textarea mic={false} placeholder="Its answer" value={extra.ai} onChange={(event) => onExtra({ ...extra, ai: event.target.value })} className="field-sizing-content max-h-64 min-h-14" /></Field>
          <Button size="sm" variant="secondary" className="mt-2" onClick={async () => { const problem = await copyText(ASK_AI); setWrong({ copy: problem }); setCopied(!problem); }}><AsWide most="Copy the question">{copied ? "Copied" : "Copy the question"}</AsWide></Button>
          {wrong.copy && <><p role="alert" className="mt-2 text-sm font-medium text-problem">{wrong.copy}</p><p className="mt-2 whitespace-pre-wrap text-sm">{ASK_AI}</p></>}
        </div>
        <div>
          <p id="linkedin" className="text-sm font-medium">Your LinkedIn page</p>
          <p id="linkedin-hint" className="letters text-xs text-quiet">Open your own page there on a computer, and choose “Save to PDF” in the menu under your name.</p>
          <input ref={picker} type="file" accept=".pdf" hidden onChange={(event) => { const given = event.target.files?.[0]; event.target.value = ""; void give(given); }} />
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            {file && <span className="min-w-0 break-words text-sm">{file}</span>}
            <Button size="sm" variant="secondary" disabled={busy} aria-describedby="linkedin linkedin-hint" onClick={() => picker.current?.click()}>{file ? "Another file" : "Choose the PDF"}</Button>
            {file && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act({ do: "more", profile: null })}>Take it away</Button>}
          </div>
          {(wrong.file ?? (badAddress ? null : error)) && <p role="alert" className="mt-2 text-sm font-medium text-problem">{wrong.file ?? error}</p>}
        </div>
        <Field label="Your GitHub" hint="I read what everybody can see there." error={badAddress ?? undefined} className="max-w-field"><Input ref={address} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="github.com/your-name" value={extra.github} onChange={(event) => onExtra({ ...extra, github: event.target.value })} /></Field>
        {children}
      </div>
    </details>
  );
}
