import { STOPPED } from "@/lib/stopped";

/** Send one change and get the answer, or an error sentence to show. `now`: nothing was saved, because the words are these since somebody changed them. */
export async function send<T>(url: string, body: unknown, method = "POST"): Promise<{ data: T; error?: undefined; now?: undefined } | { data?: undefined; error: string; now?: string }> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, { method, body: form ? body : JSON.stringify(body), headers: form ? undefined : { "Content-Type": "application/json" } });
    const data = (await res.json().catch(() => null)) as (T & { error?: string; now?: string }) | null;
    return res.ok && data ? { data } : { error: data?.error ?? "That did not save. Try again.", now: data?.now };
  } catch {
    return { error: STOPPED };
  }
}
