import { forget } from "@/lib/ahead";
import { STOPPED } from "@/lib/stopped";

/** Send something to the app and get its answer, or an error sentence to show. `now`: nothing was saved, because the words are these since somebody changed them. `gone`: it is not there any more. `failed`: said when the answer does not say why. */
export async function send<T>(url: string, body?: unknown, method = "POST", failed = "That did not save. Try again."): Promise<{ data: T; error: null; now?: undefined; gone?: undefined } | { data: null; error: string; now?: string; gone?: boolean }> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, { method, cache: "no-store", body: form ? body : JSON.stringify(body), headers: form ? undefined : { "Content-Type": "application/json" } });
    const data = (await res.json().catch(() => null)) as (T & { error?: string; now?: string }) | null;
    return res.ok && data ? { data, error: null } : { data: null, error: data?.error ?? failed, now: data?.now, gone: res.status === 404 };
  } catch {
    return { data: null, error: STOPPED };
  } finally {
    if (method !== "GET") forget();
  }
}

/** What is being saved, by what it is about. */
const turns = new Map<string, Promise<unknown>>();
/** What that is once it is saved. `now`: what it is when nothing is being saved. */
export const settled = <T>(about: string, now: T) => (turns.get(about) as Promise<T> | undefined) ?? Promise.resolve(now);
/** One save after the other, so that the last thing they press is the one I keep. `save` gets what the one before it left, and `last`: whether they pressed nothing since. */
export function inTurn<T>(about: string, now: T, save: (was: T, last: () => boolean) => Promise<T>): Promise<T> {
  const turn: Promise<T> = settled(about, now).then((was) => save(was, () => turns.get(about) === turn)).finally(() => { if (turns.get(about) === turn) turns.delete(about); });
  turns.set(about, turn);
  return turn;
}
