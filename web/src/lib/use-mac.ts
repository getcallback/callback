import { useSyncExternalStore } from "react";
import { letterOn } from "./commands.mjs";

const never = () => () => {};

export const useWindows = () => useSyncExternalStore(never, () => /^Win/.test(navigator.platform), () => false);
/** Whether their keyboard has a ⌘ key. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
/** The same while drawing. The server cannot know, so it draws Ctrl first. */
export const useMac = () => useSyncExternalStore(never, isMac, () => false);

/** ⌘S, or Ctrl S without a ⌘ key, for whoever is used to it from Word and Pages. A browser would offer to save its page. */
export function onSaveKey(event: React.KeyboardEvent, save: () => unknown) {
  if (letterOn(event) !== "s" || event.shiftKey || event.altKey || !(isMac() ? event.metaKey : event.ctrlKey)) return;
  event.preventDefault();
  void save();
}
