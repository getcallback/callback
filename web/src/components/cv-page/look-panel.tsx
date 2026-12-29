"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp, Eye, EyeOff, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/tabs";
import { AMOUNTS } from "@/lib/cv-page/design.mjs";
import { hide, moveItem, removeItem } from "@/lib/cv-page/edits.mjs";
import { onPage, orderOf, usualName } from "@/lib/cv-page/paper.mjs";
import type { Cv, Design } from "@/lib/cv-page/types";
import { Colours } from "./colours";

type Amount = keyof typeof AMOUNTS;
const FITS = "As the page needs";
/** What each slider sets, and how its value reads. `size` is the size of the text, in points. */
const SLIDERS: [Amount, string, (value: number, size: number) => string][] = [
  ["size", "Text", (value) => `${value.toFixed(1)} pt`],
  ["name", "Your name", (value, size) => `${Math.round(value * size)} pt`],
  ["headings", "Headings", (value, size) => `${(value * size).toFixed(1)} pt`],
  ["lines", "Between lines", (value) => value.toFixed(2)],
  ["air", "Between parts", (value) => value.toFixed(1)],
  ["margin", "Margin", (value) => `${value.toFixed(1)} mm`],
];
type Choice = "top" | "rule" | "caps" | "bullet" | "edge" | "dates" | "links";
const CHOICES: [Choice, string, [string, string][]][] = [
  ["top", "Name and contact", [["left", "Left"], ["center", "Middle"]]],
  ["caps", "Headings", [["no", "Aa"], ["yes", "AA"]]],
  ["rule", "Heading line", [["beside", "Beside"], ["under", "Under"], ["none", "None"]]],
  ["bullet", "Bullets", [["dot", "•"], ["dash", "–"], ["square", "▪"], ["none", "None"]]],
  ["dates", "Dates", [["right", "Right"], ["after", "Beside the title"]]],
  ["edge", "Right edge", [["ragged", "Loose"], ["straight", "Straight"]]],
  ["links", "Links", [["line", "Underlined"], ["plain", "Plain"]]],
];

const small = "press grid size-8 shrink-0 place-items-center rounded-lg text-quiet hover:bg-fill hover:text-ink aria-disabled:opacity-35 finger:size-11";

/** How the whole page looks, next to what it says. What they pick on the page has its tools over the page. */
export function LookPanel({ cv, main, onChange, onAdd, children }: { /** What else is chosen for every CV. */ children?: React.ReactNode; cv: Cv; /** The CV all the others start from. */ main: boolean; onChange: (cv: Cv, path?: string | null) => void; onAdd: () => void }) {
  const design: Design = cv.design ?? {};
  const set = (key: keyof Design, value: Design[keyof Design]) => onChange({ ...cv, design: { ...design, [key]: value } }, `design.${key}`); // one pull of a slider is one step to undo
  const order = orderOf(cv);
  const filled = (key: string) => onPage({ ...cv, hidden: [] }, key);
  const sections = [...["summary", "competencies"], ...order].filter(filled);
  const nameOf = (key: string) => cv.more?.find(({ id }) => id === key)?.name ?? cv.sections?.[key] ?? usualName(key);
  const changed = Object.values(design).some((value) => value !== undefined) || Object.keys(cv.marks ?? {}).length > 0;
  return (
    <div className="px-5 pb-10">
      {children}
      <p className="text-sm text-quiet">{main ? "Every new CV for a job starts with this look." : <>Only this CV. New ones start with the look of <Link href="/you/cv" className="link">your main CV</Link>.</>}</p>

      <h2 className="mt-6 text-base font-semibold">Size and space</h2>
      {SLIDERS.map(([key, name, say]) => {
        const { least, most, step, usual } = AMOUNTS[key];
        const value = design[key];
        const said = value === undefined && (key === "size" || key === "air") ? FITS : say(value ?? usual, design.size ?? AMOUNTS.size.usual);
        return (
          <div key={key} className="mt-3 text-sm">
            <div className="flex min-h-8 items-center justify-between gap-3">
              <label htmlFor={`look-${key}`} className="font-medium">{name}</label>
              <span className="flex items-center gap-2 text-quiet">{said}{value !== undefined && <button type="button" onClick={() => set(key, undefined)} className="link min-h-8 finger:min-h-11">Usual<span className="sr-only"> size: {name}</span></button>}</span>
            </div>
            <input id={`look-${key}`} type="range" min={least} max={most} step={step} value={value ?? usual} aria-valuetext={said} onChange={(event) => set(key, Number(event.target.value))} className="block h-6 w-full cursor-pointer accent-accent finger:h-11" />
          </div>
        );
      })}

      <h2 className="mt-8 text-base font-semibold">Style</h2>
      {CHOICES.map(([key, name, options]) => (
        <div key={key} className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium">{name}</span>
          <Tabs label={name} value={design[key] ?? options[0][0]} options={options} onChange={(id) => set(key, id === options[0][0] ? undefined : id as Design[Choice])} />
        </div>
      ))}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">Paper</span>
        <Tabs label="Paper" value={cv.page_format ?? "a4"} options={[["a4", "A4"], ["letter", "Letter"]]} onChange={(page_format) => onChange({ ...cv, page_format })} />
      </div>

      <h2 className="mt-8 text-base font-semibold">Colours</h2>
      <p className="mt-3 text-sm font-medium">Headings</p>
      <Colours value={design.color ?? null} none="Usual" onPick={(color) => set("color", color ?? undefined)} />
      <p className="mt-3 text-sm font-medium">Text</p>
      <Colours value={design.ink ?? null} none="Usual" onPick={(color) => set("ink", color ?? undefined)} />

      <h2 className="mt-8 text-base font-semibold">Sections</h2>
      <p className="text-sm text-quiet">To give one another name, click its heading on the page.</p>
      <ul role="list" className="mt-2">
        {sections.map((key) => {
          const shown = onPage(cv, key);
          const at = order.indexOf(key); // the summary and the strengths stay at the top
          const name = nameOf(key) || "Without a name";
          const to = (by: 1 | -1) => shown && at >= 0 && order[at + by] !== undefined && onPage(cv, order[at + by]);
          const move = (by: 1 | -1) => { const moved = moveItem(cv, `order.${at}`, at + by); if (moved) onChange(moved.cv); };
          return (
            <li key={key} className="flex items-center gap-1 text-sm">
              <span className={shown ? "min-w-0 flex-1 truncate" : "min-w-0 flex-1 truncate text-quiet line-through"}>{name}</span>
              {cv.more?.some(({ id }) => id === key) && <button type="button" aria-label={`Remove ${name}`} title="Remove" onClick={() => onChange(removeItem(cv, `order.${at}`))} className={small}><Trash2 aria-hidden className="size-4" /></button>}
              {at >= 0 && <button type="button" aria-label={`Move ${name} up`} aria-disabled={!to(-1)} onClick={() => to(-1) && move(-1)} className={small}><ArrowUp aria-hidden className="size-4" /></button>}
              {at >= 0 && <button type="button" aria-label={`Move ${name} down`} aria-disabled={!to(1)} onClick={() => to(1) && move(1)} className={small}><ArrowDown aria-hidden className="size-4" /></button>}
              {/* A CV has their work on it. */}
              <button type="button" aria-label={`${shown ? "Hide" : "Show"} ${name}`} title={shown ? "Hide" : "Show"} aria-disabled={key === "experience"} onClick={() => key !== "experience" && onChange(hide(cv, key, shown))} className={small}>{shown ? <Eye aria-hidden className="size-4" /> : <EyeOff aria-hidden className="size-4" />}</button>
            </li>
          );
        })}
      </ul>
      <Button size="sm" variant="secondary" className="mt-3" onClick={onAdd}>Add a section of your own</Button>

      {changed && <div className="mt-8 border-t border-line pt-4"><Button size="sm" variant="ghost" className="-ml-3" onClick={() => onChange({ ...cv, design: undefined, marks: undefined })}>Back to the usual look</Button></div>}
    </div>
  );
}
