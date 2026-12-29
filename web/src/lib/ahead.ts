import { STOPPED } from "@/lib/stopped";

/** An answer asked for before it was needed is good for this long. */
const FRESH_MS = 10_000;
/** How many of the last answers stay, so that what they open again is there at once. */
const MOST = 100;
const last = new Map<string, { answer: unknown; saves: number }>();
let coming = new Map<string, { answer: Promise<unknown>; at: number }>();
/** Grows with everything they save, because an answer from before it can be wrong. */
let saves = 0;

async function ask(url: string) {
  const before = saves;
  const res = await fetch(url, { cache: "no-store" }).catch(() => { throw new Error(STOPPED); });
  const answer = await res.json().catch(() => null);
  if (!res.ok || !answer) throw new Error(answer?.error);
  if (before !== saves) return answer;
  last.delete(url);
  last.set(url, { answer, saves });
  if (last.size > MOST) last.delete(last.keys().next().value!);
  return answer;
}

/** They are about to open this: their finger is down on its row, or its row is beside the one that is open. */
export function readAhead(url: string) {
  if (performance.now() - (coming.get(url)?.at ?? -Infinity) < FRESH_MS) return;
  const answer = ask(url);
  answer.catch(() => {}); // whoever needs it asks again
  coming.set(url, { answer, at: performance.now() });
}

/** What was read ahead, once, or a new answer. Throws a sentence to show, or an empty one. */
export async function read<T>(url: string): Promise<T> {
  const early = coming.get(url);
  coming.delete(url);
  return ((early && performance.now() - early.at < FRESH_MS && (await early.answer.catch(() => null))) || (await ask(url))) as T;
}

/** The last answer, to show until the new one is here. `old`: also one from before they saved something. What keeps the first answer it gets must not start from this. */
export function known<T>(url: string, old = false) {
  const one = last.get(url);
  return one && (old || one.saves === saves) ? (one.answer as T) : null;
}

/** Something was saved, so what was read before it can be wrong. */
export function forget() {
  saves += 1;
  coming = new Map();
}
