"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { ClipboardPaste, MessagesSquare, MousePointerClick, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tile } from "@/components/ui/tile";
import { keysOf, letterOn } from "@/lib/commands.mjs";
import { runCommand, useCommand, useCommands } from "@/lib/use-command";
import { isMac, useMac } from "@/lib/use-mac";
import { useRouter } from "@/lib/use-router";
import { ROWS, find, isPaste, mayBePaste, toFind, type Item, type Kind } from "./find.mjs";
import { GivenView } from "./given";
import { KeyCaps } from "./key-caps";
import { OPENS, fromFiles, toBox, type Given, type Start } from "./open";
import { PLACES, SIX } from "./places.mjs";
import { keepOpened, openedLast, useHere, useKeepOpened } from "./recent";
import { signOf } from "./signs";
import { readIndex, useIndex, useReadAhead } from "./use-index";

/** A place is its own name, and a command has its key. The rest says what it is, because a company and an application there have one name. */
const KINDS: Record<Kind, string> = { place: "", application: "Application", company: "Company", job: "Job", round: "Interviews", fact: "You", command: "" };
/** What cannot be taken back is not done from here, and this box does not open itself. */
const NOT_HERE = /^(?:go|yes|delete|remove|restore|update)/;
const places = toFind(PLACES);
const LAST = 3;

const mine = "#goto";
/** Another dialog is open, or it is the first meeting, where there is nothing to go to yet. */
const waits = () => document.querySelector(`dialog:modal:not(${mine}), [data-meeting]`) !== null;
/** The window of the Mac hands on with this what they drop on it, or on its icon. */
const FILES = "callback:files";
/** They paste with nothing chosen that takes words, or drop a file beside every box for one. So it is meant for the app. The document hears of it after the boxes, and before the window of the Mac. */
const GIVEN = ["paste", "dragover", "dragleave", "drop"];

/** One field for everything: two letters of a name, or whatever they have in hand. It leads there, and it does nothing by itself. */
export function Goto({ inWindow }: { inWindow: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const here = useHere();
  const [start, setStart] = useState<Start | null>(null);
  /** How often it was opened: each time it starts anew, also while the last one still goes. */
  const [times, setTimes] = useState(0);
  const [over, setOver] = useState(false);
  useKeepOpened(here);
  useReadAhead();
  const close = () => dialog.current?.close();
  const open = (what: Start) => {
    if (waits()) return;
    readIndex();
    flushSync(() => { setStart(what); setTimes((n) => n + 1); }); // its field is there when the dialog looks for it
    if (!dialog.current!.open) dialog.current!.showModal();
  };
  useCommand({ id: "go", title: "Go to", key: "mod+k", run: () => open({}) });

  const files = (event: Event, given: File[]) => {
    if (event.defaultPrevented || waits() || !given.length) return;
    event.preventDefault();
    open({ given: fromFiles(given) });
  };
  const paste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || waits() || dialog.current!.open || (event.target as Element).closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const { files: given } = event.clipboardData!;
    const [text, html] = ["text/plain", "text/html"].map((kind) => event.clipboardData!.getData(kind));
    if (given.length) open({ given: fromFiles(given) });
    else if (text.trim()) open(isPaste(text) ? { given: { text, html } } : { typed: text.trim() });
    else return;
    event.preventDefault();
  };
  const drag = (event: DragEvent) => {
    if (event.type === "dragleave") return void (event.relatedTarget === null && setOver(false)); // out of the window
    setOver(false);
    if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return; // a box under it wants the file itself
    if (event.type === "drop") files(event, [...event.dataTransfer.files]);
    else setOver(!waits());
    event.preventDefault(); // or the browser leaves the app and shows the file
  };
  const hear = useEffectEvent((event: Event) => {
    if (event.type === OPENS) open((event as CustomEvent<Start>).detail);
    else if (event.type === FILES) files(event, (event as CustomEvent<File[]>).detail);
    else if (event.type === "paste") paste(event as ClipboardEvent);
    else drag(event as DragEvent);
  });
  useEffect(() => {
    const heard = (event: Event) => hear(event);
    for (const name of [OPENS, FILES]) addEventListener(name, heard);
    for (const name of GIVEN) document.addEventListener(name, heard);
    return () => {
      for (const name of [OPENS, FILES]) removeEventListener(name, heard);
      for (const name of GIVEN) document.removeEventListener(name, heard);
    };
  }, []);

  /** The page they go to begins at its top, also for the keyboard. */
  const leave = () => { close(); document.getElementById("main-content")?.focus({ preventScroll: true }); };
  const go = (href: string, words?: string) => {
    leave();
    const [to, now] = [new URL(href, location.href), location.pathname + location.search];
    if (to.hash && to.pathname + to.search === now) location.hash = to.hash;
    else router.push(href);
    if (words) toBox(words);
  };
  const given = (what: Given) => setStart({ given: what });
  return (
    <>
      {over && <div aria-hidden className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-page/80"><p className="mx-5 rounded-3xl bg-raised px-6 py-5 text-center text-lg font-semibold shadow-float">Drop it here, and I say what it is.</p></div>}
      <dialog
        ref={dialog} id="goto" aria-label="Go to"
        onClose={() => void Promise.allSettled(dialog.current!.getAnimations().map(({ finished }) => finished)).then(() => { if (!dialog.current?.open) setStart(null); })} // what is in it goes with it, and they can have opened it again
        onClick={(event) => { if (event.target === dialog.current) close(); }}
        onKeyDown={(event) => { if (letterOn(event) === "k" && (isMac() ? event.metaKey : event.ctrlKey)) { event.preventDefault(); close(); } }}
        className="mx-auto mb-auto mt-3 max-h-[80dvh] w-11/12 max-w-sentence overflow-hidden rounded-3xl bg-raised p-0 text-ink shadow-float backdrop:bg-black/40 strip:mt-24 low:mt-3 open:flex"
      >
        {start && <div key={times} className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">{start.given
          ? <GivenView key={start.given.text ?? start.given.file!.name} given={start.given} onBack={() => setStart({})} onGo={go} />
          : <Finder start={start.typed ?? ""} here={here} inWindow={inWindow} onGiven={given} onLeave={leave} onClose={close} />}</div>}
      </dialog>
    </>
  );
}

function Finder({ start, here, inWindow, onGiven, onLeave, onClose }: { start: string; here: string; inWindow: boolean; onGiven: (what: Given) => void; onLeave: () => void; onClose: () => void }) {
  const [typed, setTyped] = useState(start);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [index, commands, mac] = [useIndex(), useCommands(), useMac()];

  const words = typed.trim();
  const keyOf = (key?: string, main?: boolean) => keysOf({ key, main }, inWindow).at(-1);
  const buttons = toFind(commands.filter(({ id }) => !NOT_HERE.test(id)).map(({ id, title, key, main }) => ({ kind: "command", id, name: id.startsWith("stage:") ? `Change the stage: ${title}` : title, key: keyOf(key, main) })));
  const { items: found, count } = words && !isPaste(words) ? find([...places, ...index, ...buttons], words) : { items: [], count: 0 };
  const six = SIX.filter(({ id }) => id !== here);
  const byAddress = words ? null : new Map(index.flatMap(({ item }) => [[item.id, item], ...(item.same ? [[item.same, item]] : [])] as [string, Item][]));
  const last = byAddress ? [...new Set(openedLast().filter((address) => address !== here).map((address) => byAddress.get(address)).filter((item) => item !== undefined))].filter(({ id }) => id !== here).slice(0, Math.min(LAST, ROWS - six.length)) : [];
  const rows = words ? found : [...last, ...six];
  /** It is no name of anything here, so it may be what they have in hand. */
  const look = isPaste(words) || (!rows.length && mayBePaste(words));
  const chosen = Math.min(at, Math.max(rows.length - 1, 0));

  // Once they pause, or a screen reader would say a number for each letter.
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!words) return setSaid("");
    const timer = setTimeout(() => setSaid(look ? "1 result" : count ? `${count} ${count === 1 ? "result" : "results"}` : "Nothing has that name"), 700);
    return () => clearTimeout(timer);
  }, [words, count, look]);

  const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
  const onKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") document.getElementById(look ? "goto-0" : `goto-${chosen}`)?.click();
    else if (steps[event.key] && rows.length) setAt((chosen + steps[event.key] + rows.length) % rows.length);
    else return;
    event.preventDefault();
  };
  const onPaste = (event: React.ClipboardEvent) => {
    const [text, html] = ["text/plain", "text/html"].map((kind) => event.clipboardData.getData(kind));
    if (event.clipboardData.files.length) onGiven(fromFiles(event.clipboardData.files));
    else if (isPaste(text)) onGiven({ text, html });
    else return;
    event.preventDefault();
  };
  const row = (item: Item, number: number) => <Row key={`${item.kind} ${item.id} ${item.name}`} item={item} id={`goto-${number}`} on={number === chosen} mac={mac} keys={item.kind === "place" ? keyOf(item.key) : item.key} onPoint={() => setAt(number)} onPick={() => { if (item.kind === "command") { onClose(); runCommand(item.id); } else { keepOpened(item.id); onLeave(); } }} />;
  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-raised py-2 pl-5 pr-3">
        <Search aria-hidden className="size-5 shrink-0 text-quiet" />
        <input
          ref={field} autoFocus role="combobox" aria-label="Go to, or paste anything" aria-expanded={rows.length > 0 || look} aria-controls="goto-rows" aria-autocomplete="list" aria-activedescendant={rows.length || look ? `goto-${look ? 0 : chosen}` : undefined}
          placeholder="Go to, or paste anything" value={typed} onChange={(event) => { setTyped(event.target.value); setAt(0); }} onKeyDown={onKey} onPaste={onPaste}
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" className="h-11 min-w-0 flex-1 bg-transparent text-lg placeholder:text-quiet focus-visible:outline-none"
        />
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X aria-hidden className="size-5" /></Button>
      </div>
      <p role="status" className="sr-only">{said}</p>
      <div id="goto-rows" role="listbox" aria-label="Go to" className="p-2">
        {look ? (
          <button type="button" id="goto-0" role="option" aria-selected tabIndex={-1} onClick={() => onGiven({ text: words })} className={ROW}>
            <span className="grid size-8 shrink-0 place-items-center text-quiet"><ClipboardPaste aria-hidden strokeWidth={1.75} className="size-5" /></span>
            <span className="font-medium">See what this is, and where it goes</span>
          </button>
        ) : words ? rows.map(row) : <>
          {last.length > 0 && <div role="group" aria-label="Opened last" className="mb-2 border-b border-line pb-2"><p aria-hidden className="px-3 pb-1 pt-1 text-xs text-quiet">Opened last</p>{last.map(row)}</div>}
          {six.map((item, number) => row(item, last.length + number))}
        </>}
      </div>
      {words && !rows.length && !look && <p className="letters px-5 pb-4 text-sm text-quiet">{index.length ? "Nothing here has that name. To add a job, paste its link." : "One moment. I am reading your files."}</p>}
      <p className="max-w-none border-t border-line px-5 py-3 text-sm text-quiet">Paste a link, an email, an offer or your notes, or <button type="button" onClick={() => file.current?.click()} className="link">choose a file</button>.</p>
      <input ref={file} type="file" aria-label="A file to look at" accept=".eml,.ics,.html,.htm,.pdf,.docx,.txt,.md" className="hidden" onChange={(event) => { if (event.target.files?.length) onGiven(fromFiles(event.target.files)); }} />
    </>
  );
}

const ROW = "flex min-h-11 w-full scroll-my-14 items-center gap-3 rounded-xl px-3 py-1 text-left text-sm aria-selected:bg-fill-strong";

/** A link as any other, so it can also be opened in a new tab. */
function Row({ item, id, on, mac, keys, onPoint, onPick }: { item: Item; id: string; on: boolean; mac: boolean; keys?: string; onPoint: () => void; onPick: () => void }) {
  const { kind, name, more, tile } = item;
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (on) box.current?.scrollIntoView({ block: "nearest" }); }, [on]);
  const Icon = kind === "command" ? MousePointerClick : kind === "round" ? MessagesSquare : signOf(item.id);
  const inside = (
    <>
      {tile ? <Tile name={tile} className="size-8 text-xs" /> : <span className="grid size-8 shrink-0 place-items-center text-quiet"><Icon aria-hidden strokeWidth={1.75} className="size-5" /></span>}
      <span className="min-w-0 flex-1 @field:flex @field:items-baseline @field:gap-2">
        <span className="block font-medium wrap-anywhere @field:truncate">{name}</span>
        {more && <span className="block truncate text-quiet @max-field:text-xs @field:flex-1 @field:basis-40">{more}</span>}
      </span>
      {keys ? <KeyCaps of={keys} mac={mac} /> : KINDS[kind] && <span className="shrink-0 text-xs text-quiet @max-field:sr-only">{KINDS[kind]}</span>}
    </>
  );
  const same = { id, role: "option", "aria-selected": on, tabIndex: -1, onPointerMove: () => { if (!on) onPoint(); }, onClick: onPick, className: ROW } as const;
  return kind === "command"
    ? <button type="button" ref={box as React.Ref<HTMLButtonElement>} {...same}>{inside}</button>
    : <Link href={item.id} prefetch={false} ref={box as React.Ref<HTMLAnchorElement>} {...same}>{inside}</Link>;
}
