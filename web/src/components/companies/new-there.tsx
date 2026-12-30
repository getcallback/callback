import { Source } from "@/components/ui/source";
import { cn } from "@/lib/cn";
import { mayMean, newThere, whenWords } from "@/lib/new-there.mjs";

/** What changed at an employer in the last half year, each with its day and its page. `write`: they could still write to somebody there. `hiring`: a job is open there. */
export function NewThere({ research, write, hiring, className }: { research: unknown; write: boolean; hiring: boolean; className?: string }) {
  const news = newThere(research);
  if (!news.length) return null;
  const means = write && mayMean(news, hiring);
  return (
    <section>
      <h3 className={cn("font-semibold", className)}>New there</h3>
      <ul role="list" className="rows text-sm">
        {news.map(({ fact, when, source }) => <li key={fact}>{fact}<span className="block text-quiet">{whenWords(when)}, from <Source href={source} /></span></li>)}
      </ul>
      {means && <p className="mt-2 text-pretty text-sm text-quiet">{means}</p>}
    </section>
  );
}
