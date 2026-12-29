"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { GripVertical, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { say } from "@/lib/keep-focus";
import { VARIABLES, styleOf, tighter } from "@/lib/cv-page/design.mjs";
import { addAfter, addBullet, addTo, cutAcross, format, getAt, has, isBullet, joinWithPrevious, lineNear, linkable, moveItem, moveTogether, moveWords, nthOf, pastedLines, placeOf, putIn, putLines, removeItem, removeTogether, runsAt, setRuns, splitBullet, textAt, together } from "@/lib/cv-page/edits.mjs";
import { offPage, putBack, type Off } from "@/lib/cv-page/left-out.mjs";
import { SHEETS, cut, lineHtml, onPage, orderOf, paperHtml, plain, runsOf, toHtml, usualName } from "@/lib/cv-page/paper.mjs";
import { between, onOneRow, paint, shortPlace, spread } from "@/lib/cv-page/one-row.mjs";
import { dressed, runsFrom } from "@/lib/cv-page/pasted.mjs";
import type { Cv, CvFile, Format, Row, Run, Together } from "@/lib/cv-page/types";
import { useRouter } from "@/lib/use-router";
import { caretIn, length, lineOf, pickedIn, select, selectAcross, spotAt, textLines, type Part } from "./caret";
import { Toolbar, type NewPart, type Now, type Zoom } from "./toolbar";

/** What changed the CV last: "undo" puts the caret back at the change, the rest leave it alone. */
export type ChangedBy = "typing" | "undo" | "saved" | "other";
type Box = { top: number; left: number; width: number; height: number };
type Fit = { /** In percent of one page: 140 is a second page that is 40% full. */ fill: number; /** Where the second page starts. */ second: number | null; over: number; /** Lines on the second page. */ past: number; /** Lines that still fit on the first. */ room: number; /** The row with their contact details is printed in less than 7 points. */ tiny: boolean; end: number; height: number; long: (Box & { lines: number })[]; shown: Box | null };

// The paper is white in both themes, as it prints, so its two tints are fixed here and not theme tokens.
const EDITING = `
html { overflow: hidden; background: #fff; }
body { position: relative; width: var(--sheet); padding: var(--page-margin); overflow: hidden; }
.page { outline: none; }
[data-path] { white-space: pre-wrap; cursor: text; outline: none; }
.contact-row [data-path], .job-period, .edu-year, .project-badge { white-space: pre; }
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
::selection { background: #cfe6db; color: #0c2b20; }
@media (forced-colors: active) { [data-path]:focus { outline: 2px solid; } }`;

const HINTS: [RegExp, string][] = [
  [/\.bullets\./, "What you did, how, and what it changed"], [/^more\.\d+\.lines/, "What is true of you"], [/^more/, "Name of the section"], [/context/, "What the company does"], [/^projects.*name/, "Project: what it is"], [/^projects/, "What it does, and the proof it works"],
  [/^candidate\.title/, "What you do, in a few words"], [/^summary/, "Who you are at work, in two lines"], [/^awards.*title/, "Award, talk or paper"], [/org$/, "Where"], [/category/, "Kind of skill"], [/items/, "Skill | Skill | Skill"],
  [/role$|title$/, "Title"], [/company/, "Company"], [/dates$|year$/, "Dates"], [/location/, "Place"], [/name/, "Your name"],
];
const hintOf = (path: string) => (path.startsWith("sections.") ? usualName(path.slice(9)) : HINTS.find(([kind]) => kind.test(path))?.[1] ?? "");

/** What a tool did, for whoever does not see it. The keyboard stays where it is, so nothing else says so. */
function sayDone({ scale, color, href, clear, ...how }: Format, now: Now | null) {
  const [name] = Object.keys(how) as ("bold" | "italic" | "underline")[];
  say(scale ? (scale > 1 ? "Larger." : "Smaller.") : clear ? "Plain again." : color !== undefined ? (color ? "New colour." : "The colour of the line.") : href !== undefined ? (href ? "Link set." : "Link taken off.") : `${{ bold: "Bold", italic: "Italic", underline: "Underline" }[name]} ${now?.[name] ? "on" : "off"}.`);
}

const NAMES: Record<string, string> = { name: "name", title: "headline", location: "place", email: "email", phone: "phone", linkedin: "LinkedIn", github: "GitHub", portfolio: "website" };
function nameOf(path: string, cv: Cv) {
  const [list, at, key, n] = path.split(".");
  const nth = Number(at) + 1;
  if (list === "candidate") return `Your ${NAMES[at]}`;
  if (list === "sections") return `Heading, ${usualName(at)}`;
  if (list === "experience") return key === "bullets" ? `Bullet ${Number(n) + 1}, ${cv.experience[Number(at)].role}` : key === "context" ? `About ${cv.experience[Number(at)].company}` : `Job ${nth}, ${key}`;
  if (list === "projects") return `Project ${nth}, ${key === "bullets" ? `bullet ${Number(n) + 1}` : key}`;
  if (list === "awards") return `Award or talk ${nth}, ${key === "org" ? "where" : key}`;
  if (list === "skills") return `Skills row ${nth}, ${key === "items" ? "skills" : "kind"}`;
  if (list === "education" || list === "certifications") return `${list === "education" ? "School" : "Certificate"} ${nth}, ${key === "org" ? "where" : key}`;
  if (list === "more") return key === "name" ? "Heading of your own section" : `${cv.more?.[Number(at)].name || "Your own section"}, line ${Number(n) + 1}`;
  return list === "summary" ? "Summary" : `Strength ${nth}`;
}

// The template keeps a heading with what stands under it, and never splits one of the others.
const HEADINGS = ".section-title, .job-header, .job-context, .project-header";
const BLOCKS = `${HEADINGS}, .job li, .project li, .project-desc, .edu-item, .award-item, .skill-item`;
/** What the screen rounds off. A page that is longer by a fifth of a pixel prints on two. */
const HAIR = 0.1;
/** Where print starts the second page, when the first ends at `end`. */
function turnOf(page: Element, end: number) {
  const blocks = [...page.querySelectorAll(BLOCKS)];
  let at = blocks.findIndex((el) => el.getBoundingClientRect().bottom > end + HAIR);
  while (at > 0 && blocks[at - 1].matches(HEADINGS)) at -= 1;
  return at < 0 ? null : blocks[at].getBoundingClientRect().top - 3;
}

const TEXTS = "h1, .header-title, .contact-row, .section-title, .summary-text, .competencies-grid, .job-heading, .job-period, .job-context, .project-title, .project-badge, .project-desc, .project-tech, .edu-title, .edu-year, .edu-desc, .award-title, .award-meta, .skill-item, .cv-consent, li, .section:has(> .cert-item)";
let cuts: boolean | null = null;
/** WebKit, which draws the window on a Mac, cuts each row down to a whole px: more than a line over a page. Chromium, which prints, cuts the size of the type to a hundredth of one, and a row can break elsewhere for it. So here each block gets the size that prints and the height that its rows lack. */
function asPrinter(page: HTMLElement) {
  if (cuts === null) {
    const row = Object.assign(page.ownerDocument.createElement("div"), { textContent: "x" });
    row.style.cssText = "position:absolute;line-height:10.5px";
    page.append(row);
    cuts = row.getBoundingClientRect().height < 10.4;
    row.remove();
  }
  if (!cuts) return;
  const blocks = [...page.querySelectorAll<HTMLElement>(TEXTS)];
  const own = (el: Element) => el.matches("h1, .contact-row, .section"); // the first two have the size that `onOneRow` found, and the last holds other blocks
  for (const el of blocks) { el.style.paddingBlockEnd = ""; if (!own(el)) el.style.fontSize = ""; }
  const styles = blocks.map((el) => { const { fontSize, lineHeight } = getComputedStyle(el); return [Number.parseFloat(fontSize), Number.parseFloat(lineHeight)]; });
  blocks.forEach((el, n) => { if (!own(el)) el.style.fontSize = `${Math.floor(styles[n][0] * 100) / 100}px`; });
  const lacks = blocks.map((el, n) => {
    const [, row] = styles[n];
    const rows = textLines(el).length - (el.matches(".section") ? 1 : 0); // without its heading
    const lack = rows * row - el.getBoundingClientRect().height + el.offsetHeight - el.clientHeight; // the line under a heading is no row
    return lack >= 0 && lack < rows ? lack : rows * (row % 1); // words that they made larger make their row taller
  });
  blocks.forEach((el, n) => { el.style.paddingBlockEnd = `${lacks[n]}px`; });
}

const lineLimit = (el: Element) => Number(getComputedStyle(el).getPropertyValue("--max-lines")) || 0;
const boxOf = (el: Element): Box => { const { top, left, width, height } = el.getBoundingClientRect(); return { top, left, width, height }; };
const CLIP = "application/x-callback-lines"; // what they copied here, with its bold and its looks
/** Lines from the clipboard. Any page can put something there, so only what a line can hold is taken. */
function linesFrom(json: string): Run[][] {
  const sent = JSON.parse(json);
  return (Array.isArray(sent) ? sent : []).map((line) => (Array.isArray(line) ? line : []).map((run) => ({ text: String(run?.text ?? ""), bold: run?.bold === true, em: run?.em === true, href: /^https?:\/\//i.test(run?.href) ? String(run.href) : null, look: run?.look && typeof run.look === "object" ? run.look : null })));
}
const wordsOf = (text: string): Run[] => (text ? [{ text, bold: false, em: false, href: null, look: null }] : []);

/** What they chose beside the page. Each choice is a new one, also of the same line. `enter`: the caret goes there too. */
export type Pick = { need: string | null; path: string | null; enter?: boolean };

export function Paper({ cv, main, pages, by, css, larger, smaller, pick, checks, history, onLine, onChange, onUndo, onRedo, canUndo, canRedo, onSave, save, onLook, fresh }: {
  /** The CV all the others start from: longer than a page is fine there. */
  main: boolean;
  /** The most pages it may take. They are drawn as one sheet, with a line where the next one starts. */
  pages: number;
  cv: Cv; by: ChangedBy; css: string; larger: CvFile["larger"]; smaller: CvFile["smaller"]; pick: Pick; fresh: Set<string> | null; history: CvFile["history"];
  /** The lines I put there in new words, for them to look at. */
  checks: string[];
  /** The line they are in, and how it is printed. */
  onLine: (path: string, row: Row) => void;
  onChange: (cv: Cv, typedIn: string | null) => void; onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean; onSave: () => void; /** The button, where the head of the page scrolls away with it. */ save: React.ReactNode; /** To how the page looks, which stands under it on a small screen. */ onLook: () => void;
}) {
  const shown = pick.path;
  const frame = useRef<HTMLIFrameElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const drawn = useRef<Cv | null>(null);
  /** The document it is drawn in: another size of paper brings a new one. */
  const drawnIn = useRef<Document | null>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const [room, setRoom] = useState(0);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<{ item: string; box: Box } | null>(null);
  const [tip, setTip] = useState<{ text: string; to?: string; box: Box; /** They clicked it, so it stays while they go to its link. */ stays: boolean } | null>(null);
  /** How what is picked looks. Null when the caret is on no line. */
  const [look, setLook] = useState<Now | null>(null);
  /** What they picked over several lines, to move or remove as one. Undefined for one line, and null when it does not stand together. */
  const [those, setThose] = useState<Together | null>();
  /** A look they chose with the caret between two words: what they type there gets it. */
  const coming = useRef<{ path: string; at: number; formats: Format[] } | null>(null);
  /** The page that did not fit, however tight. */
  const [stuck, setStuck] = useState<Cv | null>(null);
  const [drag, setDrag] = useState<{ item: string; to: number; y: number } | null>(null);

  const sheet = SHEETS[cv.page_format ?? "a4"];
  const scale = !room ? 0 : zoom === "fit" ? Math.min(1.5, room / sheet.width) : zoom;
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
    const page = doc?.querySelector<HTMLElement>(".page");
    if (!doc || !page) return 0;
    const design = drawn.current?.design;
    // The look the PDF gets, chosen as `buildCv` in agent/cv.mjs does.
    const { style } = doc.documentElement;
    const [bigger, small] = design?.size ? [null, null] : [larger, smaller]; // a size they chose stays
    const looks = Object.entries(bigger?.style ?? {});
    const wear = (look: [string, string][]) => look.forEach(([name, value]) => style.setProperty(name, value));
    const usual = () => { ["--air", ...looks.map(([name]) => name), ...Object.keys(small ?? {})].forEach((name) => style.removeProperty(name)); wear(Object.entries(styleOf(design))); };
    usual(); // before the margin is read, which they can set
    const margin = Number.parseFloat(getComputedStyle(doc.body).paddingTop);
    const onePage = between(sheet.height, 2 * margin);
    const end = margin + pages * onePage;
    page.style.width = `${between(sheet.width, 2 * margin)}px`;
    const used = (all: { bottom: number }[]) => ((Math.max(...all.map((line) => line.bottom)) - margin) / onePage) * 100;
    const tooLong = () => page.getBoundingClientRect().bottom > end + HAIR;
    const longLines = () => [...page.querySelectorAll("*")].flatMap((el) => {
      const limit = lineLimit(el);
      if (!limit || limit === lineLimit(el.parentElement!)) return [];
      const rows = textLines(el);
      if (rows.length <= limit) return [];
      const extra = rows.slice(limit);
      return [{ lines: rows.length, top: extra[0].top, left: extra[0].left, width: Math.max(...extra.map((row) => row.right)) - extra[0].left, height: extra.at(-1)!.bottom - extra[0].top }];
    });
    const lay = () => { doc.querySelector<HTMLElement>(".header-title")?.style.removeProperty("font-size"); onOneRow(doc); asPrinter(page); }; // the row is measured beside a headline of its own size
    lay();
    if (small && tooLong()) { wear(Object.entries(small)); lay(); }
    if (bigger && used(textLines(page)) < bigger.under) {
      const before = longLines().length;
      wear(looks);
      lay();
      if (tooLong() || longLines().length > before) { usual(); lay(); }
    }
    // How much more could stand there counts before the lines move apart.
    const room = Math.floor((margin + onePage - page.getBoundingClientRect().bottom) / Number.parseFloat(getComputedStyle(doc.body).lineHeight));
    const fill = Math.round(used(textLines(page)));
    spread(onePage, doc);
    const lines = textLines(page);
    const last = page.getBoundingClientRect().bottom;
    const over = last > end + HAIR ? Math.max(1, lines.filter((line) => line.bottom > end + 0.5).length) : 0;
    const target = shown && (doc.querySelector(`[data-path="${shown}"]`) ?? doc.querySelector(`[data-item="${shown}"]`));
    setFit({
      fill, over, long: longLines(), end, second: turnOf(page, margin + onePage), height: Math.max(sheet.height, last + margin),
      past: lines.filter((line) => line.bottom > margin + onePage + 0.5).length, room, tiny: Number.parseFloat(getComputedStyle(doc.querySelector(".contact-row") ?? doc.body).fontSize) < 9.3, shown: target ? boxOf(target) : null,
    });
    return over;
  }, [doc, sheet, larger, smaller, shown, pages]);

  /** Where the caret, or what was picked, last stood in each version of the CV, so Undo and Redo bring that back too. */
  const spots = useRef(new WeakMap<Cv, Part[]>());
  const keepSpot = useCallback(() => {
    const parts = doc && drawnIn.current === doc ? pickedIn(doc) : [];
    if (parts.length) spots.current.set(drawn.current!, parts);
  }, [doc]);
  const draw = useCallback((next: Cv) => {
    if (!doc) return 0;
    keepSpot();
    const root = doc.documentElement;
    for (const name of VARIABLES) root.style.removeProperty(name);
    root.dataset.marks = JSON.stringify(next.marks ?? {});
    doc.body.innerHTML = paperHtml(next);
    drawn.current = next;
    drawnIn.current = doc;
    paint(doc);
    for (const el of doc.querySelectorAll<HTMLElement>("[data-path]")) {
      const path = el.dataset.path!;
      el.contentEditable = "true";
      el.setAttribute("role", "textbox");
      el.setAttribute("aria-label", nameOf(path, next));
      el.dataset.hint = hintOf(path);
    }
    for (const el of doc.querySelectorAll<HTMLElement>("[data-fact]")) {
      el.tabIndex = 0;
      if (el.dataset.to) el.setAttribute("role", "link");
      el.setAttribute("aria-description", el.dataset.fact!);
    }
    setHover(null);
    setTip(null);
    return measure();
  }, [doc, measure, keepSpot]);

  // Typing has already changed the page by the time the CV comes back here, so only other changes redraw it.
  useLayoutEffect(() => {
    const same = drawnIn.current === doc;
    if (!doc || (same && cv === drawn.current)) return;
    if (same && by === "saved") { drawn.current = cv; return; } // only what a fact was before is new, and they may be typing
    const before = same ? drawn.current : null;
    draw(cv);
    if (!before) void doc.fonts.ready.then(measure);
    if (!before || by !== "undo") return;
    const stands = document.activeElement; // someone who presses Undo with the keyboard goes on standing there
    if (stands && stands !== document.body && stands !== frame.current) return;
    const spot = spots.current.get(cv);
    if (spot?.every(({ path }) => lineAt(path))) return spot.length > 1 ? pickAcross(spot) : select(lineAt(spot[0].path)!, spot[0].start, spot[0].end);
    const changed = lines().find(({ dataset: { path = "" } }) => textAt(before, path) !== textAt(cv, path));
    if (!changed) return;
    const [was, now] = [before, cv].map((one) => plain(textAt(one, changed.dataset.path!)));
    let tail = 0;
    while (tail < Math.min(was.length, now.length) && was.at(-1 - tail) === now.at(-1 - tail)) tail += 1;
    select(changed, now.length - tail);
  });

  useLayoutEffect(() => { measure(); }, [measure]);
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
  const commit = (next: Cv, path?: string, start = 0, end = start, typedIn: string | null = null) => {
    const paths = () => lines().map((line) => line.dataset.path!);
    const before = paths();
    draw(next);
    const el = path ? lineAt(path) ?? itemAt(path)?.querySelector<HTMLElement>("[data-path]") ?? itemAt(path) : null;
    const near = path && !el ? lineNear(before, paths(), path) : undefined;
    if (near) select(lineAt(near)!, length(lineAt(near)!));
    else if (el?.dataset.path) select(el, Math.min(start, length(el)), Math.min(end, length(el)));
    else el?.focus();
    onChange(next, typedIn);
  };

  const now = () => drawn.current!;
  const lines = () => [...doc!.querySelectorAll<HTMLElement>("[data-path]")];
  const focused = () => { const el = doc?.activeElement as HTMLElement | null; return el?.dataset.path ? el : active ? lineAt(active) : null; };

  const move = (item: string, to: number, keep = true) => {
    const moved = moveItem(now(), item, to);
    if (!moved) return;
    say("Moved.");
    const el = focused();
    const inside = el?.dataset.path?.startsWith(item) ? el.dataset.path.slice(item.length) : "";
    commit(moved.cv, keep ? moved.item + inside : undefined, (keep && el && caretIn(el)?.end) || 0);
  };
  /** Several lines move as one, and stay picked. */
  const moveThose = (block: Together, by: number) => {
    const parts = pickedIn(doc!);
    const moved = moveTogether(now(), block, by);
    if (!moved) return;
    say("Moved.");
    commit(moved);
    pickAcross(parts.map((part) => ({ ...part, path: part.path.replace(/\d+/g, (n, at) => (at === block.list.length + 1 ? String(Number(n) + by) : n)) })));
  };
  const step = (by: 1 | -1) => { if (those !== undefined) return void (those && moveThose(those, by)); const item = itemOf(focused() ?? doc?.activeElement ?? null); if (item) move(item, placeOf(item).at + by); };
  const remove = (item: string) => {
    const { list, at } = placeOf(item);
    const next = removeItem(now(), item);
    const all = lines();
    const above = all[all.findIndex((el) => itemOf(el) === item) - 1]?.dataset.path;
    const first = at === 0 && list !== "order" && (getAt(next, list) as unknown[]).length > 0;
    say("Removed.");
    commit(next, first ? `${list}.0` : above ?? `${list}.${at - 1}`, first ? 0 : Infinity);
  };

  const removeThose = (block: Together) => {
    const all = lines();
    const above = all[all.findIndex((el) => el.dataset.path!.startsWith(`${block.list}.${block.from}`)) - 1]?.dataset.path;
    say("Removed.");
    commit(removeTogether(now(), block), above, Infinity);
  };

  /** While they pick more than one line, the whole page can be edited, or a browser lets nothing leave the line it began in. Every change is made in the CV then, and the page is drawn again, each line on its own. */
  const wide = () => doc!.querySelector<HTMLElement>(".page[contenteditable]");
  const widen = () => {
    const page = doc!.querySelector<HTMLElement>(".page")!;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = doc!.getSelection()!;
    page.contentEditable = "true";
    page.focus({ preventScroll: true });
    if (!anchorNode || !focusNode) return;
    const back = Boolean(focusNode.compareDocumentPosition(anchorNode) & 4); // they pick from the end to the start
    const [anchor, focus] = [lineOf(anchorNode), lineOf(focusNode)];
    measure(); // a place that was cut short is written in full now, and positions are counted in that
    const spot = (node: Node, offset: number, line: HTMLElement | null, last: boolean): [Node, number] => (node.isConnected || !line ? [node, offset] : [line, last ? line.childNodes.length : 0]);
    doc!.getSelection()!.setBaseAndExtent(...spot(anchorNode, anchorOffset, anchor, back), ...spot(focusNode, focusOffset, focus, !back));
  };
  /** Back to one line, when that is all they have picked. */
  const settle = () => {
    const page = wide();
    const { anchorNode, anchorOffset, focusNode, focusOffset } = doc!.getSelection()!;
    const el = lineOf(anchorNode);
    if (!page || !el || !anchorNode || !focusNode || lineOf(focusNode) !== el) return;
    page.removeAttribute("contenteditable");
    el.focus({ preventScroll: true });
    doc!.getSelection()!.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  };
  const pickAcross = (parts: Part[]) => { const [first, last] = [parts[0], parts.at(-1)!]; widen(); selectAcross(lineAt(first.path)!, first.start, lineAt(last.path)!, last.end); };

  const heavy = (path: string) => Number(getComputedStyle(lineAt(path)!).fontWeight) >= 600;
  /** What a tool changes: what is picked, or the word the caret is in. */
  const target = () => {
    const parts = pickedIn(doc!).map((part) => ({ ...part, heavy: heavy(part.path) }));
    const [one] = parts;
    if (parts.length !== 1 || one.start !== one.end) return parts.filter(({ start, end }) => start < end);
    const text = lineAt(one.path)!.textContent!;
    const [before, after] = [/\S*$/.exec(text.slice(0, one.start))![0].length, /^\S*/.exec(text.slice(one.end))![0].length];
    return [before && after ? { ...one, start: one.start - before, end: one.end + after } : one];
  };
  /** The whole link that the caret is in, or only what they picked. */
  const linkAt = ({ path, start, end }: Part) => {
    let at = 0;
    const runs = runsAt(now(), path).map((run) => { const from = at; at += run.text.length; return { ...run, from, to: at }; });
    const here = runs.findIndex((run) => run.href && run.from <= start && end <= run.to);
    if (here < 0) return { href: null, start, end };
    let [first, last] = [here, here];
    while (runs[first - 1]?.href === runs[here].href) first -= 1;
    while (runs[last + 1]?.href === runs[here].href) last += 1;
    return { href: runs[here].href, start: runs[first].from, end: runs[last].to };
  };
  const tellLook = () => {
    const parts = target();
    const [one] = parts;
    if (coming.current && (parts.length !== 1 || one.path !== coming.current.path || one.start !== coming.current.at)) coming.current = null;
    let told: Now | null = null;
    if (one) {
      const alone = parts.length === 1 && one.start === one.end;
      const seen = alone ? [{ ...one, start: Math.max(0, one.start - 1) }] : parts;
      const is = (what: Format) => seen.every((part) => has(now(), part, what)) !== Boolean(alone && coming.current?.formats.some((format) => Object.keys(what)[0] in format));
      const link = linkAt(one);
      const [run] = cut(runsAt(now(), seen[0].path), seen[0].start)[1];
      told = { bold: is({ bold: true }), italic: is({ italic: true }), underline: is({ underline: true }), color: run?.look?.c ?? null, href: link.href, linkable: linkable(one.path) && link.start < link.end };
    }
    setLook((was) => (JSON.stringify(was) === JSON.stringify(told) ? was : told));
    return told;
  };
  const change = (how: Format) => {
    const parts = target();
    const [one] = parts;
    if (!one) return;
    if ("href" in how && parts.length === 1) Object.assign(one, { ...linkAt(one), href: undefined });
    if (one.start === one.end) {
      const name = Object.keys(how)[0];
      const others = (coming.current?.formats ?? []).filter((format) => !(name in format));
      coming.current = { path: one.path, at: one.start, formats: coming.current && others.length < coming.current.formats.length && how.color === undefined && !how.scale ? others : [...others, how] };
      return;
    }
    const picked = pickedIn(doc!);
    const changed = format(now(), parts, how);
    if (picked.length === 1) return commit(changed, one.path, picked[0].start, picked[0].end);
    commit(changed);
    pickAcross(picked);
  };
  const act = (how: Format) => {
    if (!target().length) return;
    change(how);
    sayDone(how, tellLook());
  };
  const add = (part: NewPart) => {
    const added = part === "bullet" ? addBullet(now(), active ?? "") : addTo(now(), part);
    if (added) commit(added.cv, added.item);
  };
  const off = useMemo(() => offPage(cv, history), [cv, history]);
  const bringBack = (one: Off) => { const put = putBack(now(), history, one); commit(put.cv, put.item); };
  /** Closer together, and no closer than it has to be. */
  const makeFit = () => {
    const before = now();
    for (let by = 1; by <= 10; by += 1) {
      const closer = { ...before, design: tighter(before.design, by / 10) };
      if (!draw(closer)) return onChange(closer, null);
    }
    draw(before);
    setStuck(before);
  };

  /** Keep the line exactly as it will print, whatever the browser did to it, with the caret where it was. */
  const typed = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const caret = caretIn(el)?.end ?? length(el);
    const changed = setRuns(now(), path, runsOf(el.innerHTML));
    const [text, before] = [textAt(changed, path), textAt(now(), path)];
    const chosen = coming.current;
    coming.current = null;
    if (chosen?.path === path && caret > chosen.at) {
      const typed = [{ path, start: chosen.at, end: caret, heavy: heavy(path) }];
      return commit(chosen.formats.reduce((cv, how) => format(cv, typed, how), changed), path, caret, caret, path);
    }
    const clean = doc!.createElement("div");
    doc!.documentElement.dataset.marks = JSON.stringify(changed.marks ?? {});
    clean.innerHTML = lineHtml(path, text, getAt(changed, placeOf(path).list)?.url);
    paint(doc!, clean, changed.marks ? nthOf(changed, path) : 0);
    if (el.dataset.short !== undefined) Object.assign(el.dataset, { long: text, short: shortPlace(text) });
    if (clean.innerHTML !== el.innerHTML) {
      const fromEnd = length(el) - caret;
      el.innerHTML = clean.innerHTML;
      select(el, Math.max(0, length(el) - fromEnd));
    }
    if (text === before) return;
    drawn.current = changed;
    measure();
    setHover(null);
    onChange(changed, path);
  };

  const enter = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const item = itemOf(el);
    const all = lines();
    const next = all[all.indexOf(el) + 1];
    if (isBullet(path)) {
      const split = length(el) ? splitBullet(now(), path, caretIn(el)?.end ?? length(el)) : null;
      if (split) commit(split.cv, split.item);
      return;
    }
    const added = item && !within(next ?? null, item) && all.some((line) => itemOf(line) === item && length(line)) ? addAfter(now(), item) : null;
    if (added) commit(added.cv, added.item);
    else if (next) select(next, length(next));
  };

  const backspace = (el: HTMLElement) => {
    const path = el.dataset.path!;
    const item = itemOf(el);
    const all = lines();
    const above = all[all.indexOf(el) - 1];
    if (item && !item.startsWith("order.") && all.every((line) => !within(line, item) || !length(line))) return remove(item);
    if (isBullet(path)) {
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
    const spot = row && spotAt(doc!, Math.min(Math.max(at.left, row.left + 1), row.right - 1), row.middle);
    select(next.line, 0);
    if (spot && next.line.contains(spot[0])) doc!.getSelection()?.collapse(...spot);
    return true;
  };

  /** Whether Shift and this arrow go past the end of the line. */
  const leaves = (el: HTMLElement, key: string, far: boolean) => {
    const { focusNode, focusOffset } = doc!.getSelection()!;
    const at = doc!.createRange();
    at.setStart(focusNode!, focusOffset);
    if (key === "ArrowLeft" || key === "ArrowRight") { at.selectNodeContents(el); if (key === "ArrowLeft") at.setEnd(focusNode!, focusOffset); else at.setStart(focusNode!, focusOffset); return !at.toString(); }
    const rows = textLines(el);
    const row = key === "ArrowUp" ? rows[0] : rows.at(-1);
    const { top, height } = at.getClientRects()[0] ?? el.getBoundingClientRect();
    return far || !row || Math.abs(row.middle - (top + height / 2)) < height / 2;
  };
  /** The CV without what they picked, over as many lines as it is, and where the caret goes. */
  const withoutPicked = () => {
    const parts = pickedIn(doc!);
    const [one] = parts;
    return parts.length > 1 ? cutAcross(now(), parts) : one ? { cv: putIn(now(), one.path, one.start, one.end, []), path: one.path, offset: one.start } : null;
  };
  const cutPicked = (put: Run[] = []) => {
    const left = withoutPicked();
    if (!left) return;
    const at = left.offset + put.reduce((sum, { text }) => sum + text.length, 0);
    commit(put.length ? putIn(left.cv, left.path, left.offset, left.offset, put) : left.cv, left.path, at);
  };

  /** A press on the page, which is a document of its own, does not close what is open over it. */
  const closeSheet = () => { const open = document.querySelector<HTMLElement>(":popover-open"); open?.hidePopover(); return open; };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const el = target.dataset?.path ? target : null;
    const command = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (event.isComposing) return;
    const done = () => event.preventDefault();
    const sheet = closeSheet();
    if (command && key === "z") { done(); return event.shiftKey ? onRedo() : onUndo(); }
    if (command && key === "y") { done(); return onRedo(); }
    if (command && key === "s") { done(); return onSave(); }
    const look: Format | null = !command ? null : key === "b" ? { bold: true } : key === "i" ? { italic: true } : key === "u" ? { underline: true } : key === "\\" ? { clear: true } : event.shiftKey && event.code === "Period" ? { scale: 1.08 } : event.shiftKey && event.code === "Comma" ? { scale: 1 / 1.08 } : null;
    if (look) { done(); return act(look); }
    if (command && key === "k") { done(); return document.querySelector<HTMLElement>("[popovertarget=cv-link]")?.click(); } // it has no sheet where no link can stand
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && (wide() || itemOf(target))) { done(); return step(event.key === "ArrowUp" ? -1 : 1); }
    if (wide()) {
      const parts = pickedIn(doc!);
      const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
      if (event.key === "Process" || event.keyCode === 229) return cutPicked(); // a keyboard that writes words from several keys starts on an empty place
      if (event.key === "Escape" || (event.key.startsWith("Arrow") && !event.shiftKey && !command)) { done(); const { path, start, end } = parts.at(back ? 0 : -1)!; wide()!.removeAttribute("contenteditable"); select(lineAt(path)!, back ? start : end); }
      return;
    }
    if (!el) {
      const item = target.dataset?.item;
      if (item && (event.key === "Backspace" || event.key === "Delete")) { done(); remove(item); }
      const to = target.closest<HTMLElement>("[data-to]")?.dataset.to;
      if (to && event.key === "Enter") { done(); router.push(to); }
      return;
    }
    if (sheet && event.key === "Escape") return done();
    if (event.key === "Escape") return (document.querySelector<HTMLElement>("#this-line button") ?? document.querySelector<HTMLElement>("#this-line h2"))?.focus(); // Tab takes fifty steps from here to there
    if (event.key === "Enter") { done(); return enter(el); }
    const caret = caretIn(el);
    if (!caret) return;
    if (command && key === "a" && caret.start === 0 && caret.end > 0 && caret.end === length(el)) { done(); widen(); const all = lines(); return selectAcross(all[0], 0, all.at(-1)!, length(all.at(-1)!)); } // the line first, then all of the page. In an empty line the first press does nothing, or the next letter would wipe the page
    const end = !command || event.shiftKey ? 0 : /^(?:ArrowUp|Home)$/.test(event.key) ? 1 : /^(?:ArrowDown|End)$/.test(event.key) ? -1 : 0;
    if (end) { done(); const last = lines().at(end === 1 ? 0 : -1)!; return select(last, end === 1 ? 0 : length(last)); } // the first and the last place on the page
    if (event.shiftKey && event.key.startsWith("Arrow") && leaves(el, event.key, command)) return widen(); // and the browser goes on from there
    if (event.key === "Backspace" && caret.start === 0 && caret.end === 0) { done(); return backspace(el); }
    if (event.key === "Delete" && caret.start === caret.end && caret.end === length(el)) {
      const { list, at } = placeOf(el.dataset.path!);
      const joined = isBullet(el.dataset.path!) && at + 1 < (getAt(now(), list) as unknown[]).length ? joinWithPrevious(now(), `${list}.${at + 1}`) : null;
      done();
      if (joined) commit(joined.cv, joined.item, joined.offset);
      return;
    }
    if (event.key.startsWith("Arrow") && !event.shiftKey && !command && cross(el, event.key, caret)) done();
  });

  const onInput = useEffectEvent((event: Event) => {
    const el = (event.target as HTMLElement).closest?.<HTMLElement>("[data-path]");
    if (el && !(event as InputEvent).isComposing) typed(el);
  });
  // Phones send these without a key press, and the browser's own undo and formatting would bypass the CV.
  const onBefore = useEffectEvent((event: InputEvent) => {
    keepSpot();
    const el = lineOf(doc!.getSelection()?.anchorNode);
    const look: Record<string, Format> = { formatBold: { bold: true }, formatItalic: { italic: true }, formatUnderline: { underline: true } };
    const breaks = event.inputType === "insertParagraph" || event.inputType === "insertLineBreak";
    if (event.inputType === "historyUndo") onUndo();
    else if (event.inputType === "historyRedo") onRedo();
    else if (look[event.inputType]) act(look[event.inputType]);
    else if (event.inputType === "deleteByDrag") { /* `onDrag` has moved the words */ }
    else if (wide()) {
      if (breaks || event.inputType.startsWith("delete")) cutPicked();
      else if (event.inputType.startsWith("insert") && event.inputType !== "insertFromDrop") cutPicked(wordsOf(event.data ?? ""));
      const here = breaks && focused();
      if (here) enter(here);
    } else if (breaks) { if (el) enter(el); }
    else if (!event.inputType.startsWith("format") && event.inputType !== "insertFromDrop") return;
    event.preventDefault();
  });
  const onCopy = useEffectEvent((event: ClipboardEvent) => {
    const parts = pickedIn(doc!).filter(({ start, end }) => start < end);
    if (!parts.length || !event.clipboardData) return;
    event.preventDefault();
    const runs = parts.map(({ path, start, end }) => cut(cut(runsAt(now(), path), start)[1], end - start)[0]);
    const [plainText, html] = [runs.map((line) => line.map(({ text }) => text).join("")), runs.map((line) => line.map(({ text, bold, em, href }) => { const words = [bold && "b", em && "i"].filter(Boolean).reduce((inner, tag) => `<${tag}>${inner}</${tag}>`, toHtml(text)); return href ? `<a href="${toHtml(href)}">${words}</a>` : words; }).join(""))];
    const all = parts.length > 1;
    const whole = all && parts.at(-1)!.end === length(lineAt(parts.at(-1)!.path)!) ? "\n" : ""; // as Word and a web page end a list
    event.clipboardData.setData("text/plain", plainText.map((text, n) => (all && isBullet(parts[n].path) ? `- ${text}` : text)).join("\n") + whole);
    event.clipboardData.setData("text/html", html.map((line, n) => (!all ? line : isBullet(parts[n].path) ? `<li>${line}</li>` : `<p>${line}</p>`)).join(""));
    event.clipboardData.setData(CLIP, JSON.stringify(runs));
    if (event.type === "cut") cutPicked();
  });
  const paste = (data: DataTransfer) => {
    const own = data.getData(CLIP);
    const pasted = own ? linesFrom(own) : dressed(pastedLines(data.getData("text/plain")), runsFrom(data.getData("text/html")));
    const picked = pickedIn(doc!).some(({ start, end }) => start < end);
    const left = withoutPicked();
    if (!pasted.length || !left) return;
    const { cv: rest, path, offset } = left;
    // A cell of a table ends with a new line too: over a word they picked it is only another word.
    const whole = /\n\s*$/.test(data.getData("text/plain")) && (pasted.length > 1 || (!offset && !picked));
    if (!isBullet(path) || (pasted.length < 2 && !whole)) return cutPicked(pasted.flatMap((line, n) => (n ? [...wordsOf(" "), ...line] : line)));
    const put = putLines(rest, path, offset, pasted, whole);
    commit(put.cv, put.item, put.offset);
  };
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!pickedIn(doc!).length || !event.clipboardData) return;
    event.preventDefault();
    paste(event.clipboardData);
  });
  /** Words they drag move as one change: left to itself the browser takes them out of one line and the CV refuses them in the other. What comes from elsewhere goes in as if pasted, and a file never takes the place of the page. */
  const dragged = useRef<Part | Together | null>(null);
  const onDrag = useEffectEvent((event: DragEvent) => {
    if (event.type === "dragend") return void (dragged.current = null);
    if (event.type === "dragstart") {
      picking.current = false;
      const parts = pickedIn(doc!).filter(({ start, end }) => start < end);
      dragged.current = parts.length === 1 ? parts[0] : together(parts.map(({ path }) => path));
      if (!dragged.current) event.preventDefault();
      return;
    }
    const spot = spotAt(doc!, event.clientX, event.clientY);
    const el = lineOf(spot?.[0]);
    const block = dragged.current && "list" in dragged.current ? dragged.current : null;
    const there = block && el?.dataset.path!.startsWith(`${block.list}.`) ? Number.parseInt(el.dataset.path!.slice(block.list.length + 1), 10) : null;
    if (event.type === "dragover" && el && (!block || there !== null)) return; // the browser shows where they would land
    event.preventDefault();
    if (event.type === "dragover") { if (event.dataTransfer) event.dataTransfer.dropEffect = "none"; return; }
    const from = dragged.current;
    dragged.current = null;
    if (block) return void (there !== null && moveThose(block, there < block.from ? there - block.from : Math.max(0, there - block.to)));
    if (!el || !spot || !event.dataTransfer) return;
    el.focus();
    doc!.getSelection()!.collapse(...spot);
    if (!from || "list" in from) return paste(event.dataTransfer);
    const [path, at] = [el.dataset.path!, caretIn(el)!.end];
    const moved = moveWords(now(), from, path, at);
    if (moved) commit(moved.cv, path, moved.start, moved.end);
    else select(el, from.start, from.end);
  });
  /** Picking with the mouse goes on past the end of a line. */
  const picking = useRef(false);
  /** They pressed on what is picked, so they drag it, until the browser picks anew from there. */
  const held = useRef<string | null>(null);
  const onMouse = useEffectEvent((event: MouseEvent) => {
    const { anchorNode, anchorOffset } = doc!.getSelection()!;
    if (event.type === "mouseup") {
      picking.current = false;
      settle();
      if (later.current) layAgain();
      return;
    }
    if (event.type === "mousedown") {
      closeSheet();
      picking.current = event.button === 0;
      const under = spotAt(doc!, event.clientX, event.clientY);
      held.current = under && !doc!.getSelection()!.isCollapsed && doc!.getSelection()!.getRangeAt(0).isPointInRange(...under) ? JSON.stringify(pickedIn(doc!)) : null;
      if (!event.shiftKey) return void wide()?.removeAttribute("contenteditable");
    } else if (!picking.current || !(event.buttons & 1) || held.current === JSON.stringify(pickedIn(doc!))) return;
    const [from, to] = [lineOf(anchorNode), spotAt(doc!, event.clientX, event.clientY)];
    if (!anchorNode || !from || !to || !lineOf(to[0]) || (lineOf(to[0]) === from && !wide())) return;
    event.preventDefault();
    if (!wide()) widen();
    doc!.getSelection()!.setBaseAndExtent(anchorNode, anchorOffset, ...to);
  });
  const onSelect = useEffectEvent(() => {
    if (!drawn.current) return;
    if (!picking.current) settle();
    tellLook();
    const block = wide() ? together(pickedIn(doc!).map(({ path }) => path)) : undefined;
    setThose((was) => (JSON.stringify(was) === JSON.stringify(block) ? was : block));
  });
  /** The place stands there in full while they are in it. It waits until the mouse is up, or the row moves under the pointer. */
  const later = useRef(false);
  const layAgain = () => {
    later.current = false;
    const el = doc!.activeElement as HTMLElement | null;
    const caret = el?.dataset.short === undefined ? null : caretIn(el);
    const fromEnd = caret && [length(el!) - caret.start, length(el!) - caret.end];
    measure();
    if (fromEnd) select(el!, ...fromEnd.map((left) => Math.max(0, length(el!) - left)) as [number, number]);
  };
  const onPoint = useEffectEvent((event: Event) => {
    const el = event.target as HTMLElement;
    if (event.type === "click") { if (el.closest("a")) event.preventDefault(); return; }
    if (event.type === "focusin" && el !== wide()) setActive(el.dataset?.path ?? el.dataset?.item ?? null);
    if (event.type.startsWith("focus") && el.dataset?.short !== undefined) { if (picking.current) later.current = true; else layAgain(); }
    const over = event.type === "mouseover" || event.type === "focusin";
    const fact = over ? el.closest<HTMLElement>("[data-fact]") : null;
    const next = fact && !el.closest("[data-path]") ? { text: fact.dataset.fact!, to: fact.dataset.to, box: boxOf(fact), stays: event.type === "focusin" } : null;
    setTip((now) => (now?.stays && !event.type.startsWith("focus") ? now : next));
    const item = event.type === "mouseover" ? el.closest<HTMLElement>("[data-item]") : null;
    if (item && !drag) setHover({ item: item.dataset.item!, box: boxOf(item) });
  });

  useEffect(() => {
    if (!doc) return;
    const events: [string, (event: never) => void][] = [["keydown", onKey], ["input", onInput], ["compositionend", onInput], ["beforeinput", onBefore], ["copy", onCopy], ["cut", onCopy], ["paste", onPaste], ["dragstart", onDrag], ["dragover", onDrag], ["drop", onDrag], ["dragend", onDrag], ["mousedown", onMouse], ["mousemove", onMouse], ["mouseup", onMouse], ["selectionchange", onSelect], ["click", onPoint], ["mouseover", onPoint], ["mouseleave", onPoint], ["focusin", onPoint], ["focusout", onPoint]];
    const stop = new AbortController();
    for (const [name, handler] of events) (name === "mouseleave" ? doc.documentElement : doc).addEventListener(name, (event) => handler(event as never), { signal: stop.signal });
    return () => stop.abort();
  }, [doc]);

  const dragTo = (item: string, clientY: number) => {
    const { list, at } = placeOf(item);
    const y = (clientY - frame.current!.getBoundingClientRect().top) / scale;
    const boxes = [...doc!.querySelectorAll<HTMLElement>("[data-item]")].filter((el) => placeOf(el.dataset.item!).list === list).map(boxOf);
    const to = boxes.filter((box, n) => n !== at && box.top + box.height / 2 < y).length;
    const edge = boxes[to];
    setDrag({ item, to, y: to > at ? edge.top + edge.height : edge.top });
  };

  /** The next of the lines I put there in new words. */
  const toCheck = () => {
    const lines = [...doc!.querySelectorAll<HTMLElement>("[data-check]")].map((el) => el.dataset.path!); // down the page, and a line that holds two only once
    const next = lines[(lines.indexOf(active ?? "") + 1) % lines.length];
    setActive(next);
    lineAt(next)?.scrollIntoView({ block: "center" });
  };

  const item = active ? itemOf(lineAt(active) ?? itemAt(active)) : null;
  const place = item ? placeOf(item) : null;
  const count = !place ? 0 : place.list === "order" ? orderOf(cv).filter((key) => onPage(cv, key)).length : (getAt(cv, place.list) as unknown[] | undefined)?.length ?? 0;
  const many = those && { up: those.from > 0, down: those.to < ((getAt(cv, those.list) as unknown[] | undefined)?.length ?? 0) - 1 };
  const at = ({ top, left, width, height }: Box) => ({ top: top * scale, left: left * scale, width: width * scale, height: height * scale });
  const lineWord = (n: number) => (n === 1 ? "1 line" : `${n} lines`);
  const fits = !fit ? "Measuring the page" : fit.over ? (main ? `${lineWord(fit.over)} over ${pages > 1 ? "two pages" : "one page"}. For each job I pick what fits` : `Too long by ${lineWord(fit.over)}`) : fit.fill > 100 ? "Fits on two pages" : "Fits on one page";
  const router = useRouter();
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <div className="sticky top-0 z-20 border-b border-line bg-page px-5 py-1 md:top-2 lg:static">
        <Toolbar now={look} canUndo={canUndo} canRedo={canRedo} canBullet={/^(?:experience|projects|more)\./.test(active ?? "")} hasSummary={onPage(cv, "summary")} canUp={those === undefined ? Boolean(place && place.at > 0) : Boolean(many?.up)} canDown={those === undefined ? Boolean(place && place.at < count - 1) : Boolean(many?.down)} canRemove={those !== undefined ? Boolean(those) : Boolean(item) && !(place?.list === "order" && orderOf(cv)[place.at] === "experience")} zoom={zoom} onUndo={onUndo} onRedo={onRedo} onFormat={act} onStep={step} onRemove={() => { if (those) removeThose(those); else if (item) remove(item); }} onAdd={add} off={off} onBack={bringBack} onZoom={setZoom} />
        <div className="flex items-center justify-between gap-x-6">
        <p className="flex min-h-8 min-w-24 flex-1 finger:min-h-11 flex-wrap items-center gap-x-4 text-sm">
          <span className={cn("inline-flex items-center gap-2", fit?.over && !main ? "font-semibold text-problem" : "text-ink")}>{Boolean(fit?.over) && !main && <TriangleAlert aria-hidden className="size-4" />}<span>{fits}</span></span>
          {Boolean(fit?.over) && (stuck === cv ? <span className="text-quiet">Closer together it does not fit either. Take a line out</span> : <Button size="sm" variant="secondary" onClick={makeFit}>Make it fit</Button>)}
          {fit?.tiny && <span className="text-careful">Your contact details are very small. Shorten one, or take one out</span>}
          {fit && !fit.over && fit.fill < 90 && fit.room > 0 && <span className="text-quiet">Room for about {lineWord(fit.room)} more</span>}
          {fit && !fit.over && !main && fit.fill > 100 && fit.fill < 135 && <span className="text-careful">Take out {lineWord(fit.past)} and it is one page, or add more to the second</span>}
          {checks.length > 0 && <button type="button" onClick={() => toCheck()} className="link">{checks.length === 1 ? "1 claim to check" : `${checks.length} claims to check`}</button>}
          {fit && fit.long.length > 0 && <span className="text-careful">{fit.long.length === 1 ? "1 line is" : `${fit.long.length} lines are`} too long</span>}
        </p>
        <span role="status" className="sr-only">{fits}</span>
        <span className="flex items-center gap-2 lg:hidden">{save}</span>
        </div>
      </div>
      {/* Outside of what scrolls sideways, or it goes away with the page. */}
      <div className="bg-canvas px-5 pt-2 lg:hidden"><div className="flex min-h-11 gap-x-6 text-sm">
        <button type="button" onClick={() => setZoom(zoom === "fit" ? 1 : "fit")} className="flex min-h-11 items-center link sm:hidden">{zoom !== "fit" ? "Zoom out" : "Zoom in"}</button>
        {/* What I say about a line stands under the page here. */}
        {active && <a href="#this-line" className="flex min-h-11 items-center link">Say this line better</a>}
        <button type="button" onClick={onLook} className="flex min-h-11 items-center link">How it looks</button>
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
                  style={{ top: hover.box.top * scale, left: Math.max(2, hover.box.left * scale - (isBullet(hover.item) ? 34 : 24)) }}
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
