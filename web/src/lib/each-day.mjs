import { askWhileSeen } from "./once.mjs";

/** A computer that wakes with the page in front may tell the page nothing, so it also looks at the clock this often. */
const LOOK_MS = 15_000;
const today = () => new Date().toDateString();

/**
 * For a page that can stay open for days. On each new day it is read again once, as soon as somebody can see it, and `here` says once that
 * somebody is at it. A page that only stands open is no visit: they come back to it, move or type.
 * @param {{ read: () => Promise<unknown>, here: () => void }} does When `read` fails, such as while the app starts again, it is tried again.
 * @param {Window} [win] for the tests
 * @returns {() => void} stops it
 */
export function eachDay({ read, here }, win = window) {
  let [shown, met] = [today(), ""];
  const turn = async () => {
    const before = shown;
    if (before === today()) return;
    shown = today();
    await read().catch(() => { shown = before; });
  };
  const seen = () => win.document.visibilityState === "visible";
  const meet = () => { if (seen() && met !== today()) { met = today(); here(); } };
  const back = () => { if (seen()) void turn(); meet(); };
  meet();
  const stop = askWhileSeen(turn, LOOK_MS, win.document);
  win.document.addEventListener("visibilitychange", back);
  win.addEventListener("focus", back);
  for (const sign of ["pointermove", "keydown"]) win.addEventListener(sign, meet);
  return () => {
    stop();
    win.document.removeEventListener("visibilitychange", back);
    win.removeEventListener("focus", back);
    for (const sign of ["pointermove", "keydown"]) win.removeEventListener(sign, meet);
  };
}
