import { besideList, opened, partNamed } from "./opened.mjs";

/** What stands where a part of the page is still on its way. */
const COMING = '[aria-label^="Loading"], .skeleton';
const HEADINGS = "h1, h2, h3";
const SAID = "[data-said]";
const SAY = "callback:say";
/** Long enough for the page to put the keyboard somewhere itself. */
const SETTLE_MS = 50;

const shows = (el: Element) => el.isConnected && el.checkVisibility();
/** Also what was hidden just now: the browser takes the focus from it only with the next picture. */
export const nowhere = () => !document.activeElement || document.activeElement === document.body || !shows(document.activeElement);

/** Where a page begins: the part their link names, or what it opened beside a list, or the title. */
function startOf(page: HTMLElement) {
  const part = document.getElementById(partNamed(window.location.hash));
  const start = (part && part.querySelector<HTMLElement>("summary, h2, h3")) || ((opened(window.location.search) || besideList(window.location.pathname)) && page.querySelector<HTMLElement>("h2[tabindex]")) || page.querySelector<HTMLElement>("h1");
  return start?.closest(COMING) ? null : start;
}

/** The heading of what came in this place, or the one the place stands under. Null while something is still on its way there. `fresh`: what came since. */
function headingAt(page: HTMLElement, { parent, before }: Gap, fresh: WeakSet<Node>) {
  const next = before ? before.nextElementSibling : parent.firstElementChild;
  const came = next && fresh.has(next) ? next : null;
  if (came?.matches(COMING) || came?.querySelector(COMING)) return null;
  const all = [...page.querySelectorAll<HTMLElement>(HEADINGS)].filter(shows);
  const above = Node.DOCUMENT_POSITION_PRECEDING | (before ? Node.DOCUMENT_POSITION_CONTAINED_BY : 0);
  return all.find((heading) => came?.contains(heading)) ?? all.findLast((heading) => (before ?? parent).compareDocumentPosition(heading) & above) ?? all[0] ?? null;
}

/** Something that went from the page: what it was in, and what stands before it. */
type Gap = { parent: Element; before: Element | null };
function gapOf({ target, previousSibling }: MutationRecord): Gap {
  let before = previousSibling;
  while (before && !(before instanceof Element)) before = before.previousSibling;
  return { parent: target as Element, before };
}

function goTo(heading: HTMLElement) {
  if (heading.tagName !== "SUMMARY") heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

/** The notes in what came or went. */
const notes = (all: Element[]) => all.flatMap((el) => [...(el.matches(SAID) ? [el as HTMLElement] : []), ...el.querySelectorAll<HTMLElement>(SAID)]);

/**
 * When what they pressed goes away, the keyboard and a screen reader would be on nothing. So they go on from the heading of what
 * came instead, here or on the next page, and hear it once. What takes the focus by itself keeps it, and so does a button that is still there.
 * Elsewhere, such as on the menu, they stay and hear the heading: on another page, or when something that says I am at it goes
 * away (`data-wait`). On the button that asked for it, which is grey by then, they go there.
 * A note that comes with its words in it (`data-said`) is said here: many screen readers hear only what changes in a region that was there before.
 */
export function keepFocus() {
  let on: HTMLElement | null = null;
  let path = window.location.pathname;
  let arriving = false;
  let gap: Gap | null = null;
  let waited: Gap | null = null;
  let fresh = new WeakSet<Node>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let byHand = false;
  const hand = ({ type }: Event) => { byHand = type === "pointerdown"; };
  const took = () => {
    if (nowhere()) return;
    on = document.activeElement as HTMLElement;
    // Who came with the mouse sees no mark beside the heading. The browser would draw it at the next key, also when that only scrolls.
    if (on.matches(HEADINGS)) on.toggleAttribute("data-by-hand", byHand);
    gap = null;
    fresh = new WeakSet();
  };
  // They pressed beside everything. The part they were in can go without a word.
  const left = () => setTimeout(() => { if (on && nowhere() && shows(on)) on = null; });
  const goOn = () => {
    timer = undefined;
    const page = gap?.parent.closest<HTMLElement>("dialog") ?? document.getElementById("main-content");
    if (!page) return;
    const lost = on !== null && nowhere();
    if (arriving && !lost) {
      const start = startOf(page);
      if (start && start !== document.activeElement) say(start.innerText);
      arriving = start === null;
      return;
    }
    if (!lost) {
      const result = waited?.parent.isConnected && headingAt(page, waited, fresh);
      if (result && document.activeElement!.matches('[aria-disabled="true"]')) goTo(result);
      else if (result) say(result.innerText);
      if (result !== null) waited = null;
      return;
    }
    waited = null;
    const moved = arriving || !gap?.parent.isConnected || (gap.before && !gap.before.isConnected);
    const start = moved ? startOf(page) : headingAt(page, gap!, fresh);
    if (!start) return;
    arriving = false;
    goTo(start);
  };
  const changes = new MutationObserver((all) => {
    const [went, came] = [all.flatMap(({ removedNodes }) => [...removedNodes]), all.flatMap(({ addedNodes }) => [...addedNodes])].map((nodes) => nodes.filter((node) => node instanceof Element));
    for (const node of came) fresh.add(node);
    for (const { type, target } of all) if (type === "attributes") fresh.add(target);
    // What a page or a part of it brings when it opens is read in its own place, and so is what only moved.
    if (!went.some((node) => node.matches(COMING) || node.querySelector(COMING) || node.querySelector("h1"))) {
      const before = new Set(notes(went).map((note) => note.textContent));
      for (const note of notes(came)) if (note.isConnected && !before.has(note.textContent) && (nowhere() || !document.activeElement!.contains(note))) say(note.innerText);
    }
    for (const change of all) for (const node of change.removedNodes) if (node instanceof Element && node.matches("[data-wait]")) waited = gapOf(change);
    if (path !== window.location.pathname) [path, arriving, waited] = [window.location.pathname, true, null];
    if (waited || arriving) timer ??= setTimeout(goOn, SETTLE_MS);
    if (!on || !nowhere() || shows(on)) return;
    for (const change of all) if ([...change.removedNodes].some((node) => node.contains(on))) gap = gapOf(change);
    const hidden = on.isConnected && on.closest("[hidden]");
    if (hidden) gap = { parent: hidden.parentElement!, before: hidden.previousElementSibling };
    timer ??= setTimeout(goOn, SETTLE_MS);
  });
  document.addEventListener("pointerdown", hand, true);
  document.addEventListener("keydown", hand, true);
  document.addEventListener("focusin", took);
  document.addEventListener("focusout", left);
  changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  return () => {
    clearTimeout(timer);
    document.removeEventListener("pointerdown", hand, true);
    document.removeEventListener("keydown", hand, true);
    document.removeEventListener("focusin", took);
    document.removeEventListener("focusout", left);
    changes.disconnect();
  };
}

/** Say this once to a screen reader, wherever they are on the page. */
export const say = (words: string) => void window.dispatchEvent(new CustomEvent(SAY, { detail: words }));

/** Hear what `say` says. */
export function onSay(hear: (words: string) => void) {
  const heard = (event: Event) => hear((event as CustomEvent<string>).detail);
  window.addEventListener(SAY, heard);
  return () => window.removeEventListener(SAY, heard);
}
