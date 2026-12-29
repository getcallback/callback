// Where the caret and what is picked stand on the page in the frame, counted in the characters of each line.

const isElement = (node: Node): node is HTMLElement => node.nodeType === 1; // `instanceof` is false for a node of the frame
/** The line that a spot on the page is in. */
export const lineOf = (node: Node | null | undefined) => (node ? (isElement(node) ? node : node.parentElement)?.closest<HTMLElement>("[data-path]") ?? null : null);
export const length = (el: Element) => el.textContent?.length ?? 0;

/** The rows of text in an element, as generate-pdf.mjs counts them. */
export function textLines(el: Element) {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  const texts = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const lines: { left: number; right: number; top: number; bottom: number; middle: number }[] = [];
  while (texts.nextNode()) {
    if (!texts.currentNode.textContent?.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    for (const { left, right, top, bottom, height } of range.getClientRects()) {
      if (right === left) continue;
      const middle = top + height / 2;
      const line = lines.find((l) => Math.abs(l.middle - middle) < height / 2);
      if (line) Object.assign(line, { left: Math.min(line.left, left), right: Math.max(line.right, right), top: Math.min(line.top, top), bottom: Math.max(line.bottom, bottom) });
      else lines.push({ left, right, top, bottom, middle });
    }
  }
  return lines;
}

function upTo(el: Element, node: Node, offset: number) {
  const before = el.ownerDocument.createRange();
  before.selectNodeContents(el);
  before.setEnd(node, offset);
  return before.toString().length;
}

export function caretIn(el: HTMLElement) {
  const selection = el.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  return { start: upTo(el, range.startContainer, range.startOffset), end: upTo(el, range.endContainer, range.endOffset), range };
}

export type Part = { path: string; start: number; end: number };
/** What is picked, line by line. The caret alone is one part with no width. */
export function pickedIn(doc: Document): Part[] {
  const selection = doc.getSelection();
  if (!selection?.rangeCount) return [];
  const range = selection.getRangeAt(0);
  const one = lineOf(range.startContainer);
  const lines = one?.contains(range.endContainer) ? [one] : [...doc.querySelectorAll<HTMLElement>("[data-path]")].filter((el) => range.intersectsNode(el));
  return lines.map((el) => ({
    path: el.dataset.path!,
    start: el.contains(range.startContainer) ? upTo(el, range.startContainer, range.startOffset) : 0,
    end: el.contains(range.endContainer) ? upTo(el, range.endContainer, range.endOffset) : length(el),
  }));
}

function point(el: HTMLElement, at: number): [Node, number] {
  const texts = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = at;
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    if (left <= node.length) return [node, left];
    left -= node.length;
  }
  return [el, el.childNodes.length];
}

export function select(el: HTMLElement, start: number, end = start) {
  const selection = el.ownerDocument.getSelection();
  if (el.ownerDocument.activeElement !== el) {
    selection?.removeAllRanges(); // or the browser brings all that was picked on the screen, and the page jumps
    el.focus();
  }
  selection?.setBaseAndExtent(...point(el, start), ...point(el, end));
}

/** Pick from a spot in one line to a spot in another. Both have to stand in one place that can be edited. */
export const selectAcross = (from: HTMLElement, start: number, to: HTMLElement, end: number) => from.ownerDocument.getSelection()?.setBaseAndExtent(...point(from, start), ...point(to, end));

/** The spot under the pointer. */
export function spotAt(doc: Document, x: number, y: number): [Node, number] | null {
  const at = doc.caretPositionFromPoint?.(x, y);
  if (at) return [at.offsetNode, at.offset];
  const range = doc.caretRangeFromPoint?.(x, y); // Safari, and the window on a Mac
  return range ? [range.startContainer, range.startOffset] : null;
}
