"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Bold, GripVertical, Redo2, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { addAfter, getAt, joinWithPrevious, linesOf, moveItem, placeOf, removeItem, setAt, splitBullet } from "@/lib/cv-page/edits.mjs";
import { SHEETS, paperHtml, plain, runsOf, toHtml, toMarkdown, toggleBold } from "@/lib/cv-page/paper.mjs";
import { onOneRow, spread, withBars } from "@/lib/cv-page/one-row.mjs";
import type { Cv, CvFile, Row } from "@/lib/cv-page/types";
import { useMac } from "@/lib/use-mac";
import { useRouter } from "@/lib/use-router";

/** What changed the CV last: "undo" puts the caret back at the change, the rest leave it alone. */
export type ChangedBy = "typing" | "undo" | "other";
type Box = { top: number; left: number; width: number; height: number };
type Fit = { /** In percent of one page: 140 is a second page that is 40% full. */ fill: number; /** Where the second page starts. */ second: number | null; over: number; /** Lines on the second page. */ past: number; /** Lines that still fit on the first. */ room: number; end: number; height: number; long: (Box & { lines: number })[]; shown: Box | null };

// The paper is white in both themes, as it prints, so its two tints are fixed here and not theme tokens.
const EDITING = `
html { overflow: hidden; background: #fff; }
body { position: relative; width: var(--sheet); padding: var(--page-margin); overflow: hidden; }
[data-path] { white-space: pre-wrap; cursor: text; outline: none; }
[data-path]:hover { background: rgb(15 95 71 / 0.07); border-radius: 2px; }
[data-path]:focus { background: rgb(15 95 71 / 0.12); box-shadow: -3px 0 0 rgb(15 95 71 / 0.12), 3px 0 0 rgb(15 95 71 / 0.12); }
[data-path]:empty::before { content: attr(data-hint); font-weight: 400; color: #5c6662; }
.award-item:not(:hover):not(:focus-within) .award-org:empty::before { content: ""; }
[data-fact] { cursor: default; }
[data-to] { cursor: pointer; }
[data-fact]:focus-visible { outline: 2px solid #0f5f47; outline-offset: 1px; }
[data-here]:not(:focus) { background: rgb(15 95 71 / 0.09); box-shadow: -3px 0 0 rgb(15 95 71 / 0.09), 3px 0 0 rgb(15 95 71 / 0.09); }
[data-new] { background: rgb(15 95 71 / 0.16); }
[data-check] { text-decoration: underline dotted #9a5b00; text-underline-offset: 3px; }
::selection { background: #cfe6db; color: #0c2b20; }`;

const HINTS: [RegExp, string][] = [[/bullets/, "What you did, how, and what it changed"], [/context/, "What the company does"], [/projects.*name/, "Project: what it is"], [/projects/, "What it does, and the proof it works"], [/title/, "What you do, in one line"], [/org/, "Where"], [/category/, "Kind of skill"], [/items/, "Skill | Skill | Skill"]];

function nameOf(path: string, cv: Cv) {
  const [list, at, key, n] = path.split(".");
  if (list === "experience") return key === "bullets" ? `Bullet ${Number(n) + 1}, ${cv.experience[Number(at)].role}` : `About ${cv.experience[Number(at)].company}`;
  if (list === "projects") return `Project ${Number(at) + 1}, ${key === "bullets" ? `bullet ${Number(n) + 1}` : key}`;
  if (list === "awards") return `Award or talk ${Number(at) + 1}, ${key === "org" ? "where" : "title"}`;
  if (list === "skills") return `Skills row ${Number(at) + 1}, ${key === "items" ? "skills" : "kind"}`;
  return list === "candidate" ? "Headline" : list === "summary" ? "Summary" : `Strength ${Number(at) + 1}`;
}

/** The lines of text in an element, as generate-pdf.mjs counts them. */
function textLines(el: Element) {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  const texts = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lines: { left: number; right: number; top: number; bottom: number; middle: number }[] = [];
  while (texts.nextNode()) {
    if (!texts.currentNode.textContent?.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    for (const { left, right, top, bottom, height } of range.getClientRects()) {
      if (right === left) continue;
      const middle = top + height / 2;
      const line = lines.find((l) => Math.abs(l.middle - middle) < height / 2);
      if (line) Object.assign(line, { left: Math.min(line.left, left), right: Math.max(line.right, right), top: Math.min(line.top, top), bottom: Math.max(line.bottom, bottom) });
      else lines.push({ left, right, top, bottom, middle });
    }
  }
  return lines;
}

// The template keeps a heading with what stands under it, and never splits one of the others.
const HEADINGS = ".section-title, .job-header, .job-context, .project-header";
const BLOCKS = `${HEADINGS}, .job li, .project li, .project-desc, .edu-item, .award-item, .skill-item`;
/** Where print starts the second page, when the first ends at `end`. */
function turnOf(page: Element, end: number) {
  const blocks = [...page.querySelectorAll(BLOCKS)];
  let at = blocks.findIndex((el) => el.getBoundingClientRect().bottom > end + 0.5);
  while (at > 0 && blocks[at - 1].matches(HEADINGS)) at -= 1;
  return at < 0 ? null : blocks[at].getBoundingClientRect().top - 3;
}

const lineLimit = (el: Element) => Number(getComputedStyle(el).getPropertyValue("--max-lines")) || 0;
const boxOf = (el: Element): Box => { const { top, left, width, height } = el.getBoundingClientRect(); return { top, left, width, height }; };
const length = (el: Element) => el.textContent?.length ?? 0;

function caretIn(el: HTMLElement) {
  const selection = el.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  const upTo = (node: Node, offset: number) => {
    const before = el.ownerDocument.createRange();
    before.selectNodeContents(el);
    before.setEnd(node, offset);
    return before.toString().length;
  };
  return { start: upTo(range.startContainer, range.startOffset), end: upTo(range.endContainer, range.endOffset), range };
}

function select(el: HTMLElement, start: number, end = start) {
  const doc = el.ownerDocument;
  const point = (at: number): [Node, number] => {
    const texts = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = at;
    while (texts.nextNode()) {
      const node = texts.currentNode as Text;
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    return [el, el.childNodes.length];
  };
  if (doc.activeElement !== el) el.focus();
  const range = doc.createRange();
  range.setStart(...point(start));
  range.setEnd(...point(end));
  const selection = doc.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** What they chose beside the page. Each choice is a new one, also of the same line. `enter`: the caret goes there too. */
export type Pick = { need: string | null; path: string | null; enter?: boolean };

export function Paper({ cv, main, pages, by, css, larger, smaller, pick, checks, onLine, onChange, onUndo, onRedo, canUndo, canRedo, onSave, save, fresh }: {
  /** The CV all the others start from: longer than a page is fine there. */
  main: boolean;
  /** The most pages it may take. They are drawn as one sheet, with a line where the next one starts. */
  pages: number;
  cv: Cv; by: ChangedBy; css: string; larger: CvFile["larger"]; smaller: CvFile["smaller"]; pick: Pick; fresh: Set<string> | null;
  /** The lines I put there in new words, for them to look at. */
  checks: string[];
  /** The line they are in, and how it is printed. */
  onLine: (path: string, row: Row) => void;
  onChange: (cv: Cv, typedIn: string | null) => void; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean; onSave: () => void; /** The button, where the head of the page scrolls away with it. */ save: React.ReactNode;
}) {
  const shown = pick.path;
  const frame = useRef<HTMLIFrameElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const drawn = useRef<Cv | null>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [room, setRoom] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<{ item: string; box: Box } | null>(null);
  const [tip, setTip] = useState<{ text: string; to?: string; box: Box; /** They clicked it, so it stays while they go to its link. */ stays: boolean } | null>(null);
  const [drag, setDrag] = useState<{ item: string; to: number; y: number } | null>(null);

  const sheet = SHEETS[cv.page_format ?? "a4"];
  const scale = !room ? 0 : zoomed ? 1 : Math.min(1.5, room / sheet.width);
  const lang = cv.lang ?? "en";
  const source = useMemo(() => `<!DOCTYPE html><html lang="${lang.replace(/[^\w-]/g, "")}" style="--sheet:${sheet.width}px"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'self'"><style>${css}</style><style id="editing">${EDITING}</style></head><body></body></html>`, [css, lang, sheet.width]);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ready = () => { if (el.contentDocument?.getElementById("editing") && el.contentDocument.readyState === "complete") setDoc(el.contentDocument); };
    ready();
    el.addEventListener("load", ready);
    const resize = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    if (desk.current) resize.observe(desk.current);
    return () => { el.removeEventListener("load", ready); resize.disconnect(); };
  }, []);

  const lineAt = (path: string) => doc?.querySelector<HTMLElement>(`[data-path="${path}"]`) ?? null;
  const itemAt = (item: string) => doc?.querySelector<HTMLElement>(`[data-item="${item}"]`) ?? null;
  /** A project's bullets are items inside it. */
  const within = (el: Element | null, item: string) => `${itemOf(el)}.`.startsWith(`${item}.`);
  const itemOf = (el: Element | null) => el?.closest<HTMLElement>("[data-item]")?.dataset.item ?? null;

  const measure = useCallback(() => {
    const page = doc?.querySelector(".page");
    if (!doc || !page) return;
    const margin = Number.parseFloat(getComputedStyle(doc.body).paddingTop);
    const onePage = sheet.height - 2 * margin;
    const end = margin + pages * onePage;
    const used = (all: { bottom: number }[]) => ((Math.max(...all.map((line) => line.bottom)) - margin) / onePage) * 100;
    // The look the PDF gets, chosen as `buildCv` in agent/cv.mjs does.
    const { style } = doc.documentElement;
    const looks = Object.entries(larger?.style ?? {});
    const wear = (look: [string, string][]) => look.forEach(([name, value]) => style.setProperty(name, value));
    const tooLong = () => page.getBoundingClientRect().bottom > end + 0.5;
    const usual = () => ["--air", ...looks.map(([name]) => name)].forEach((name) => style.removeProperty(name));
    const longLines = () => [...page.querySelectorAll("*")].flatMap((el) => {
      const limit = lineLimit(el);
      if (!limit || limit === lineLimit(el.parentElement!)) return [];
      const rows = textLines(el);
      if (rows.length <= limit) return [];
      const extra = rows.slice(limit);
      return [{ lines: rows.length, top: extra[0].top, left: extra[0].left, width: Math.max(...extra.map((row) => row.right)) - extra[0].left, height: extra.at(-1)!.bottom - extra[0].top }];
    });
    usual();
    onOneRow(doc);
    if (smaller && tooLong()) { wear(Object.entries(smaller)); onOneRow(doc); }
    if (larger && used(textLines(page)) < larger.under) {
      const before = longLines().length;
      wear(looks);
      onOneRow(doc);
      if (tooLong() || longLines().length > before) { usual(); onOneRow(doc); }
    }
    // How much more could stand there counts before the lines move apart.
    const room = Math.floor((margin + onePage - page.getBoundingClientRect().bottom) / Number.parseFloat(getComputedStyle(doc.body).lineHeight));
    const fill = Math.round(used(textLines(page)));
    spread(onePage, doc);
    const lines = textLines(page);
    const last = page.getBoundingClientRect().bottom;
    const over = last > end + 0.5 ? Math.max(1, lines.filter((line) => line.bottom > end + 0.5).length) : 0;
    const target = shown && (doc.querySelector(`[data-path="${shown}"]`) ?? doc.querySelector(`[data-item="${shown}"]`));
    setFit({
      fill, over, long: longLines(), end, second: turnOf(page, margin + onePage), height: Math.max(sheet.height, last + margin),
      past: lines.filter((line) => line.bottom > margin + onePage + 0.5).length, room, shown: target ? boxOf(target) : null,
    });
  }, [doc, sheet.height, larger, smaller, shown, pages]);

  const draw = useCallback((next: Cv) => {
    if (!doc) return;
    doc.body.innerHTML = paperHtml(next);
    drawn.current = next;
    for (const el of doc.querySelectorAll<HTMLElement>("[data-path]")) {
      const path = el.dataset.path!;
      el.contentEditable = "true";
      el.setAttribute("role", "textbox");
      el.setAttribute("aria-label", nameOf(path, next));
      el.dataset.hint = HINTS.find(([kind]) => kind.test(path))?.[1] ?? "";
    }
    for (const el of doc.querySelectorAll<HTMLElement>("[data-fact]")) {
      el.tabIndex = 0;
      if (el.dataset.to) el.setAttribute("role", "link");
      el.setAttribute("aria-description", el.dataset.fact!);
    }
    setHover(null);
    setTip(null);
    measure();
  }, [doc, measure]);

  // Typing has already changed the page by the time the CV comes back here, so only other changes redraw it.
  useLayoutEffect(() => {
    if (!doc || cv === drawn.current) return;
    const before = drawn.current;
    draw(cv);
    if (!before) void doc.fonts.ready.then(measure);
    if (!before || by !== "undo") return;
    const old = new Map(linesOf(before).map(({ path, text }) => [path, text]));
    const changed = linesOf(cv).find(({ path, text }) => old.get(path) !== text);
    const el = changed && lineAt(changed.path);
    if (!el) return;
    const [was, now] = [plain(old.get(changed.path) ?? ""), plain(changed.text)];
    let tail = 0;
    while (tail < Math.min(was.length, now.length) && was.at(-1 - tail) === now.at(-1 - tail)) tail += 1;
    select(el, now.length - tail);
  });

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    if (!doc) return;
    doc.fonts.addEventListener("loadingdone", measure);
    return () => doc.fonts.removeEventListener("loadingdone", measure);
  }, [doc, measure]);
  useEffect(() => {
    if (!doc) return;
    for (const el of doc.querySelectorAll<HTMLElement>("[data-path]")) {
      el.toggleAttribute("data-new", Boolean(fresh?.has(el.dataset.path!)));
      el.toggleAttribute("data-check", checks.includes(el.dataset.path!));
      el.toggleAttribute("data-here", el.dataset.path === active); // the line that "This line" is about, also while they press something beside the page
    }
  }, [doc, fresh, checks, active, cv]);
  useEffect(() => {
    if (shown && doc && lineAt(shown)) setActive(shown);
    if (pick.enter && shown && lineAt(shown)) return select(lineAt(shown)!, 0);
    if (shown && doc) (lineAt(shown) ?? itemAt(shown))?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [doc, pick]); // Only when the pick changes, not on every edit after it.

  const tellLine = useEffectEvent(() => {
    const el = active ? lineAt(active) : null;
    const rows = el ? textLines(el) : [];
    const last = rows.at(-1);
    if (el && last) onLine(active!, { rows: rows.length, last: (last.right - last.left) / el.getBoundingClientRect().width });
  });
  useEffect(() => tellLine(), [active, fit]);

  /** Show a new CV and put the caret in one of its lines. */
  const commit = (next: Cv, path?: string, start = 0, end = start) => {
    draw(next);
    const el = path ? lineAt(path) ?? itemAt(path)?.querySelector<HTMLElement>("[data-path]") ?? itemAt(path) : null;
    if (el?.dataset.path) select(el, Math.min(start, length(el)), Math.min(end, length(el)));
    else el?.focus();
    onChange(next, null);
  };

  const now = () => drawn.current!;
  const lines = () => [...doc!.querySelectorAll<HTMLElement>("[data-path]")];
  const focused = () => { const el = doc?.activeElement as HTMLElement | null; return el?.dataset.path ? el : active ? lineAt(active) : null; };

  const move = (item: string, to: number, keep = true) => {
    const moved = moveItem(now(), item, to);
    if (!moved) return;
    const el = focused();
    const inside = el?.dataset.path?.startsWith(item) ? el.dataset.path.slice(item.length) : "";
    commit(moved.cv, keep ? moved.item + inside : undefined, (keep && el && caretIn(el)?.end) || 0);
  };
  const step = (by: 1 | -1) => { const item = itemOf(focused() ?? doc?.activeElement ?? null); if (item) move(item, placeOf(item).at + by); };
  const remove = (item: string) => {
    const { list, at } = placeOf(item);
    const next = removeItem(now(), item);
    const all = lines();
    const above = all[all.findIndex((el) => itemOf(el) === item) - 1]?.dataset.path;
    const first = at === 0 && (getAt(next, list) as unknown[]).length > 0;
    commit(next, first ? `${list}.0` : above ?? `${list}.${at - 1}`, first ? 0 : Infinity);
  };
  const bold = () => {
    const el = focused();
    const caret = el && caretIn(el);
    if (!el || !caret || !/bullets|description|context|summary/.test(el.dataset.path!)) return;
    let { start, end } = caret;
    if (start === end) {
      const text = el.textContent ?? "";
      start -= /\S*$/.exec(text.slice(0, start))![0].length;
      end += /^\S*/.exec(text.slice(end))![0].length;
    }
    if (start !== end) commit(setAt(now(), el.dataset.path!, toggleBold(getAt(now(), el.dataset.path!), start, end)), el.dataset.path, start, end);
  };

  /** Keep the line exactly as it will print, whatever the browser did to it, with the caret where it was. */
  const typed = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const text = toMarkdown(runsOf(el.innerHTML));
    const clean = doc!.createElement("div");
    clean.innerHTML = path.startsWith("skills.") ? withBars(toHtml(text)) : toHtml(text);
    if (clean.innerHTML !== el.innerHTML) {
      const fromEnd = length(el) - (caretIn(el)?.end ?? length(el));
      el.innerHTML = clean.innerHTML;
      select(el, Math.max(0, length(el) - fromEnd));
    }
    if (text === getAt(now(), path)) return;
    drawn.current = setAt(now(), path, text);
    measure();
    setHover(null);
    onChange(drawn.current, path);
  };

  const enter = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const item = itemOf(el);
    const all = lines();
    const next = all[all.indexOf(el) + 1];
    if (item === path && path.includes("bullets")) {
      const split = length(el) ? splitBullet(now(), path, caretIn(el)?.end ?? length(el)) : null;
      if (split) commit(split.cv, split.item);
    } else if (item && !within(next ?? null, item)) {
      const added = all.some((line) => itemOf(line) === item && length(line)) ? addAfter(now(), item) : null;
      if (added) commit(added.cv, added.item);
    } else if (next) select(next, length(next));
  };

  const backspace = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const item = itemOf(el);
    const all = lines();
    const above = all[all.indexOf(el) - 1];
    if (item && all.every((line) => !within(line, item) || !length(line))) return remove(item);
    if (item === path && path.includes("bullets")) {
      const joined = joinWithPrevious(now(), path);
      if (joined) commit(joined.cv, joined.item, joined.offset);
    } else if (item && itemOf(above ?? null) === item) select(above, length(above));
  };

  /** Arrow keys walk from line to line, as they would in one document. */
  const cross = (el: HTMLElement, key: string, caret: NonNullable<ReturnType<typeof caretIn>>) => {
    const all = lines();
    if (key === "ArrowLeft" || key === "ArrowRight") {
      const next = all[all.indexOf(el) + (key === "ArrowLeft" ? -1 : 1)];
      if (!next || caret.start !== caret.end || caret.end !== (key === "ArrowLeft" ? 0 : length(el))) return false;
      select(next, key === "ArrowLeft" ? length(next) : 0);
      return true;
    }
    const up = key === "ArrowUp";
    const box = el.getBoundingClientRect();
    const at = [...caret.range.getClientRects()].at(-1) ?? box;
    const rows = textLines(el);
    const edge = up ? rows[0] : rows.at(-1);
    if (edge && Math.abs(edge.middle - (at.top + at.height / 2)) > at.height / 2) return false;
    const [next] = all.map((line) => ({ line, box: line.getBoundingClientRect() })).filter((other) => (up ? other.box.bottom <= box.top + 3 : other.box.top >= box.bottom - 3))
      .sort((a, b) => (up ? b.box.bottom - a.box.bottom : a.box.top - b.box.top) || Math.abs(a.box.left - at.left) - Math.abs(b.box.left - at.left));
    if (!next) return false;
    const row = up ? textLines(next.line).at(-1) : textLines(next.line)[0];
    const spot = row && doc!.caretRangeFromPoint?.(Math.min(Math.max(at.left, row.left + 1), row.right - 1), row.middle);
    select(next.line, 0);
    if (spot && next.line.contains(spot.startContainer)) doc!.getSelection()?.collapse(spot.startContainer, spot.startOffset);
    return true;
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const el = target.dataset?.path ? target : null;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (event.isComposing) return;
    const done = () => event.preventDefault();
    if (command && key === "z") { done(); return event.shiftKey ? onRedo() : onUndo(); }
    if (command && key === "y") { done(); return onRedo(); }
    if (command && key === "s") { done(); return onSave(); }
    if (command && key === "b") { done(); return bold(); }
    if (command && (key === "i" || key === "u")) return done();
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && itemOf(target)) { done(); return step(event.key === "ArrowUp" ? -1 : 1); }
    if (!el) {
      const item = target.dataset?.item;
      if (item && (event.key === "Backspace" || event.key === "Delete")) { done(); remove(item); }
      const to = target.closest<HTMLElement>("[data-to]")?.dataset.to;
      if (to && event.key === "Enter") { done(); router.push(to); }
      return;
    }
    if (event.key === "Escape") return (document.querySelector<HTMLElement>("#this-line button") ?? { focus: () => el.blur() }).focus(); // Tab takes fifty steps from here to there
    if (event.key === "Enter") { done(); return enter(el); }
    const caret = caretIn(el);
    if (!caret || command || event.altKey) return;
    if (event.key === "Backspace" && caret.start === 0 && caret.end === 0) { done(); return backspace(el); }
    if (event.key === "Delete" && caret.start === caret.end && caret.end === length(el)) {
      const { list, at } = placeOf(el.dataset.path!);
      const joined = el.dataset.path!.includes("bullets") && at + 1 < (getAt(now(), list) as unknown[]).length ? joinWithPrevious(now(), `${list}.${at + 1}`) : null;
      done();
      if (joined) commit(joined.cv, joined.item, joined.offset);
      return;
    }
    if (event.key.startsWith("Arrow") && !event.shiftKey && cross(el, event.key, caret)) done();
  });

  const onInput = useEffectEvent((event: Event) => {
    const el = (event.target as HTMLElement).closest?.<HTMLElement>("[data-path]");
    if (el && !(event as InputEvent).isComposing) typed(el);
  });
  // Phones send these without a key press, and the browser's own undo and formatting would bypass the CV.
  const onBefore = useEffectEvent((event: InputEvent) => {
    const el = event.target as HTMLElement;
    if (event.inputType === "historyUndo") onUndo();
    else if (event.inputType === "historyRedo") onRedo();
    else if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") enter(el);
    else if (!event.inputType.startsWith("format") && event.inputType !== "insertFromDrop") return;
    event.preventDefault();
  });
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-path]") ?? focused();
    if (!el) return;
    event.preventDefault();
    const pasted = (event.clipboardData?.getData("text/plain") ?? "").split(/\r?\n/).map((text) => text.replace(/^\s*[-*•]\s+/, "").trim()).filter(Boolean);
    const isBullet = el.dataset.path!.includes("bullets");
    doc!.execCommand("insertText", false, isBullet ? pasted[0] ?? "" : pasted.join(" "));
    if (!isBullet || pasted.length < 2) return;
    let last = { cv: now(), item: el.dataset.path! };
    for (const text of pasted.slice(1)) last = addAfter(last.cv, last.item, text)!;
    commit(last.cv, last.item, Infinity);
  });
  const onPoint = useEffectEvent((event: Event) => {
    const el = event.target as HTMLElement;
    if (event.type === "click") { if (el.closest("a")) event.preventDefault(); return; }
    if (event.type === "focusin") setActive(el.dataset?.path ?? el.dataset?.item ?? null);
    const over = event.type === "mouseover" || event.type === "focusin";
    const fact = over ? el.closest<HTMLElement>("[data-fact]") : null;
    const next = fact && !el.closest("[data-path]") ? { text: fact.dataset.fact!, to: fact.dataset.to, box: boxOf(fact), stays: event.type === "focusin" } : null;
    setTip((now) => (now?.stays && !event.type.startsWith("focus") ? now : next));
    const item = event.type === "mouseover" ? el.closest<HTMLElement>("[data-item]") : null;
    if (item && !drag) setHover({ item: item.dataset.item!, box: boxOf(item) });
  });

  useEffect(() => {
    if (!doc) return;
    const events: [string, (event: never) => void][] = [["keydown", onKey], ["input", onInput], ["compositionend", onInput], ["beforeinput", onBefore], ["paste", onPaste], ["click", onPoint], ["mouseover", onPoint], ["mouseleave", onPoint], ["focusin", onPoint], ["focusout", onPoint]];
    const stop = new AbortController();
    for (const [name, handler] of events) (name === "mouseleave" ? doc.documentElement : doc).addEventListener(name, (event) => handler(event as never), { signal: stop.signal });
    return () => stop.abort();
  }, [doc]);

  const dragTo = (item: string, clientY: number) => {
    const { list, at } = placeOf(item);
    const y = (clientY - frame.current!.getBoundingClientRect().top) / scale;
    const boxes = (getAt(now(), list) as unknown[]).map((_, n) => boxOf(itemAt(`${list}.${n}`)!));
    const to = boxes.filter((box, n) => n !== at && box.top + box.height / 2 < y).length;
    const edge = boxes[to];
    setDrag({ item, to, y: to > at ? edge.top + edge.height : edge.top });
  };

  /** The next of the lines I put there in new words. */
  const toCheck = () => {
    const next = checks[(checks.indexOf(active ?? "") + 1) % checks.length];
    setActive(next);
    lineAt(next)?.scrollIntoView({ block: "center" });
  };

  const item = active ? itemOf(lineAt(active) ?? itemAt(active)) : null;
  const place = item ? placeOf(item) : null;
  const count = place ? (getAt(cv, place.list) as unknown[] | undefined)?.length ?? 0 : 0;
  const at = ({ top, left, width, height }: Box) => ({ top: top * scale, left: left * scale, width: width * scale, height: height * scale });
  const lineWord = (n: number) => (n === 1 ? "1 line" : `${n} lines`);
  const fits = !fit ? "Measuring the page" : fit.over ? (main ? `${lineWord(fit.over)} over ${pages > 1 ? "two pages" : "one page"}. For each job I pick what fits` : `Too long by ${lineWord(fit.over)}`) : fit.fill > 100 ? "Fits on two pages" : "Fits on one page";
  const mac = useMac();
  const router = useRouter();
  const tools = [
    { name: "Undo", keys: mac ? "⌘Z" : "Ctrl+Z", icon: Undo2, can: canUndo, act: onUndo }, { name: "Redo", keys: mac ? "⇧⌘Z" : "Ctrl+Shift+Z", icon: Redo2, can: canRedo, act: onRedo },
    { name: "Bold", keys: mac ? "⌘B" : "Ctrl+B", icon: Bold, can: Boolean(active && /bullets|description|context|summary/.test(active)), act: bold },
    { name: "Move up", keys: mac ? "⌥↑" : "Alt+↑", icon: ArrowUp, can: Boolean(place && place.at > 0), act: () => step(-1) }, { name: "Move down", keys: mac ? "⌥↓" : "Alt+↓", icon: ArrowDown, can: Boolean(place && place.at < count - 1), act: () => step(1) },
    { name: "Remove from the page", keys: `${mac ? "⌫" : "Backspace"} on an empty line`, icon: Trash2, can: Boolean(item), act: () => item && remove(item) },
  ];
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-6 border-b border-line bg-page px-5 py-1 md:top-2 lg:static">
        <p className="flex min-h-9 min-w-24 flex-1 finger:min-h-11 flex-wrap items-center gap-x-4 text-sm">
          <span className={cn("inline-flex items-center gap-2", fit?.over && !main ? "font-semibold text-problem" : "text-ink")}>{Boolean(fit?.over) && !main && <TriangleAlert aria-hidden className="size-4" />}<span>{fits}</span></span>
          {fit && !fit.over && fit.fill < 90 && fit.room > 0 && <span className="text-quiet">Room for about {lineWord(fit.room)} more</span>}
          {fit && !fit.over && !main && fit.fill > 100 && fit.fill < 135 && <span className="text-careful">Take out {lineWord(fit.past)} and it is one page, or add more to the second</span>}
          {checks.length > 0 && <button type="button" onClick={() => toCheck()} className="link">{checks.length === 1 ? "1 line to check" : `${checks.length} lines to check`}</button>}
          {fit && fit.long.length > 0 && <span className="text-careful">{fit.long.length === 1 ? "1 line is" : `${fit.long.length} lines are`} too long</span>}
        </p>
        <span role="status" className="sr-only">{fits}</span>
        <span className="flex items-center gap-2 lg:hidden">{save}</span>
        <div role="toolbar" aria-label="Edit the page" className="-mx-2 flex max-sm:w-full max-sm:justify-between" onMouseDown={(event) => event.preventDefault()}>
          {tools.map(({ name, keys, icon: Icon, can, act }) => (
            <button key={name} type="button" aria-label={name} title={`${name} (${keys})`} aria-disabled={!can} onClick={() => can && act()} className={cn("press grid size-9 place-items-center rounded-lg text-quiet hover:bg-fill hover:text-ink finger:size-11", !can && "opacity-35 hover:bg-transparent hover:text-quiet")}><Icon aria-hidden className="size-5" /></button>
          ))}
        </div>
      </div>
      {/* Outside of what scrolls sideways, or it goes away with the page. */}
      <div className="bg-canvas px-5 pt-2 lg:hidden"><div className="flex min-h-11 gap-x-6 text-sm">
        <button type="button" onClick={() => setZoomed(!zoomed)} className="flex min-h-11 items-center link sm:hidden">{zoomed ? "Fit the page to the screen" : "Zoom in to edit"}</button>
        {/* What I say about a line stands under the page here. */}
        {active && <a href="#this-line" className="flex min-h-11 items-center link">Say this line better</a>}
      </div></div>
      <div data-desk role="region" aria-label="Your CV" tabIndex={0} className="min-h-0 flex-1 overflow-auto bg-canvas px-3 py-4 md:px-5 md:py-6">
        <div ref={desk} className="relative">
          {/* Its room is kept until I know how wide the sheet can be, so nothing beside it or under it moves. */}
          <div className={cn("relative mx-auto overflow-hidden rounded-paper bg-white shadow-paper", !room && "invisible")} style={room ? { width: sheet.width * scale, height: (fit?.height ?? sheet.height) * scale } : { maxWidth: sheet.width * 1.5, aspectRatio: sheet.width / sheet.height }}>
            <iframe ref={frame} title="Your CV. Click a line to change it." srcDoc={source} className="absolute left-0 top-0 origin-top-left border-0" style={{ width: sheet.width, height: fit?.height ?? sheet.height, transform: `scale(${scale})` }} />
            <div className="pointer-events-none absolute inset-0">
              {fit?.shown && <div data-shown className="absolute rounded-sm bg-[#cfe6db]/70 shadow-[0_0_0_2px_#cfe6db] mix-blend-multiply" style={at({ ...fit.shown, left: fit.shown.left - 8, width: fit.shown.width + 12 })} />}
              {fit?.long.map((mark) => (
                <div key={mark.top}>
                  <div className="absolute border-b-2 border-careful bg-careful/15 mix-blend-multiply" style={at(mark)} />
                  <span className="absolute right-0 whitespace-nowrap rounded-sm bg-careful px-1 text-xs font-semibold text-page" style={{ top: mark.top * scale }}>{mark.lines} lines</span>
                </div>
              ))}
              {fit?.second && (
                <div className="absolute inset-x-0 border-t border-dashed border-quiet" style={{ top: fit.second * scale }}>
                  <span className="absolute right-0 top-0 max-sm:hidden rounded-bl-lg bg-fill px-2 py-1 text-xs text-quiet">Page 2</span>
                </div>
              )}
              {Boolean(fit?.over) && fit && (
                <div className="absolute inset-x-0 bottom-0 border-t-2 border-problem bg-problem/10" style={{ top: fit.end * scale }}>
                  <span className="absolute bottom-0 right-0 rounded-tl-lg bg-problem px-2 py-1 text-xs font-semibold text-page">Past the end of the page</span>
                </div>
              )}
              {drag && <div className="absolute inset-x-[4%] h-[3px] rounded-full bg-[#0f5f47]" style={{ top: drag.y * scale }} />}
              {hover && !/^(certifications|competencies)/.test(hover.item) && (
                <span
                  aria-hidden title="Drag to move"
                  className="pointer-events-auto absolute grid h-6 w-5 cursor-grab touch-none place-items-center rounded-sm bg-raised text-quiet shadow-ring hover:text-ink active:cursor-grabbing"
                  style={{ top: hover.box.top * scale, left: Math.max(2, hover.box.left * scale - (hover.item.includes("bullets") ? 34 : 24)) }}
                  onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); dragTo(hover.item, event.clientY); }}
                  onPointerMove={(event) => { if (drag) dragTo(drag.item, event.clientY); }}
                  onPointerUp={() => { if (drag) move(drag.item, drag.to, false); setDrag(null); }}
                  onPointerCancel={() => setDrag(null)}
                ><GripVertical className="size-4" /></span>
              )}
              {tip && <span aria-hidden className={cn("absolute z-10 max-w-field rounded-lg bg-ink px-2 py-1 text-xs font-medium text-page", tip.stays && "pointer-events-auto")} style={{ top: (tip.box.top + tip.box.height) * scale + 4, left: Math.max(4, tip.box.left * scale) }} onMouseDown={(event) => event.preventDefault()}>{tip.text}{tip.stays && tip.to && <> <Link href={tip.to} tabIndex={-1} className="inline-flex items-center underline underline-offset-2 finger:min-h-11">Open it</Link></>}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
