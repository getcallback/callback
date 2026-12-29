"use client";

import dynamic from "next/dynamic";
import { useId } from "react";
import { Filter } from "@/components/ui/field";
import { cn } from "@/lib/cn";

const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false, loading: () => <div className="h-64" /> });

/** Where they write code. `languages` maps each one to a step of indent. */
export function CodeBox({ describedBy, autoFocus, value, onChange, language, languages, onLanguage, onSend }: {
  describedBy: string; /** The keyboard goes into it once it is there. */ autoFocus?: boolean; value: string; onChange: (code: string) => void; language: string; languages: Record<string, string>; onLanguage: (language: string) => void; onSend: () => void;
}) {
  const [label, hint] = [useId(), useId()];
  return (
    <div>
      <div className="press overflow-hidden rounded-xl border border-line bg-page focus-within:border-accent hover:border-edge has-[.cm-focused]:outline-4 has-[.cm-focused]:outline-accent/20">
        <div className="flex items-center justify-between gap-3 border-b border-line py-1 pl-3 pr-1">
          <span id={label} className="text-sm font-medium">Your code</span>
          <Filter aria-label="Language" value={language} onChange={(event) => onLanguage(event.target.value)}>{Object.keys(languages).map((name) => <option key={name}>{name}</option>)}</Filter>
        </div>
        {/* 16px on a phone, or iOS zooms in on the box. As high as the code in it from the start, so what is under it stays where it is when the editor comes. */}
        <div className="code @max-reading:text-base" style={{ minHeight: `max(16rem, ${value.split("\n").length}lh + 1.5rem)` }}>
          <CodeEditor autoFocus={autoFocus} value={value} onChange={onChange} language={language} step={languages[language] ?? "  "} onSend={onSend} labelledBy={label} describedBy={`${describedBy} ${hint}`} />
        </div>
      </div>
      <p id={hint} className="mt-2 text-xs text-quiet pointer-coarse:sr-only">Tab indents. Press Esc, then Tab, to leave the box.</p>
    </div>
  );
}

/** Code to read: theirs, or what the interviewer put on the screen. On a phone a long line goes on under itself, because what an example should give stands at its end. `from` numbers the lines, and `mark` is the one to look at. */
export function CodeLines({ label, text, from, mark }: { label: string; text: string; from?: number; mark?: number | null }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-2xl bg-soft py-3 code [tab-size:4]">
      <div className="min-w-full @reading:w-max">
        {text.split("\n").map((line, i) => {
          const number = from === undefined ? null : from + i;
          return (
            <div key={i} className={cn("flex pr-5", number !== null && number === mark && "bg-problem/12")}>
              <span aria-hidden className={cn("shrink-0 select-none text-right text-quiet", number === null ? "w-5" : "w-12 pr-4")}>{number}</span>
              <code className="min-w-0 whitespace-pre @max-reading:whitespace-pre-wrap @max-reading:wrap-anywhere">{line || " "}</code>
            </div>
          );
        })}
      </div>
    </div>
  );
}
