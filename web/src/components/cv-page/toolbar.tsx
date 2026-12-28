"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { AArrowDown, AArrowUp, ArrowDown, ArrowUp, Baseline, Bold, Italic, Link2, Plus, Redo2, RemoveFormatting, Trash2, Underline, Undo2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Filter, Input } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import type { Off } from "@/lib/cv-page/left-out.mjs";
import type { Format } from "@/lib/cv-page/types";
import { useMac } from "@/lib/use-mac";
import { Colours } from "./colours";

/** How what is picked looks, and what can be done with it. */
export type Now = { bold: boolean; italic: boolean; underline: boolean; color: string | null; href: string | null; linkable: boolean };
export type Zoom = "fit" | number;

const tool = "press grid size-9 shrink-0 place-items-center rounded-lg text-quiet hover:bg-fill hover:text-ink finger:size-11";

function Tool({ name, keys, icon: Icon, can, on, act }: { name: string; keys?: string; icon: LucideIcon; can: boolean; on?: boolean; act: () => void }) {
  return (
    <button type="button" aria-label={name} title={keys ? `${name} (${keys})` : name} aria-disabled={!can} aria-pressed={on} onMouseDown={(event) => event.preventDefault()} onClick={() => can && act()} className={cn(tool, on && "bg-wash text-link", !can && "opacity-35 hover:bg-transparent hover:text-quiet")}>
      <Icon aria-hidden className="size-5" />
    </button>
  );
}

/** A tool that opens a small sheet under it. What is picked on the page stays picked. */
function Menu({ id: own, name, keys, icon: Icon, can, on, words, children }: { id?: string; name: string; keys?: string; icon: LucideIcon; can: boolean; on?: boolean; words?: string; children: (close: () => void) => React.ReactNode }) {
  const made = useId();
  const id = own ?? made;
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const from = useRef<Element | null>(null); // where they were, which is mostly the page
  return (
    <>
      <button ref={button} type="button" popoverTarget={can ? id : undefined} aria-label={name} title={keys ? `${name} (${keys})` : name} aria-disabled={!can} onMouseDown={(event) => event.preventDefault()} className={cn(tool, words && "flex w-auto items-center gap-1 px-2 text-sm font-medium finger:w-auto", (on || open) && "bg-wash text-link", !can && "opacity-35 hover:bg-transparent hover:text-quiet")}><Icon aria-hidden className="size-5" />{words}</button>
      <div
        ref={sheet} id={id} popover="auto" className="m-0 rounded-xl bg-raised p-2 text-ink shadow-float"
        onBeforeToggle={(event) => {
          setOpen(event.newState === "open");
          const at = document.activeElement;
          if (event.newState === "open") from.current = (at as HTMLIFrameElement | null)?.contentDocument?.activeElement ?? at;
          else if (event.currentTarget.contains(document.activeElement)) (from.current as HTMLElement | null)?.focus();
          const { left, bottom } = button.current!.getBoundingClientRect();
          Object.assign(event.currentTarget.style, { top: `${bottom + 4}px`, left: `${Math.max(8, Math.min(left, innerWidth - 296))}px` }); // no sheet is wider than 288 px
        }}
        onToggle={(event) => { if (event.newState === "open") event.currentTarget.querySelector<HTMLElement>("form input")?.focus(); }} // before it shows, nothing in it can take the focus
      >{open && children(() => sheet.current?.hidePopover())}</div>
    </>
  );
}

function LinkSheet({ href, onSet }: { href: string | null; onSet: (href: string | null) => void }) {
  const [address, setAddress] = useState(href ?? "");
  const [wrong, setWrong] = useState(false);
  const set = () => {
    const words = address.trim();
    const to = !words || /^https?:\/\//i.test(words) ? words : `https://${words}`;
    if (to && !/^https?:\/\/[^\s/@?#]+\.[^\s/@?#]+(?:[/?#].*)?$/i.test(to)) return setWrong(true);
    onSet(to || null);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); set(); }} className="flex w-64 flex-wrap gap-2 p-1">
      <Input aria-label="Address of the link" aria-invalid={wrong} placeholder="tara.dev/work" value={address} onChange={(event) => { setAddress(event.target.value); setWrong(false); }} />
      {wrong && <p role="alert" className="w-full text-sm text-problem">This is not the address of a page. One looks like tara.dev/work.</p>}
      <Button type="submit" size="sm" variant="secondary">Set the link</Button>
      {href && <Button size="sm" variant="ghost" onClick={() => onSet(null)}>Take it off</Button>}
    </form>
  );
}

const PARTS = [["bullet", "Bullet"], ["projects", "Project"], ["awards", "Award or talk"], ["skills", "Row of skills"], ["summary", "Summary at the top"], ["own", "Section of your own"]] as const;
export type NewPart = (typeof PARTS)[number][0];

/** The arrow keys walk the tools, and Home and End go to the first and the last. Tab goes through them too. */
function walkTools(event: React.KeyboardEvent<HTMLElement>) {
  const tools = [...event.currentTarget.querySelectorAll<HTMLElement>(":scope > button")];
  const at = tools.indexOf(event.target as HTMLElement);
  const to = ({ ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 } as Record<string, number>)[event.key];
  if (at < 0 || to === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  tools.at(to % tools.length)!.focus();
}

export function Toolbar({ now, canUndo, canRedo, canBullet, hasSummary, canUp, canDown, canRemove, zoom, off, onUndo, onRedo, onFormat, onStep, onRemove, onAdd, onBack, onZoom }: {
  /** Null when the caret is on no line. */
  now: Now | null; canUndo: boolean; canRedo: boolean; canBullet: boolean; hasSummary: boolean; canUp: boolean; canDown: boolean; canRemove: boolean; zoom: Zoom; /** What their history has and the page has not. */ off: Off[];
  onUndo: () => void; onRedo: () => void; onFormat: (format: Format) => void; onStep: (by: 1 | -1) => void; onRemove: () => void; onAdd: (part: NewPart) => void; onBack: (off: Off) => void; onZoom: (zoom: Zoom) => void;
}) {
  const mac = useMac();
  const key = (letter: string) => (mac ? `⌘${letter}` : `Ctrl+${letter}`);
  const gap = <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line" />;
  const can = Boolean(now);
  return (
    <div role="toolbar" aria-label="Edit the page" onKeyDown={walkTools} className="-mx-2 flex min-w-0 items-center overflow-x-auto">
      <Tool name="Undo" keys={key("Z")} icon={Undo2} can={canUndo} act={onUndo} />
      <Tool name="Redo" keys={mac ? "⇧⌘Z" : "Ctrl+Shift+Z"} icon={Redo2} can={canRedo} act={onRedo} />
      {gap}
      <Tool name="Bold" keys={key("B")} icon={Bold} can={can} on={now?.bold} act={() => onFormat({ bold: true })} />
      <Tool name="Italic" keys={key("I")} icon={Italic} can={can} on={now?.italic} act={() => onFormat({ italic: true })} />
      <Tool name="Underline" keys={key("U")} icon={Underline} can={can} on={now?.underline} act={() => onFormat({ underline: true })} />
      <Menu name="Colour of the words" icon={Baseline} can={can} on={Boolean(now?.color)}>{(close) => <Colours value={now?.color ?? null} none="As the line" onPick={(color, trying) => { onFormat({ color }); if (!trying) close(); }} />}</Menu>
      <Tool name="Smaller" keys={mac ? "⇧⌘," : "Ctrl+Shift+,"} icon={AArrowDown} can={can} act={() => onFormat({ scale: 1 / 1.08 })} />
      <Tool name="Larger" keys={mac ? "⇧⌘." : "Ctrl+Shift+."} icon={AArrowUp} can={can} act={() => onFormat({ scale: 1.08 })} />
      <Menu id="cv-link" name="Link" keys={key("K")} icon={Link2} can={Boolean(now?.linkable)} on={Boolean(now?.href)}>{(close) => <LinkSheet href={now?.href ?? null} onSet={(href) => { onFormat({ href }); close(); }} />}</Menu>
      <Tool name="Plain again" keys={mac ? "⌘\\" : "Ctrl+\\"} icon={RemoveFormatting} can={can} act={() => onFormat({ clear: true })} />
      {gap}
      <Tool name="Move up" keys={mac ? "⌥↑" : "Alt+↑"} icon={ArrowUp} can={canUp} act={() => onStep(-1)} />
      <Tool name="Move down" keys={mac ? "⌥↓" : "Alt+↓"} icon={ArrowDown} can={canDown} act={() => onStep(1)} />
      <Tool name="Remove from the page" keys={`${mac ? "⌫" : "Backspace"} on an empty line`} icon={Trash2} can={canRemove} act={onRemove} />
      {gap}
      <Menu name="Add to the page" words="Add" icon={Plus} can>
        {(close) => (
          <ul className="max-h-[50dvh] overflow-y-auto">
            {PARTS.filter(([part]) => (part !== "bullet" || canBullet) && (part !== "summary" || !hasSummary)).map(([part, words]) => (
              <li key={part}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); onAdd(part); }} className="press block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-fill">{words}</button></li>
            ))}
            <li className="mt-1 border-t border-line pt-1"><Link href="/you/work" className="press block rounded-lg px-3 py-2 text-sm hover:bg-fill">Job, school or certificate<span className="block text-xs text-quiet">I ask what is true of it first</span></Link></li>
            <li><Link href="/you#details" className="press block rounded-lg px-3 py-2 text-sm hover:bg-fill">Phone, email or a website</Link></li>
            {off.length > 0 && <li className="mt-1 border-t border-line px-3 pb-1 pt-3 text-xs text-quiet">In your history and not on this page</li>}
            {off.map((one) => (
              <li key={`${one.list}.${one.at}`}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); onBack(one); }} className="press block w-full max-w-64 rounded-lg px-3 py-2 text-left text-sm hover:bg-fill"><span className="line-clamp-2">{one.name}</span>{one.about && <span className="block truncate text-xs text-quiet">{one.about}</span>}</button></li>
            ))}
          </ul>
        )}
      </Menu>
      <Filter aria-label="Zoom" value={String(zoom)} onChange={(event) => onZoom(event.target.value === "fit" ? "fit" : Number(event.target.value))} className="shrink-0 max-sm:hidden">
        <option value="fit">Fit</option>
        {[0.75, 1, 1.25, 1.5, 2].map((size) => <option key={size} value={size}>{size * 100}%</option>)}
      </Filter>
    </div>
  );
}
