import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { GREEN_MAIN, GREEN_QUIET } from "./moment";

const fullDay = (day: string) => new Date(`${day}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Right after they applied, on that visit only. `until`: the day I look at it again. `next`: the application to go on with. */
export function SentPart({ company, seen, until, blank, next, saving, onUndo }: { company: string; /** I noticed it on their page. */ seen: boolean; until: string | null; blank: number; next: { n: string; company: string } | null; saving: boolean; onUndo: () => void }) {
  return (
    <div role="status" className="panel moment bg-action text-action-ink">
      <h2 className="text-balance text-2xl font-semibold">You applied to {company}.</h2>
      <p className="mt-3 max-w-sentence text-pretty opacity-85">{seen && "Their page thanked you, so I saved it. "}{until ? `Nothing to do until ${fullDay(until)}. If they do not answer by then, I will help you write a short note.` : "Nothing to do now. I will tell you when it is time to write."}</p>
      {blank > 0 && <p className="mt-3 max-w-sentence text-pretty opacity-85">{blank === 1 ? "One answer is" : `${blank} answers are`} still blank here. <a href="#answers" className="font-medium underline underline-offset-4">Add what you wrote on their form</a>, so you have it for the interview.</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Link href={next ? `/applications/${next.n}` : "/"} className={buttonVariants({ className: `max-w-full ${GREEN_MAIN}` })}><span className="truncate">{next ? `Next: ${next.company}` : "Back to Today"}</span></Link>
        <Button variant="ghost" disabled={saving} onClick={onUndo} className={GREEN_QUIET}>Undo</Button>
      </div>
    </div>
  );
}
