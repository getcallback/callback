/** Every key of Callback in words, for the sheet with all of them and for the rows of "Go to". A key is written as in commands.mjs. */

/** @typedef {{ keys: string[], does: string, window?: true }} Line `window`: only the window of the Mac has it, because a browser has its own meaning for it. */
/** @typedef {{ id: string, title: string, lines: Line[] }} Part */

/** What a Mac writes on a key, and what to say for it. @type {Record<string, [sign: string, said: string]>} */
const ON_A_MAC = { mod: ["⌘", "Command"], alt: ["⌥", "Option"], ctrl: ["⌃", "Control"], shift: ["⇧", "Shift"], enter: ["Return", "Return"], backspace: ["⌫", "Delete"] };
/** @type {Record<string, [sign: string, said: string]>} */
const ELSEWHERE = { mod: ["Ctrl", "Control"], alt: ["Alt", "Alt"], ctrl: ["Ctrl", "Control"], shift: ["Shift", "Shift"], enter: ["Enter", "Enter"], backspace: ["Backspace", "Backspace"] };
/** @type {Record<string, [sign: string, said: string]>} */
const ON_BOTH = { up: ["↑", "Up"], down: ["↓", "Down"], left: ["←", "Left"], right: ["→", "Right"], pageup: ["Page Up", "Page Up"], pagedown: ["Page Down", "Page Down"], ",": [",", "comma"], ".": [".", "full stop"], "/": ["/", "slash"], "\\": ["\\", "backslash"], "[": ["[", "left bracket"], "]": ["]", "right bracket"] };
/** The order in which each computer writes them. */
const FIRST = { mac: ["ctrl", "alt", "shift", "mod"], other: ["mod", "ctrl", "alt", "shift"] };

/** "shift+mod+r" as this computer writes it in its own menus, and as words for a screen reader. @param {string} key @param {boolean} mac */
export function keyWords(key, mac) {
  const order = mac ? FIRST.mac : FIRST.other;
  const parts = key.split("+");
  const last = parts.pop() ?? "";
  const words = [...parts.sort((a, b) => order.indexOf(a) - order.indexOf(b)), last].map((part) => ON_BOTH[part] ?? (mac ? ON_A_MAC : ELSEWHERE)[part] ?? [part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1), part]);
  const signs = words.map(([sign]) => sign);
  const name = signs.pop() ?? "";
  return { shown: mac ? `${signs.join("")}${signs.length && name.length > 1 ? " " : ""}${name}` : [...signs, name].join("+"), said: words.map(([, said]) => said).join(" ") };
}

/** @type {Part} */
export const ANYWHERE = { id: "anywhere", title: "Everywhere", lines: [
  { keys: ["mod+k"], does: "Go to anything, or paste it" },
  { keys: ["mod+enter"], does: "Press the green button, or send what you wrote" },
  { keys: ["escape"], does: "Close what is open" },
  { keys: ["mod+1", "mod+6"], does: "Today, and so on to You", window: true },
  { keys: ["mod+,"], does: "Settings", window: true },
  { keys: ["mod+n"], does: "Add a job", window: true },
  { keys: ["mod+[", "mod+]"], does: "Back and forward", window: true },
  { keys: ["mod+f"], does: "Find on the page", window: true },
  { keys: ["mod+/"], does: "Show these keys" },
] };

/** @type {Part} */
export const LIST = { id: "list", title: "In a list", lines: [
  { keys: ["up", "down"], does: "The row above or below" },
  { keys: ["home", "end"], does: "The first or the last row" },
  { keys: ["letters"], does: "The next row whose name begins with them" },
  { keys: ["enter", "right"], does: "Go into what is open" },
  { keys: ["left", "escape"], does: "Go back to its row" },
  { keys: ["space"], does: "Read on in what is open" },
  { keys: ["alt+mod+f"], does: "Search this list", window: true },
  { keys: ["mod+backspace"], does: "Not for me", window: true },
  { keys: ["mod+z"], does: "Take back what you just did" },
] };

/** @type {Part} */
export const CV = { id: "cv", title: "On the page of your CV", lines: [
  { keys: ["mod+b", "mod+i", "mod+u"], does: "Bold, italic, underlined" },
  { keys: ["shift+mod+.", "shift+mod+,"], does: "Larger, smaller" },
  { keys: ["mod+\\"], does: "Plain again" },
  { keys: ["mod+k"], does: "Make the words you picked a link" },
  { keys: ["enter"], does: "A new line under this one" },
  { keys: ["alt+up", "alt+down"], does: "Move the line up or down" },
  { keys: ["pageup", "pagedown"], does: "Scroll the paper" },
  { keys: ["escape"], does: "From a line to what I say about it" },
  { keys: ["mod+z", "shift+mod+z"], does: "Undo, redo" },
  { keys: ["mod+s"], does: "Save" },
] };

/** @type {Part} */
export const PRACTICE = { id: "practice", title: "In practice", lines: [
  { keys: ["mod+enter"], does: "Send your answer" },
  { keys: ["alt+q"], does: "Hear the question again" },
] };

/** Which page each part is about. @type {[RegExp, Part][]} */
const ABOUT = [[/^\/(?:jobs|companies|interviews|applications(?:\/\d+)?)$/, LIST], [/^\/you\/cv$/, CV], [/^\/interviews\/./, PRACTICE]];

/**
 * All parts of the sheet, those of this page first. A key that a button of this page has says what that button says, and not a second time what it does elsewhere.
 * @param {string} path @param {Line[]} buttons what can be pressed on this page now @param {boolean} inWindow @returns {Part[]}
 */
export function keysHere(path, buttons, inWindow) {
  const always = ANYWHERE.lines.flatMap(({ keys }) => keys).filter((key) => key !== "mod+enter"); // which button that presses is another one on each page
  const here = buttons.map((line) => ({ ...line, keys: line.keys.filter((key) => !always.includes(key)) })).filter(({ keys }) => keys.length);
  const taken = here.flatMap(({ keys }) => keys);
  const [mine, rest] = [true, false].map((own) => ABOUT.filter(([page]) => page.test(path) === own).map(([, part]) => ({ ...part, lines: part.lines.filter(({ keys }) => !own || !keys.every((key) => taken.includes(key))) })));
  return [{ id: "here", title: "On this page now", lines: here }, ...mine, ANYWHERE, ...rest]
    .map((part) => ({ ...part, lines: part.lines.filter(({ window }) => inWindow || !window) })).filter(({ lines }) => lines.length);
}
