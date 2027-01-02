"use client";

import { Component, memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { glide } from "@/lib/glide.mjs";
import { nowhere } from "@/lib/keep-focus";
import { PAUSE_MS, rowFor, rowNamed } from "@/lib/list-keys.mjs";
import { useSaid } from "@/lib/use-said";
import { Fit } from "./fit";
import { useSamePlace } from "./keep-place";
import { BACK, IN_WINDOW } from "./back";
import { Tile } from "./tile";

/** A list beside a reading pane, each scrolling by itself. */
export const TWO_PANES = "@max-two/page:overflow-x-clip @two/page:grid @two/page:h-dvh @two/page:grid-cols-list";

const rowIn = (list: HTMLElement, id: string) => list.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
/** Back in the list, they are on the row they came from. */
export const backTo = (list: HTMLElement, id: string) => requestAnimationFrame(() => rowIn(list, id)?.focus({ preventScroll: true }));

/** The keyboard and a screen reader go on in what they opened, from its title. What has to load first is waited for, unless they have gone elsewhere. */
function goIn(row: HTMLElement, pane: HTMLElement) {
  const arrived = () => {
    if (![row, document.body].includes(document.activeElement as HTMLElement)) return true;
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

/** Here the keys are for what they write or choose, or they close what is open. What closes by itself inside keeps Escape with `stopPropagation`. */
const OWN_KEYS = "form, input, select, textarea, dialog, [popover], [contenteditable]";
/** Something stays open for this long before it counts as read, so a walk through the list marks nothing. */
const READ_MS = 1500;
/** They rest on a row for this long before what stands above and below it is read ahead. */
const REST_MS = 150;
/** How many rows are drawn at first, and how many more each time they come near the last one. */
const STEP = 40;
/** What stays in sight of the page before when Space reads on. */
const OVERLAP = 48;

type Item<Row> = { row: Row; at: number; of: number; on: boolean; stop: boolean; state?: string; hrefOf: (id: string | null) => string; draw: (row: Row) => React.ReactNode };
/** One row. It is drawn again only when it is another one, so a walk through thousands of them draws two each time. */
const Item = memo(function Item({ row, at, of, on, stop, hrefOf, draw }: Item<{ id: string }>) {
  return (
    <li aria-setsize={of} aria-posinset={at}>
      {/* A link, so that a screen reader has it among its links and it can be opened in a window of its own. Tab stops at one of them only. */}
      <a href={hrefOf(row.id)} data-row={row.id} tabIndex={stop ? 0 : -1} aria-current={on ? "true" : undefined} className={cn("row flex gap-3 px-3 py-2", on && "@max-two/page:not-hover:bg-transparent @max-two/page:not-hover:shadow-none")}>{draw(row)}</a>
    </li>
  );
}, (was, now) => (["row", "at", "of", "on", "stop", "state"] as const).every((part) => was[part] === now[part])) as <Row>(props: Item<Row>) => React.ReactNode;

/** How far down each list was, by its name, for when they come back to it. */
const places = new Map<string, number>();
/** The curve of everything that comes to rest, as in `globals.css`. */
const REST = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** What moves when a row goes or comes: the rows, what stands over and under them, and the lines at the end. */
const THINGS = "[data-row], :scope > div > section > :not(ul), :scope > [data-foot]";
type Tops = Map<string | HTMLElement, number>;
/**
 * When a row leaves the list or comes to it, the others close the gap or make room, so it is seen to happen. Another list, one they narrow, and the first look change at once.
 * What they look at stays where it is while rows come in above it. Not every browser does that, so none does it here (`overflow-anchor`).
 * A class, because only a class hears of a change while the old rows still stand.
 */
class Glide extends Component<{ /** Which list this is. */ of: string; rows: string; list: React.RefObject<HTMLElement | null> }> {
  things = () => [...this.props.list.current!.querySelectorAll<HTMLElement>(THINGS)];
  tops = (): Tops => new Map(this.things().map((thing) => [thing.dataset.row ?? thing, thing.getBoundingClientRect().top]));
  getSnapshotBeforeUpdate(was: Glide["props"]) {
    return was.of === this.props.of && was.rows !== this.props.rows && this.props.list.current!.offsetParent ? this.tops() : null;
  }
  componentDidUpdate(_was: unknown, _state: unknown, was: Tops | null) {
    if (was) queueMicrotask(() => this.play(was)); // once the list has put the row that is open in sight
  }
  play(was: Tops) {
    const list = this.props.list.current;
    if (!list) return;
    const things = this.things();
    for (const thing of things) for (const motion of thing.getAnimations()) if (motion.id === "glide") motion.cancel();
    const pane = list.scrollHeight > list.clientHeight ? list : null; // on a phone the page scrolls
    const page = pane ?? document.scrollingElement!;
    const [top, bottom] = pane ? [pane.getBoundingClientRect().top, pane.getBoundingClientRect().bottom] : [0, innerHeight];
    let now = this.tops();
    const seen = page.scrollTop > 0 && [...was].find(([key, at]) => at >= top && now.has(key));
    if (seen) {
      page.scrollTop += now.get(seen[0])! - seen[1];
      now = this.tops();
    }
    const moves = matchMedia("(prefers-reduced-motion: reduce)").matches ? null : glide<HTMLElement>(was, now);
    if (!moves) return;
    for (const thing of things) {
      const key = thing.dataset.row ?? thing;
      const [at, far] = [now.get(key)!, moves.from.get(key)];
      if (Math.min(at, at + (far ?? 0)) > bottom || Math.max(at, at + (far ?? 0)) + thing.offsetHeight < top) continue;
      if (far) thing.animate([{ transform: `translateY(${far}px)` }, { transform: "none" }], { id: "glide", duration: 240, easing: REST });
      else if (moves.fresh.includes(key)) thing.animate([{ opacity: 0 }, { opacity: 1 }], { id: "glide", duration: 160, delay: 60, fill: "backwards", easing: "ease" }); // there is room for it by then
    }
  }
  render() { return null; }
}

/**
 * A list beside the thing it opens. On a phone it is the list until something is picked (`open`), then only the reading pane.
 * Its keys are those of a list on a Mac, and docs/DESIGN.md has them all. What changes something is a command (use-command.ts) and no key of the list.
 */
export function PickList<Row extends { id: string; name?: string; company?: string; title?: string }>({ alone, label, asked = "", back, parts, whole = true, chosenId, open, hrefOf, onPick, onNear, onRead, head, empty, foot, said, renderRow, stateOf, children }: {
  /** There is nothing at all to pick from yet, so `head` and `empty` are one page, with no pane beside them. */
  alone?: boolean;
  /** The name of the list on show. A new name starts the list again from its chosen row. */
  label: string;
  /** What they narrow the list by. When this or the list is another one, a screen reader hears how many there are. */
  asked?: string;
  /** Where the phone's back link goes, such as "Jobs". */
  back: string;
  /** The rows, in one part or under a heading for each. `beside`: a control next to the heading. `none`: what is said in place of its rows. `more`: what comes after its last row. */
  parts: { id: string; name?: string; count?: number; beside?: React.ReactNode; rows: Row[]; none?: React.ReactNode; more?: React.ReactNode }[];
  /** False while more rows are on their way. */
  whole?: boolean;
  chosenId: string | undefined; open: boolean; hrefOf: (id: string | null) => string; onPick: (id: string | null) => void;
  /** They may open this one next, so what it opens can be read ahead. */
  onNear?: (id: string) => void;
  /** They have opened this one, and have not only passed it on their way through the list. */
  onRead?: (id: string) => void;
  head: React.ReactNode; empty?: React.ReactNode; renderRow: (row: Row) => React.ReactNode; children: React.ReactNode;
  /** What comes after the last row of all, whatever is listed. */
  foot?: React.ReactNode;
  /** What just happened to a row that is gone, and the way back. It stays in sight under the list. On a phone it is on the list only, so what is open says it too. */
  said?: React.ReactNode;
  /** What `renderRow` looks at besides the row itself. */
  stateOf?: (row: Row) => string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const none = useRef<HTMLDivElement>(null);
  useSamePlace(pane, () => { if (chosenId) onPick(chosenId); });
  // Thousands of rows are drawn as they come to them. The one that is open is always there.
  const rows = parts.flatMap((part) => part.rows);
  useSaid(`${label} ${asked}`, () => (rows.length ? `${rows.length} in ${label}.` : none.current?.innerText.replace(/\.?\n+/g, ". ") ?? ""));
  const at = rows.findIndex((row) => row.id === chosenId);
  const [{ drawn, of }, setDrawn] = useState({ drawn: Math.max(at, 0) + STEP, of: `${label} ${asked}` });
  const draw = (to: number) => setDrawn((now) => ({ ...now, drawn: Math.max(now.drawn, to) }));
  if (of !== `${label} ${asked}`) setDrawn({ drawn: Math.max(at, 0) + STEP, of: `${label} ${asked}` }); // another list starts short again
  else if (at >= drawn) draw(at + STEP);
  const last = drawn < rows.length ? rows[drawn - 1].id : null;
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!last) return;
    // On a phone the page scrolls, and not the list.
    const root = list.current!.scrollHeight > list.current!.clientHeight ? list.current : null;
    const near = new IntersectionObserver((seen) => { if (seen.some((one) => one.isIntersecting)) draw(drawn + STEP); }, { root, rootMargin: "1200px" });
    near.observe(end.current!);
    return () => near.disconnect();
  }, [last, drawn]);
  let before = 0;
  const shown = parts.map((part) => { const from = before; before += part.rows.length; return { ...part, some: part.rows.slice(0, Math.max(0, drawn - from)) }; }).filter((part) => part.some.length || (part.none && !part.rows.length));
  // A link can open a row far down the list, another list can be shorter than this one was scrolled, and the rest of the rows can come in above the one that is open.
  const placed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = chosenId && list.current && rowIn(list.current, chosenId);
    if (list.current && (open || placed.current !== label)) {
      const [top, height, was] = [row ? row.parentElement!.offsetTop : 0, list.current.clientHeight, places.get(label)];
      // As they left it: they come from a list behind it, or from another page and what is open is in sight there.
      const back = placed.current !== label && was !== undefined && (placed.current !== null || (top >= was && top < was + height));
      list.current.scrollTop = back ? was : row ? top - height / 3 : 0;
    }
    placed.current = label;
  }, [label, whole]); // eslint-disable-line react-hooks/exhaustive-deps -- opening another row leaves the list where it is
  // With room for one of the two, each comes from its own side when it takes the place of the other. What they see first just stands there.
  const [first, setFirst] = useState<boolean | null>(open);
  if (first !== null && first !== open) setFirst(null);
  const turns = first === null;
  // The button that closed what was open is gone, or they used Back, so the keyboard goes on from its row.
  const opened = open ? chosenId ?? null : null;
  const was = useRef(opened);
  useEffect(() => {
    const row = was.current;
    was.current = opened;
    if (row && !opened && nowhere()) requestAnimationFrame(() => { if (nowhere() && list.current) rowIn(list.current, row)?.focus({ preventScroll: true }); }); // a second Back can have put it somewhere since
  }, [opened]);
  const near = useEffectEvent(() => { for (const next of [rows[at + 1], rows[at - 1]]) if (at >= 0 && next) onNear?.(next.id); });
  useEffect(() => {
    const timer = setTimeout(near, REST_MS);
    return () => clearTimeout(timer);
  }, [chosenId]);
  const read = useEffectEvent((id: string) => onRead?.(id));
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(() => read(opened), READ_MS);
    return () => clearTimeout(timer);
  }, [opened]);

  /** The list and what is open have room beside each other. */
  const isBeside = () => list.current?.offsetParent != null && pane.current!.offsetParent !== null;
  /** The row the keyboard was on last, and what was open then. On its own the list opens nothing on the way, so Tab has to find the row and not what is open. */
  const [on, setOn] = useState<{ id: string; with: string | undefined } | null>(null);
  const stop = (on && on.with === chosenId && rows.some((row) => row.id === on.id) ? on.id : at >= 0 ? chosenId : rows[0]?.id) ?? null;
  const had = useRef<HTMLElement | null>(null);
  // What is open is in sight in the list too. When its row is another one than the keyboard is on, because that one is gone or came back, the keyboard goes along.
  useLayoutEffect(() => {
    const row = chosenId && isBeside() && rowIn(list.current!, chosenId);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    const now = document.activeElement;
    if (now === document.body ? had.current && !had.current.isConnected : now?.matches("[data-row]") && list.current!.contains(now)) row.focus({ preventScroll: true });
  }, [chosenId]);

  /** The next page of what is open, or the one before. */
  const readOn = (way: 1 | -1) => {
    const page = pane.current!.querySelector("article");
    page?.scrollBy({ top: way * (page.clientHeight - OVERLAP), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  // After a press on plain text the keyboard is nowhere, and the window itself has nothing to scroll.
  const pageKeys = useEffectEvent((event: KeyboardEvent) => {
    if (!/^Page(?:Up|Down)$/.test(event.key) || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || !nowhere() || !isBeside()) return;
    event.preventDefault();
    readOn(event.key === "PageDown" ? 1 : -1);
  });
  useEffect(() => {
    document.addEventListener("keydown", pageKeys);
    return () => document.removeEventListener("keydown", pageKeys);
  }, []);

  /** The row that was chosen when it was pressed, so letting it go does not choose it again. */
  const pressed = useRef<string | null>(null);
  const typed = useRef({ text: "", at: -Infinity });
  const keys = (event: React.KeyboardEvent) => {
    const row = event.target as HTMLElement;
    if (!row.matches("[data-row]") || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    const { key } = event;
    const here = rows.findIndex(({ id }) => id === row.dataset.row);
    const word = event.timeStamp - typed.current.at < PAUSE_MS ? typed.current.text : "";
    if (key === "ArrowRight") { event.preventDefault(); return row.click(); }
    if (key === " " && !word) {
      if (!isBeside()) return; // the page is the list, and scrolls by itself
      event.preventDefault();
      return readOn(event.shiftKey ? -1 : 1);
    }
    const letter = [...key].length === 1;
    if (letter) typed.current = { text: word + key, at: event.timeStamp };
    const to = letter ? rowNamed(typed.current.text, here, rows.map(({ name, company, title }) => [name, company, title].filter((one) => one !== undefined))) : rowFor(key, here, rows.length, key.startsWith("Page") ? inSight() : 0);
    if (to === undefined || to < 0) return;
    event.preventDefault();
    if (to >= drawn) flushSync(() => draw(to + STEP));
    const next = rowIn(list.current!, rows[to].id)!;
    next.focus({ preventScroll: true });
    if (to === 0) (isBeside() ? list.current! : window).scrollTo(0, 0); // with the heading over it
    else next.scrollIntoView({ block: key === "End" ? "start" : "nearest" });
    if (isBeside()) onPick(rows[to].id);
  };
  const inSight = () => {
    const [top, bottom] = isBeside() ? [list.current!.getBoundingClientRect().top, list.current!.getBoundingClientRect().bottom] : [0, innerHeight];
    return Math.max(1, [...list.current!.querySelectorAll("[data-row]")].filter((row) => { const box = row.getBoundingClientRect(); return box.top >= top && box.bottom <= bottom; }).length);
  };
  /** From the search down to what it found. */
  const fromSearch = (event: React.KeyboardEvent) => {
    if (!stop || event.nativeEvent.isComposing || !(event.target as HTMLElement).matches('[type="search"]') || !(event.key === "ArrowDown" || (event.key === "Enter" && isBeside()))) return;
    event.preventDefault();
    rowIn(list.current!, stop)?.focus();
  };

  if (alone) return <div className="page-edge page-top pb-24"><div className="mx-auto max-w-page">{head}{empty}{foot}</div></div>;
  return (
    <div className={TWO_PANES}>
      <div className={cn("@container flex min-h-0 flex-col @two/page:border-r @two/page:border-line", open ? "@max-two/page:hidden" : turns && "@max-two/page:comes-back")}>
        <div onKeyDown={fromSearch} className="page-top px-5 pb-3">{head}</div>
        <div ref={list} onScroll={({ currentTarget: at }) => { places.set(label, at.scrollTop); at.toggleAttribute("data-scrolled", at.scrollTop > 0); }} className="relative min-h-0 flex-1 scroll-pt-4 scroll-pb-1 overflow-y-auto data-scrolled:[mask-image:linear-gradient(transparent,black_1rem)] px-2 pb-4 [overflow-anchor:none]">
          <Glide of={`${label} ${asked} ${whole}`} rows={rows.map(({ id }) => id).join()} list={list} />
          {empty && !rows.length && <div ref={none} className="px-3 py-10">{empty}</div>}
          <div
            onKeyDown={keys}
            onPointerDown={(event) => { const row = (event.target as Element).closest<HTMLElement>("[data-row]"); if (row && row.dataset.row !== chosenId) onNear?.(row.dataset.row!); }}
            onFocus={(event) => { if (event.target.matches("[data-row]")) { had.current = event.target; setOn({ id: event.target.dataset.row!, with: chosenId }); } }}
            onBlur={(event) => { if (event.relatedTarget) had.current = null; }}
            // As in every list of a Mac, a row is chosen when it is pressed and not when it is let go. A finger that scrolls presses nothing.
            onMouseDown={(event) => {
              pressed.current = null;
              const row = (event.target as Element).closest<HTMLElement>("[data-row]");
              if (!row || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !isBeside()) return;
              if (document.documentElement.dataset.window) { event.preventDefault(); row.focus({ preventScroll: true }); } // the window has no focus of its own for a link, and drags none
              onPick(pressed.current = row.dataset.row!);
            }}
            onClick={(event) => {
              const row = (event.target as Element).closest<HTMLElement>("[data-row]");
              if (!row || event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              row.focus({ preventScroll: true }); // Safari and the Mac window do not do it for a link, and the arrow keys go on from here
              if (event.detail === 0 || !isBeside()) goIn(row, pane.current!); // with a key, or in place of the list
              if (event.detail === 0 || pressed.current !== row.dataset.row) onPick(row.dataset.row!);
              onRead?.(row.dataset.row!);
            }}
          >
            {shown.map((part, n) => (
              <section key={part.id} aria-label={part.name ?? label}>
                {part.name && <div className={cn("flex items-center px-3 pb-1", n ? "pt-6" : "pt-2")}><h2 id={`part-${part.id}`} className="text-sm font-semibold">{part.name} <span className="font-normal text-quiet">{part.count?.toLocaleString("en-IN")}</span></h2>{part.beside}</div>}
                {!part.rows.length && <p className="px-3 py-1 text-sm text-quiet">{part.none}</p>}
                {/* Safari counts a list without marks as one only when it is told so. */}
                <ul role="list">{part.some.map((row, i) => <Item key={row.id} row={row} at={i + 1} of={part.rows.length} on={row.id === chosenId} stop={row.id === stop} state={stateOf?.(row)} hrefOf={hrefOf} draw={renderRow} />)}</ul>
                {part.some.length === part.rows.length && part.more}
              </section>
            ))}
            {last && <div ref={end} />}
          </div>
          {!last && foot && <div data-foot className="px-3">{foot}</div>}
        </div>
        {said && <div className="foot px-5"><div className="animate-settle">{said}</div></div>}
      </div>
      {/* What they write about is what they picked, so a better row that comes in above never takes its place. */}
      <div
        ref={pane}
        onInput={() => { if (!open && chosenId) onPick(chosenId); }}
        onKeyDown={(event) => {
          if (!/^(Escape|ArrowLeft)$/.test(event.key) || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !(chosenId || open) || (event.target as HTMLElement).closest(OWN_KEYS)) return;
          const beside = isBeside();
          if (!beside) onPick(null);
          const row = chosenId ?? (beside ? stop : null); // what is open can be no row of its own
          if (row) backTo(list.current!, row);
        }}
        className={cn("@container relative min-h-0", !open ? "@max-two/page:hidden" : turns && "@max-two/page:comes")}
      >
        {open && (
          <div className="page-edge page-top @two/page:hidden">
            <a href={hrefOf(null)} onClick={(event) => { event.preventDefault(); onPick(null); }} className={BACK}><ArrowLeft aria-hidden className="size-4" /> {back}</a>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

/** A way to another list of the same page. That list is a place of its own, so Back leads from it to where they were. */
function ListLink({ href, onGo, className, children }: { href: string; onGo?: () => void; className: string; children: React.ReactNode }) {
  const go = (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onGo?.();
    window.history.pushState(null, "", href);
    // They came with a key, so they go on with the keys there.
    if (event.detail === 0) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-row][tabindex="0"]')?.focus({ preventScroll: true }));
    scrollTo(0, 0);
  };
  return <a href={href} onClick={go} className={className}>{children}</a>;
}

/** The top of a list. `about` is what one of the lists behind the first page holds, and `back` leads from it to that page. */
export function ListHead({ title, about, back, action, children }: { title: string; about?: string; back?: { href: string; label: string; onGo?: () => void }; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <>
      {back && <ListLink {...back} className={cn(BACK, IN_WINDOW)}><ArrowLeft aria-hidden className="size-4" /> {back.label}</ListLink>}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><h1 className={cn("text-2xl font-semibold finger:min-h-11 finger:content-center", !back && "in-data-[window=mac]:sr-only")}>{title}</h1>{action}</div>
      {about && <p className="mt-1 text-pretty text-sm text-quiet">{about}</p>}
      {children}
    </>
  );
}

export const ListLines = ({ children }: { children: React.ReactNode }) => <div className="mt-3 border-t border-line pt-3"><ul role="list" className="-mx-3">{children}</ul></div>;

/** One line for a list behind this one, with how much is on it. `away`: it leads to another page. */
export function ListLine({ href, label, count, away, onGo }: { href: string; label: string; count: number; away?: boolean; onGo?: () => void }) {
  const [look, says] = ["row flex min-h-10 items-center gap-2 text-sm finger:min-h-11", <>
    <span className="min-w-0 flex-1 font-medium">{label}</span>
    <span className="tabular-nums text-quiet">{count.toLocaleString("en-IN")}</span>
    <ChevronRight aria-hidden className="size-4 shrink-0 text-quiet" />
  </>];
  return <li>{away ? <Link href={href} className={look}>{says}</Link> : <ListLink href={href} onGo={() => { places.delete(label); onGo?.(); }} className={look}>{says}</ListLink>}</li>;
}

/** What a row of a pick list says: who it is, what it is, and how it scores. `side`: the one word that matters, on a line of its own, so it is always in the same place. `opened`: they have read it, so it steps back. `says`: one sentence about it, only where what the row opens is not beside the list. */
export function PickRow({ tile, title, under, score, side, opened, says }: { says?: string | null; opened?: boolean; tile: string; title: string; under: React.ReactNode; score: number | null; side?: React.ReactNode }) {
  return (
    <>
      <Tile name={tile} />
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-x-4">
          <span className={cn("line-clamp-2 min-w-0 text-sm", opened ? "text-quiet @two/page:in-aria-[current=true]:font-medium @two/page:in-aria-[current=true]:text-ink" : "font-medium")}>{title}{opened && <span className="sr-only">, opened</span>}</span>
          {score !== null && <Fit score={score} className="shrink-0 text-sm" />}
        </span>
        <span className="block text-xs text-quiet">{under}</span>
        {side && <span className="block text-xs text-quiet">{side}</span>}
        {says && <span className={cn("mt-1 block max-w-field text-pretty text-sm @two/page:hidden", opened && "text-quiet")}>{says}</span>}
      </span>
    </>
  );
}
