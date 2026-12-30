"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { AArrowDown, AArrowUp, ArrowDown, ArrowUp, Baseline, Bold, Ellipsis, Italic, Link2, Plus, Redo2, RemoveFormatting, Trash2, Underline, Undo2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import type { Off } from "@/lib/cv-page/left-out.mjs";
import type { Format } from "@/lib/cv-page/types";
import { useCommand } from "@/lib/use-command";
import { useMac } from "@/lib/use-mac";
import { Colours } from "./colours";

/** How what is picked looks, and what can be done with it. */
export type Now = { bold: boolean; italic: boolean; underline: boolean; color: string | null; href: string | null; linkable: boolean };
export type Zoom = "fit" | number;

const tool = "press grid size-8 shrink-0 place-items-center rounded-lg text-quiet hover:bg-fill hover:text-ink finger:size-11";

/** `id` and `at`: its place and its key in the menu bar of the Mac window (desktop/Menus.swift). */
function Tool({ id, at, name, keys, icon: Icon, can, on, act, className }: { id?: string; at?: string; name: string; keys?: string; icon: LucideIcon; can: boolean; on?: boolean; act: () => void; className?: string }) {
  const shortcuts = useCommand(can && id && { id, title: name, key: at, run: act });
  return (
    <button type="button" aria-label={name} aria-keyshortcuts={shortcuts} title={keys ? `${name} (${keys})` : name} aria-disabled={!can} aria-pressed={on} onMouseDown={(event) => event.preventDefault()} onClick={() => can && act()} className={cn(tool, on && "bg-wash text-link", !can && "opacity-35 hover:bg-transparent hover:text-quiet", className)}>
      <Icon aria-hidden className="size-5" />
    </button>
  );
}

/** Arrow keys walk what stands in a sheet, and Home and End go to its first and its last. */
function walkSheet(event: React.KeyboardEvent<HTMLElement>) {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("a, button, input[type=color]")].filter((el) => el.checkVisibility());
  const at = all.indexOf(document.activeElement as HTMLElement);
  const to = ({ ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: -1 } as Record<string, number>)[event.key];
  if (to === undefined || (event.target as HTMLElement).matches("input:not([type=color])")) return;
  event.preventDefault();
  all.at(to % all.length)?.focus();
}

/** A tool that opens a small sheet under it. What is picked on the page stays picked. With the keyboard they are in the sheet at once. */
function Menu({ id: own, name, keys, icon: Icon, can, on, words, className, children }: { id?: string; name: string; keys?: string; icon: LucideIcon; can: boolean; on?: boolean; words?: string; className?: string; children: (close: () => void) => React.ReactNode }) {
  const made = useId();
  const id = own ?? made;
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const from = useRef<Element | null>(null); // where they were, which is mostly the page
  const byKey = useRef(false);
  return (
    <>
      <button
        ref={button} type="button" popoverTarget={can ? id : undefined} aria-label={name} title={keys ? `${name} (${keys})` : name} aria-disabled={!can} onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => { byKey.current = event.detail === 0; }} onKeyDown={(event) => { if (event.key === "ArrowDown" && can && !open) { event.preventDefault(); event.currentTarget.click(); } }}
        className={cn(tool, words && "flex w-auto items-center gap-1 px-2 text-sm font-medium finger:w-auto", (on || open) && "bg-wash text-link", !can && "opacity-35 hover:bg-transparent hover:text-quiet", className)}
      ><Icon aria-hidden className="size-5" />{words && <span className="@max-field/page:sr-only finger:@max-reading/page:@sentence/page:sr-only">{words}</span>}</button>
      <div
        ref={sheet} id={id} popover="auto" className="m-0 overflow-y-auto rounded-xl bg-raised p-2 text-ink shadow-float" onKeyDown={walkSheet}
        onBeforeToggle={(event) => {
          setOpen(event.newState === "open");
          const at = document.activeElement;
          if (event.newState === "open") from.current = (at as HTMLIFrameElement | null)?.contentDocument?.activeElement ?? at;
          else if (event.currentTarget.contains(document.activeElement)) (from.current as HTMLElement | null)?.focus();
          const { left, bottom } = (button.current!.offsetWidth ? button.current! : button.current!.parentElement!).getBoundingClientRect(); // a tool without room of its own opens from More
          const start = Math.max(8, Math.min(left, innerWidth - 296)); // no sheet is wider than 288 px, but for very large letters
          Object.assign(event.currentTarget.style, { top: `${bottom + 4}px`, left: `${start}px`, maxWidth: `${innerWidth - start - 8}px`, maxHeight: `${innerHeight - bottom - 12}px` });
        }}
        onToggle={(event) => { if (event.newState === "open") (event.currentTarget.querySelector<HTMLElement>("form input") ?? (byKey.current ? event.currentTarget.querySelector<HTMLElement>("a, button") : null))?.focus(); }} // before it shows, nothing in it can take the focus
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
    <form onSubmit={(event) => { event.preventDefault(); set(); }} className="flex w-64 max-w-full flex-wrap gap-2 p-1">
      <Input aria-label="Address of the link" aria-invalid={wrong} placeholder="tara.dev/work" value={address} onChange={(event) => { setAddress(event.target.value); setWrong(false); }} />
      {wrong && <p role="alert" className="w-full text-sm font-medium text-problem">This is not the address of a page. One looks like tara.dev/work.</p>}
      <Button type="submit" size="sm" variant="secondary">Set the link</Button>
      {href && <Button size="sm" variant="ghost" onClick={() => onSet(null)}>Remove the link</Button>}
    </form>
  );
}

const PARTS = [["bullet", "Bullet"], ["projects", "Project"], ["awards", "Award or talk"], ["skills", "Row of skills"], ["summary", "Summary at the top"], ["own", "Section of your own"]] as const;
export type NewPart = (typeof PARTS)[number][0];

const shows = (el: HTMLElement) => el.checkVisibility({ visibilityProperty: true });
/** The arrow keys walk the tools, and Home and End go to the first and the last. */
function walkTools(event: React.KeyboardEvent<HTMLElement>) {
  const tools = [...event.currentTarget.querySelectorAll<HTMLElement>(":scope > button")].filter(shows);
  const at = tools.indexOf(event.target as HTMLElement);
  const to = ({ ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 } as Record<string, number>)[event.key];
  if (at < 0 || to === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  tools.at(to % tools.length)!.focus();
}

const item = "press flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-fill aria-disabled:opacity-35 finger:min-h-11";

/** The tools over the page. Those for letters and lines show while they write or have picked something. What has no room is under More: `tiny` is a phone with very large letters, where Undo, Add and More are all that fits one row. */
export function Toolbar({ now, canUndo, canRedo, canBullet, hasSummary, canUp, canDown, canRemove, off, more, onUndo, onRedo, onFormat, onStep, onRemove, onAdd, onBack }: {
  /** Null when the caret is on no line. */
  now: Now | null; canUndo: boolean; canRedo: boolean; canBullet: boolean; hasSummary: boolean; canUp: boolean; canDown: boolean; canRemove: boolean; /** What their history has and the page has not. */ off: Off[];
  /** What else can be done with the page. */ more: { name: string; act: () => void; /** Only where the page has no other place for it. */ className?: string }[];
  onUndo: () => void; onRedo: () => void; onFormat: (format: Format) => void; onStep: (by: 1 | -1) => void; onRemove: () => void; onAdd: (part: NewPart) => void; onBack: (off: Off) => void;
}) {
  const mac = useMac();
  const key = (letter: string) => (mac ? `⌘${letter}` : `Ctrl+${letter}`);
  const can = Boolean(now);
  const quiet = can || canUp || canDown || canRemove ? "" : "invisible";
  const bar = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState("Undo");
  // One stop for Tab, at the tool they used last.
  useLayoutEffect(() => {
    const tools = [...bar.current!.querySelectorAll<HTMLElement>(":scope > button")];
    const last = tools.find((el) => el.getAttribute("aria-label") === stop && shows(el)) ?? tools[0];
    for (const el of tools) el.tabIndex = el === last ? 0 : -1;
  });
  const wide = "@max-beside/page:hidden";
  const tiny = "@max-[19.5rem]/page:hidden";
  useCommand(can && now?.linkable && { id: "link", title: now.href ? "Change the link" : "Add a link", run: () => document.getElementById("cv-link")?.showPopover() });
  const words: { id?: string; at?: string; name: string; keys?: string; icon: LucideIcon; can: boolean; on?: boolean; act: () => void; className?: string }[] = [
    { id: "bold", at: "mod+b", name: "Bold", keys: key("B"), icon: Bold, can, on: now?.bold, act: () => onFormat({ bold: true }), className: tiny },
    { id: "italic", at: "mod+i", name: "Italic", keys: key("I"), icon: Italic, can, on: now?.italic, act: () => onFormat({ italic: true }), className: "@max-field/page:hidden" },
    { id: "underline", at: "mod+u", name: "Underline", keys: key("U"), icon: Underline, can, on: now?.underline, act: () => onFormat({ underline: true }), className: "@max-sentence/page:hidden" },
  ];
  const line: typeof words = [
    { id: "smaller", at: "shift+mod+,", name: "Smaller", keys: mac ? "⇧⌘," : "Ctrl+Shift+,", icon: AArrowDown, can, act: () => onFormat({ scale: 1 / 1.08 }) },
    { id: "larger", at: "shift+mod+.", name: "Larger", keys: mac ? "⇧⌘." : "Ctrl+Shift+.", icon: AArrowUp, can, act: () => onFormat({ scale: 1.08 }) },
    { id: "plain", at: "mod+\\", name: "Plain again", keys: mac ? "⌘\\" : "Ctrl+\\", icon: RemoveFormatting, can, act: () => onFormat({ clear: true }) },
    { id: "up", at: "alt+arrowup", name: "Move up", keys: mac ? "⌥↑" : "Alt+↑", icon: ArrowUp, can: canUp, act: () => onStep(-1) },
    { id: "down", at: "alt+arrowdown", name: "Move down", keys: mac ? "⌥↓" : "Alt+↓", icon: ArrowDown, can: canDown, act: () => onStep(1) },
    { name: "Remove from the page", keys: `${mac ? "⌫" : "Backspace"} on an empty line`, icon: Trash2, can: canRemove, act: onRemove },
  ];
  const redo = { name: "Redo", keys: mac ? "⇧⌘Z" : "Ctrl+Shift+Z", icon: Redo2, can: canRedo, act: onRedo };
  const others = [{ ...words[0], className: "@min-[19.5rem]/page:hidden" }, { ...words[1], className: "@field/page:hidden" }, { ...words[2], className: "@sentence/page:hidden" }, ...line.map((one) => ({ ...one, className: "@beside/page:hidden" }))];
  return (
    <div ref={bar} role="toolbar" aria-label="Edit the page" onKeyDown={walkTools} onFocus={(event) => { const name = event.target.getAttribute("aria-label"); if (name && event.target.parentElement === bar.current) setStop(name); }} className="flex shrink-0 grow items-center @max-sentence/page:order-last @max-sentence/page:w-full">
      <Tool name="Undo" keys={key("Z")} icon={Undo2} can={canUndo} act={onUndo} />
      <Tool {...redo} className={tiny} />
      <Menu name="Add to the page" words="Add" icon={Plus} can>
        {(close) => (
          <ul role="list" className="max-h-[50dvh] overflow-y-auto">
            {PARTS.filter(([part]) => (part !== "bullet" || canBullet) && (part !== "summary" || !hasSummary)).map(([part, name]) => (
              <li key={part}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); onAdd(part); }} className={item}>{name}</button></li>
            ))}
            <li className="mt-1 border-t border-line pt-1"><Link href="/you/work" className={cn(item, "block")}>Job, school or certificate<span className="block text-xs text-quiet">I ask what is true of it first</span></Link></li>
            <li><Link href="/you#details" className={item}>Phone, email or a website</Link></li>
            {off.length > 0 && <li className="mt-1 border-t border-line px-3 pb-1 pt-3 text-xs text-quiet">In Your work and not on this page</li>}
            {off.map((one) => (
              <li key={`${one.list}.${one.at}`}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); onBack(one); }} className={cn(item, "block max-w-64")}><span className="line-clamp-2">{one.name}</span>{one.about && <span className="block truncate text-xs text-quiet">{one.about}</span>}</button></li>
            ))}
          </ul>
        )}
      </Menu>
      <span aria-hidden className={cn("mx-1 h-5 w-px shrink-0 bg-line", quiet, tiny)} />
      {words.map(({ className, ...one }) => <Tool key={one.name} {...one} className={cn(quiet, className)} />)}
      <Menu id="cv-colour" name="Colour of the words" icon={Baseline} can={can} on={Boolean(now?.color)} className={cn(quiet, tiny)}>{(close) => <Colours value={now?.color ?? null} none="As the line" onPick={(color, trying) => { onFormat({ color }); if (!trying) close(); }} />}</Menu>
      <Menu id="cv-link" name="Link" keys={key("K")} icon={Link2} can={Boolean(now?.linkable)} on={Boolean(now?.href)} className={cn(quiet, "@max-reading/page:hidden")}>{(close) => <LinkSheet href={now?.href ?? null} onSet={(href) => { onFormat({ href }); close(); }} />}</Menu>
      {line.map((one, n) => [n === 3 && <span key="gap" aria-hidden className={cn("mx-1 h-5 w-px shrink-0 bg-line", quiet, wide)} />, <Tool key={one.name} {...one} className={cn(quiet, wide)} />])}
      <span className="grow" />
      <Menu name="More tools" icon={Ellipsis} can>
        {(close) => {
          const opens = (id: string, name: string, Icon: LucideIcon, className: string) => <li className={className}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); document.getElementById(id)?.showPopover(); }} className={item}><Icon aria-hidden className="size-4 text-quiet" />{name}</button></li>;
          return <ul role="list" className="max-h-[50dvh] overflow-y-auto">
            {[...(canRedo ? [{ ...redo, className: "@min-[19.5rem]/page:hidden" }] : []), ...(can ? others : [])].map(({ name, keys, icon: Icon, can: able, on, act, className }) => (
              <li key={name} className={className}><button type="button" aria-disabled={!able} aria-pressed={on} onMouseDown={(event) => event.preventDefault()} onClick={() => { if (!able) return; close(); act(); }} className={item}><Icon aria-hidden className="size-4 text-quiet" /><span className="grow">{name}</span>{keys && keys.length < 13 && <kbd className="font-sans text-xs text-quiet finger:hidden">{keys}</kbd>}</button></li>
            ))}
            {can && opens("cv-colour", "Colour of the words", Baseline, "@min-[19.5rem]/page:hidden")}
            {can && now?.linkable && opens("cv-link", "Link", Link2, "@reading/page:hidden")}
            {more.map(({ name, act, className }) => <li key={name} className={className}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { close(); act(); }} className={item}>{name}</button></li>)}
          </ul>;
        }}
      </Menu>
    </div>
  );
}
