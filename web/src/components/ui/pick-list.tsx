"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { say } from "@/lib/keep-focus";
import { Fit } from "./fit";
import { BACK } from "./back";
import { Tile } from "./tile";

/** A list beside a reading pane, each scrolling by itself inside the sheet. */
export const TWO_PANES = "lg:grid lg:h-[calc(100dvh-1rem)] lg:grid-cols-list";

/** Arrow keys walk the list. Beside its reading pane, a row opens as they reach it. On its own, it waits for Enter. */
export function walkRows(event: React.KeyboardEvent, list: HTMLElement, pane: HTMLElement, pick: (id: string) => void) {
  const step = event.key === "ArrowDown" || event.key === "j" ? 1 : event.key === "ArrowUp" || event.key === "k" ? -1 : 0;
  if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const rows = [...list.querySelectorAll<HTMLElement>("[data-row]")];
  const next = rows[Math.min(rows.length - 1, Math.max(0, rows.indexOf(document.activeElement as HTMLElement) + step))];
  if (!next) return;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: "nearest" });
  if (pane.offsetParent !== null) pick(next.dataset.row!);
}

/** What was opened with Enter, or in place of the list, is where the keyboard and a screen reader go on from. What has to load first is waited for, unless they have gone elsewhere. */
export function readOn(event: React.MouseEvent, pane: HTMLElement) {
  if (event.detail !== 0 && pane.offsetParent !== null) return;
  const row = event.currentTarget;
  const arrived = () => {
    if (![row, document.body].includes(document.activeElement!)) return true;
    const heading = pane.querySelector<HTMLElement>("h2");
    heading?.focus({ preventScroll: true });
    return heading !== null;
  };
  requestAnimationFrame(() => {
    if (arrived()) return;
    const loading = new MutationObserver(() => { if (arrived()) loading.disconnect(); });
    loading.observe(pane, { childList: true, subtree: true });
  });
}

/** Back in the list, they are on the row they came from. */
export const backTo = (list: HTMLElement, id: string) => requestAnimationFrame(() => list.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));

/** Escape in what a row opened goes back to that row. In a form it does what the form says, and what closes inside keeps it with `stopPropagation`. */
export function escapes(event: React.KeyboardEvent, list: HTMLElement, id: string | undefined, close: () => void) {
  if (event.key !== "Escape" || !id || (event.target as HTMLElement).closest("form, input, select, textarea, dialog, [popover]")) return;
  if (list.offsetParent === null) close();
  backTo(list, id);
}

/** How many rows are drawn at first, and how many more each time they come near the last one. */
const STEP = 40;

/** They stop typing before I say what I found. */
const TYPED_MS = 800;

/** What a row says, written again only when the row or its `state` is another one. */
const Drawn = memo(function Drawn<Row>({ row, draw }: { row: Row; state?: string; draw: (row: Row) => React.ReactNode }) { return draw(row); }, (was, now) => was.row === now.row && was.state === now.state);

/**
 * A list beside the thing it opens. On a phone it is the list until something is picked (`open`), then only the reading pane.
 */
export function PickList<Row extends { id: string }>({ alone, label, asked = "", back, parts, whole = true, chosenId, open, hrefOf, onPick, head, empty, foot, renderRow, stateOf, children }: {
  /** There is nothing at all to pick from yet, so `head` and `empty` are one page, with no pane beside them. */
  alone?: boolean;
  /** The name of the list on show. A new name starts the list again from its chosen row. */
  label: string;
  /** What they narrow the list by. A screen reader hears how many are left when it changes. */
  asked?: string;
  /** Where the phone's back link goes, such as "Jobs". */
  back: string;
  /** The rows, in one part or under a heading for each. `more`: what comes after the last row of a part. */
  parts: { id: string; name?: string; count?: number; rows: Row[]; more?: React.ReactNode }[];
  /** False while more rows are on their way. */
  whole?: boolean;
  chosenId: string | undefined; open: boolean; hrefOf: (id: string | null) => string; onPick: (id: string | null) => void;
  head: React.ReactNode; empty: React.ReactNode; renderRow: (row: Row) => React.ReactNode; children: React.ReactNode;
  /** What comes after the last row of all, whatever is listed. */
  foot?: React.ReactNode;
  /** What `renderRow` looks at besides the row itself. */
  stateOf?: (row: Row) => string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const none = useRef<HTMLDivElement>(null);
  const left = useRef<() => string>(() => "");
  const heard = useRef(asked);
  useEffect(() => {
    if (heard.current === asked) return;
    const timer = setTimeout(() => { heard.current = asked; say(left.current()); }, TYPED_MS);
    return () => clearTimeout(timer);
  }, [asked]);
  const chosenRow = () => list.current?.querySelector<HTMLElement>("[aria-current=true]");
  // Thousands of rows are drawn as they come to them. The one that is open is always there.
  const rows = parts.flatMap((part) => part.rows);
  left.current = () => (rows.length ? `${rows.length} in ${label}.` : none.current?.innerText.replace(/\.?\n+/g, ". ") ?? "");
  const at = rows.findIndex((row) => row.id === chosenId);
  const [drawn, setDrawn] = useState(Math.max(at, 0) + STEP);
  if (at >= drawn) setDrawn(at + STEP);
  const last = drawn < rows.length ? rows[drawn - 1].id : null;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!last) return;
    // On a phone the page scrolls, and not the list.
    const root = list.current!.scrollHeight > list.current!.clientHeight ? list.current : null;
    const near = new IntersectionObserver((seen) => { if (seen.some((one) => one.isIntersecting)) setDrawn((n) => n + STEP); }, { root, rootMargin: "1200px" });
    near.observe(end.current!);
    return () => near.disconnect();
  }, [last]);
  let room = drawn;
  const shown = parts.map((part) => { const some = part.rows.slice(0, room); room -= some.length; return { ...part, some }; }).filter((part) => part.some.length);
  // A link can open a row far down the list, another list can be shorter than this one was scrolled, and the rest of the rows can come in above the one that is open.
  const placed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = chosenRow();
    if (list.current && (open || placed.current !== label)) list.current.scrollTop = row ? row.parentElement!.offsetTop - list.current.clientHeight / 3 : 0;
    placed.current = label;
  }, [label, whole]); // eslint-disable-line react-hooks/exhaustive-deps -- opening another row leaves the list where it is
  // The button that closed what was open is gone, or they used Back, so the keyboard goes on from its row.
  const opened = open ? chosenId ?? null : null;
  const was = useRef(opened);
  useEffect(() => {
    if (was.current && !opened && document.activeElement === document.body) backTo(list.current!, was.current);
    was.current = opened;
  }, [opened]);

  if (alone) return <div className="page-edge page-top pb-24"><div className="max-w-page">{head}{empty}{foot}</div></div>;
  return (
    <div className={TWO_PANES}>
      <div className={cn("flex min-h-0 flex-col lg:border-r lg:border-line", open && "max-lg:hidden")}>
        <div className="page-top px-5 pb-3">{head}</div>
        <div ref={list} className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {parts.every((part) => part.rows.length === 0) && <div ref={none} className="px-3 py-10">{empty}</div>}
          <div onKeyDown={(event) => { if (last && (event.target as HTMLElement).dataset.row === last) flushSync(() => setDrawn(drawn + STEP)); if ((event.target as HTMLElement).matches("[data-row]")) walkRows(event, list.current!, pane.current!, onPick); }}>
            {shown.map((part) => (
              <section key={part.id} aria-label={part.name ?? label}>
                {part.name && <h2 id={`part-${part.id}`} className="px-3 pb-1 pt-6 text-sm font-semibold">{part.name} <span className="font-normal text-quiet">{part.count?.toLocaleString("en-IN")}</span></h2>}
                <ul>
                  {part.some.map((row, i) => {
                    const on = row.id === chosenId;
                    return (
                      <li key={row.id} aria-setsize={part.rows.length} aria-posinset={i + 1}>
                        <a
                          href={hrefOf(row.id)}
                          data-row={row.id}
                          aria-current={on ? "true" : undefined}
                          onClick={(event) => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                            event.preventDefault();
                            readOn(event, pane.current!);
                            onPick(row.id);
                          }}
                          className={cn("row flex gap-3 px-3 py-2", on && "max-lg:not-hover:bg-transparent")}
                        >
                          <Drawn row={row} state={stateOf?.(row)} draw={renderRow as (row: unknown) => React.ReactNode} />
                        </a>
                      </li>
                    );
                  })}
                </ul>
                {part.some.length === part.rows.length && part.more}
              </section>
            ))}
            {last && <div ref={end} />}
          </div>
          {!last && foot && <div className="px-3">{foot}</div>}
        </div>
      </div>
      {/* What they write about is what they picked, so a better row that comes in above never takes its place. */}
      <div ref={pane} onInput={() => { if (!open && chosenId) onPick(chosenId); }} onKeyDown={(event) => escapes(event, list.current!, chosenId, () => onPick(null))} className={cn("relative min-h-0", !open && "max-lg:hidden")}>
        {open && (
          <div className="page-edge page-top lg:hidden">
            <a href={hrefOf(null)} onClick={(event) => { event.preventDefault(); onPick(null); }} className={BACK}><ArrowLeft aria-hidden className="size-4" /> {back}</a>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/** What a row of a pick list says: who it is, what it is, and how it scores. `more`: a line of its own below. `opened`: they have read it, so it steps back. */
export function PickRow({ tile, title, under, score, side, more, opened }: { opened?: boolean; tile: string; title: string; under: React.ReactNode; score: number | null; side?: React.ReactNode; more?: string | null }) {
  return (
    <>
      <Tile name={tile} />
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-x-4">
          <span className={cn("line-clamp-2 min-w-0 text-sm", opened ? "text-quiet" : "font-medium")}>{title}{opened && <span className="sr-only">, opened</span>}</span>
          {score !== null && <Fit score={score} className="shrink-0 text-sm" />}
        </span>
        <span className="flex justify-between gap-x-4 text-xs text-quiet">
          <span className="min-w-0 truncate">{under}</span>
          <span className="flex shrink-0">{side}</span>
        </span>
        {more && <span className="block truncate text-xs">{more}</span>}
      </span>
    </>
  );
}
