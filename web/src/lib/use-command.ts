"use client";

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { ariaKeys, commandFor, isForALetter, keysOf } from "./commands.mjs";
import { isMac, useMac } from "./use-mac";

export type Command = {
  /** The same thing has the same id on every page, because the menu bar of the Mac window goes by it. */
  id: string;
  /** What the button says. */
  title: string;
  /** Such as "mod+backspace", see commands.mjs. */
  key?: string;
  /** It is the one green button. ⌘Return presses it. */
  main?: boolean;
  run: () => unknown;
};

const NONE: readonly Command[] = [];
let list = NONE;
const listeners = new Set<() => void>();
const change = (next: readonly Command[]) => { list = next; listeners.forEach((tell) => tell()); };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const never = () => () => {};
const inWindow = () => document.documentElement.dataset.window !== undefined;

/** What can be done now on this page, in the order it came. */
export const commands = () => list;
export const useCommands = () => useSyncExternalStore(subscribe, commands, () => NONE);

/** Say that a button is a command, for as long as it can be pressed. Without the button, or while it is off, give `false`. Returns what `aria-keyshortcuts` of the button needs. */
export function useCommand(command: Command | false | null | undefined | "") {
  const { id, title, key, main } = command || {};
  const run = useEffectEvent(() => { if (command) command.run(); });
  useEffect(() => {
    if (!id || !title) return;
    const mine = { id, title, key, main, run: () => run() };
    change([...list, mine]);
    return () => change(list.filter((one) => one !== mine));
  }, [id, title, key, main]);
  const [mac, own] = [useMac(), useSyncExternalStore(never, inWindow, () => false)];
  return command ? ariaKeys(keysOf(command, own), mac) : undefined;
}

const WRITTEN_IN = 'textarea, input:not([type="range"], [type="radio"], [type="checkbox"], [type="color"])';
/** Keys are for the text while they write here. */
const isText = (at: Element | null) => at instanceof HTMLElement && (at.matches(WRITTEN_IN) || at.isContentEditable);
/** What stands behind an open dialog waits until that is closed, for the mouse and so for a key. */
const dialog = () => document.querySelector("dialog:modal");

/** Run it as a press on its button would, and say whether it ran. `byKey`: the menu bar of the window got the keys, and when they write in a field, `press` has already left these to the text. */
export function runCommand(id: string, byKey = false) {
  const command = dialog() || (byKey && document.hasFocus() && isText(document.activeElement)) ? undefined : list.findLast((one) => one.id === id);
  command?.run();
  return Boolean(command);
}

/** In a form ⌘Return sends that form, so it means the same everywhere. In a field that belongs to no form, such as a search, it starts nothing. */
function press(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.isComposing) return;
  const at = event.target as HTMLElement;
  const form = at.closest("form") ?? dialog();
  const send = { id: "form", title: "", main: true, run: () => form!.querySelector<HTMLButtonElement>('[type="submit"]')?.click() };
  const command = commandFor(event, form ? [...list, send] : list, { inWindow: inWindow(), mac: isMac(), typing: isText(at) });
  if (!command || (command !== send && (dialog() || (command.main && event.key === "Enter" && at.matches(WRITTEN_IN))))) return;
  event.preventDefault();
  command.run();
}

/** Nothing of ours hears a key of a letter that is still being put together, or Return would send half a word and Escape would close the box. */
const leaveLetters = (event: KeyboardEvent) => { if (isForALetter(event)) event.stopPropagation(); };

/** The keys of every command, once for the whole app. */
export function useKeys() {
  useEffect(() => {
    addEventListener("keydown", leaveLetters, true);
    addEventListener("keydown", press);
    return () => {
      removeEventListener("keydown", leaveLetters, true);
      removeEventListener("keydown", press);
    };
  }, []);
}
