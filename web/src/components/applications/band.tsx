import { Takes } from "@/components/ui/takes";
import { send as post } from "@/components/you/post";
import { unnamed } from "@/lib/applications.mjs";

/** The one thing to do now, or that there is nothing to do. */
export function Band({ title, why, children }: { title: string; why?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="panel bg-canvas">
      <h2 className="text-balance text-xl font-semibold @reading:text-2xl">{unnamed(title)}</h2>
      {why && <div className="letters mt-3 text-pretty text-quiet">{why}</div>}
      {children && <div className="mt-6 space-y-6 empty:hidden">{children}</div>}
    </div>
  );
}

/** I am at it, and there is nothing for them to do. */
export const Busy = ({ title, seconds }: { title: string; seconds: number }) => <div role="status" data-wait><Band title={title} why={<p className="at-work"><Takes seconds={seconds} /> You can leave this page.</p>} /></div>;

export { onDay } from "@/lib/interviews/words.mjs";
export { atWords, callWords } from "@/lib/applications.mjs";

export const today = () => new Date().toLocaleDateString("en-CA");

/** Send a change, and say in words what went wrong. */
export const send = async (path: string, method: string, body?: object) => (await post(path, body, method)).error;
