import { useSyncExternalStore } from "react";

const never = () => () => {};

export const useWindows = () => useSyncExternalStore(never, () => /^Win/.test(navigator.platform), () => false);
/** Whether their keyboard has a ⌘ key. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
/** The same while drawing. The server cannot know, so it draws Ctrl first. */
export const useMac = () => useSyncExternalStore(never, isMac, () => false);
