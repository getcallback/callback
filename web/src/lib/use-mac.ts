import { useSyncExternalStore } from "react";

const never = () => () => {};

/** Whether their keyboard has a ⌘ key. The server cannot know, so it draws Ctrl first. */
export const useMac = () => useSyncExternalStore(never, () => /Mac|iPhone|iPad/.test(navigator.platform), () => false);
