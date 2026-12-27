import { Takes } from "@/components/ui/takes";
import { send as post } from "@/components/you/post";
import { unnamed } from "@/lib/applications.mjs";
import { dayWords } from "@/lib/interviews/words.mjs";

/** The one thing to do now, or that there is nothing to do. */
export function Band({ title, why, children }: { title: string; why?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="panel bg-canvas">
      <h2 className="text-balance text-xl font-semibold md:text-2xl">{unnamed(title)}</h2>
      {why && <div className="mt-3 max-w-reading text-pretty text-quiet">{why}</div>}
      {children && <div className="mt-6 space-y-6 empty:hidden">{children}</div>}
    </div>
  );
}

/** I am at it, and there is nothing for them to do. */
export const Busy = ({ title, seconds }: { title: string; seconds: number }) => <div role="status" data-wait><Band title={title} why={<><Takes seconds={seconds} /> You can leave this page.</>} /></div>;

/** "today", "tomorrow", "on Wed 6 Jan". */
export const onDay = (day: string) => {
  const words = dayWords(day);
  return /^(Today|Tomorrow|Yesterday)$/.test(words) ? words.toLowerCase() : `on ${words}`;
};

export { atWords, callWords } from "@/lib/applications.mjs";

export const today = () => new Date().toLocaleDateString("en-CA");

/** Send a change, and say in words what went wrong. */
export const send = async (path: string, method: string, body?: object) => (await post(path, body, method)).error;
