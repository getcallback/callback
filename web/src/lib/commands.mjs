/**
 * What the keys, the menu bar of the Mac window and "Go to" need to know about a command. `use-command.ts` has the list itself.
 * A key is written "shift+mod+r": first shift, then alt, then mod, which is ⌘ on a Mac and Ctrl elsewhere, then the letter.
 */

/** @typedef {{ id: string, title: string, key?: string, main?: boolean }} Command */

/** Callback's own window says so at the end of its user agent. So the server knows it, and nothing of the menu is drawn first. @param {string | null | undefined} userAgent */
export const isWindow = (userAgent) => /\bCallbackWindow\/\d/.test(userAgent ?? "");

/** The main button has the same key everywhere. */
const MAIN = "mod+enter";
/** A browser has its own keys, and people know those. So only these are ours there. In the window the menu bar shows every key. */
const IN_A_BROWSER = [MAIN, "shift+mod+enter", "mod+z", "mod+k", "mod+/"];
/** These change the text while they write in it. */
const OF_THE_TEXT = ["mod+z", "mod+backspace"];

/** The keys of a command that work here. The window prints by itself. @param {Pick<Command, "key" | "main">} command @param {boolean} inWindow @returns {string[]} */
export const keysOf = ({ key, main }, inWindow) => [main ? MAIN : "", key ?? ""].filter((one) => one && (inWindow ? one !== "mod+p" : IN_A_BROWSER.includes(one)));

/**
 * The command that these keys are for. A dialog or a part that came last has its own main button, so the last one counts.
 * @template {Command} T
 * @param {Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">} event
 * @param {readonly T[]} commands
 * @param {{ inWindow: boolean, mac: boolean, typing: boolean }} where
 * @returns {T | undefined}
 */
export function commandFor(event, commands, { inWindow, mac, typing }) {
  const [mod, other] = mac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (!mod || other) return undefined;
  const key = [event.shiftKey && "shift", event.altKey && "alt", "mod", event.key.toLowerCase()].filter(Boolean).join("+");
  if (typing && OF_THE_TEXT.includes(key)) return undefined;
  return commands.findLast((command) => keysOf(command, inWindow).includes(key));
}

/** For `aria-keyshortcuts`. @param {readonly string[]} keys @param {boolean} mac */
export const ariaKeys = (keys, mac) => keys.map((key) => key.split("+").map((part) => (part === "mod" ? (mac ? "Meta" : "Control") : part.replace(/^./, (first) => first.toUpperCase()))).join("+")).join(" ") || undefined;
