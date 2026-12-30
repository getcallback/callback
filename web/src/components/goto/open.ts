/** What they pasted or dropped. `more`: how many files came with this one. `placed`: they said what it is. */
export type Given = { text?: string; html?: string; file?: File; more?: number; placed?: () => void };
/** `typed`: a name to look for. */
export type Start = { typed?: string; given?: Given };

export const OPENS = "callback:goto";
/** Open "Go to" from anywhere, also with something in it already. */
export const openGoto = (start: Start = {}) => void dispatchEvent(new CustomEvent(OPENS, { detail: start }));

export const fromFiles = (files: ArrayLike<File>): Given => ({ file: files[0], more: files.length - 1 });

/** The keyboard goes to the box that has these words, once that is on the page, unless they have gone elsewhere by then. */
export function toBox(words: string) {
  const from = document.activeElement;
  let tries = 0;
  const timer = setInterval(() => {
    const box = [...document.querySelectorAll("textarea")].find((one) => one.value.includes(words) && one.checkVisibility());
    if (box) {
      box.focus();
      box.setSelectionRange(...[box.value.lastIndexOf(words), box.value.lastIndexOf(words)] as const);
    }
    if (box || ++tries > 50 || document.activeElement !== from) clearInterval(timer);
  }, 100);
}
