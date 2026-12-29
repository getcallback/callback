"use client";

import { useEffect, useRef, useState } from "react";
import { Doubts } from "@/components/applications/words";
import type { CopyGroup } from "@/lib/apply/types";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy";
import { say } from "@/lib/keep-focus";
import { spoken } from "@/lib/typeset.mjs";

/**
 * What a form asks, for the window beside it. One press copies one field and goes on to the next, so on a keyboard it is Enter here and paste there.
 * The last one stays marked, because that is what is on the clipboard now.
 */
export function CopyList({ groups }: { groups: CopyGroup[] }) {
  // By its place in the list: the page asks for its state again and again, and gets new objects each time.
  const all = groups.flatMap(({ lines }) => lines.flat()).filter(({ value }) => value);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [last, setLast] = useState(-1);
  const [done, setDone] = useState<number[]>([]);
  const [problem, setProblem] = useState<{ at: number; words: string } | null>(null);

  const copy = async (at: number) => {
    const words = await copyText(all[at].value);
    setProblem(words ? { at, words } : null);
    if (words) return void window.getSelection()?.selectAllChildren(buttons.current[at]!.querySelector("[data-value]")!);
    setLast(at);
    setDone((before) => [...before, at]);
    say(`Copied: ${spoken(all[at].label)}.`);
    buttons.current[at + 1]?.focus();
  };
  // A click that brings this window back takes the keyboard off the list. Enter still means the next one.
  const goOn = useRef(() => {});
  goOn.current = () => { if (last >= 0 && last + 1 < all.length) void copy(last + 1); };
  useEffect(() => {
    const enter = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.repeat && !document.activeElement?.closest("a, button, input, select, summary, textarea")) goOn.current();
    };
    window.addEventListener("keydown", enter);
    return () => window.removeEventListener("keydown", enter);
  }, []);

  return (
    <div className="space-y-6">
      {groups.map(({ title, lines }, i) => (
        <div key={i}>
          <h3 className="mb-1 font-semibold wrap-anywhere">{title}</h3>
          <ul role="list" className="-mx-3">
            {lines.map((line, row) => (
              <li key={row} className="flex">
                {line.map((cell) => {
                  const at = all.indexOf(cell);
                  const mark = at === last ? "Copied" : at === last + 1 && last >= 0 ? "Next" : done.includes(at) ? "Copied" : null;
                  return (
                    <div key={cell.label} className="min-w-0 flex-1">
                      {cell.value ? (
                        <button type="button" ref={(el) => { buttons.current[at] = el; }} className="row block w-full text-left finger:min-h-11" aria-current={at === last || undefined} onClick={() => void copy(at)} onKeyDown={(event) => event.repeat && event.preventDefault()}>
                          <span className="flex items-baseline justify-between gap-3 text-xs text-quiet"><span className="min-w-0 wrap-anywhere"><span className="sr-only">Copy </span>{spoken(cell.label)}</span>{mark && <span className={at === last || mark === "Next" ? "font-semibold text-accent" : undefined}>{mark}</span>}</span>
                          <span className={cn("whitespace-pre-line text-sm wrap-anywhere", cell.long ? "line-clamp-3" : "block")}><span data-value>{cell.value}</span>{cell.also && <><span className="sr-only">, </span><span className="ml-2 text-quiet">{cell.also}</span></>}</span>
                        </button>
                      ) : (
                        <div className="px-3 py-2"><p className="text-xs text-quiet wrap-anywhere">{spoken(cell.label)}</p><p className="text-sm">{cell.note ?? "Only you can answer this one."}</p></div>
                      )}
                      {problem?.at === at && at >= 0 && <p role="alert" className="px-3 pb-2 text-sm font-medium text-problem">{problem.words}</p>}
                      {cell.doubts?.length ? <div className="px-3 pb-2"><Doubts claims={cell.doubts} /></div> : null}
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
