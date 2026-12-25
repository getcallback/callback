import { dayWords } from "@/lib/interviews/words.mjs";
import { whyNotSaved } from "@/lib/stopped";

/** The one thing to do now, or that there is nothing to do. */
export function Band({ title, why, children }: { title: string; why?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="panel bg-canvas">
      <h2 className="text-balance text-xl font-semibold md:text-2xl">{title}</h2>
      {why && <div className="mt-3 max-w-reading text-pretty text-quiet">{why}</div>}
      {children && <div className="mt-6 space-y-6 empty:hidden">{children}</div>}
    </div>
  );
}

/** I am at it, and there is nothing for them to do. */
export const Busy = ({ title, takes }: { title: string; takes: string }) => <div role="status" data-wait><Band title={title} why={`It takes ${takes}. You can leave this page.`} /></div>;

/** "today", "tomorrow", "on Wed 6 Jan". */
export const onDay = (day: string) => {
  const words = dayWords(day);
  return /^(Today|Tomorrow|Yesterday)$/.test(words) ? words.toLowerCase() : `on ${words}`;
};

export { callWords, clock } from "@/lib/applications.mjs";

export const today = () => new Date().toLocaleDateString("en-CA");

/** Send a change, and say in words what went wrong. */
export async function send(path: string, method: string, body?: object): Promise<string | null> {
  const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return null;
  return whyNotSaved(res);
}
