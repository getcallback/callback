import { useSyncExternalStore } from "react";

const never = () => () => {};

export const useWindows = () => useSyncExternalStore(never, () => /^Win/.test(navigator.platform), () => false);
/** Whether their keyboard has a ⌘ key. The server cannot know, so it draws Ctrl first. */
export const useMac = () => useSyncExternalStore(never, () => /Mac|iPhone|iPad/.test(navigator.platform), () => false);
