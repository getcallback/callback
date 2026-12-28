import Link from "next/link";
import type { Application } from "@/lib/agent/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { pasteName, unnamed } from "@/lib/applications.mjs";
import { GREEN_MAIN, GREEN_QUIET } from "./moment";

const fullDay = (day: string) => new Date(`${day}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Right after they applied, on that visit only. `until`: the day I look at it again. `person`: who to write to there, while no note went to them. `next`: the application to go on with. */
export function SentPart({ company, seen, person, until, blank, next, saving, onUndo }: { company: string; /** I noticed it on their page. */ seen: boolean; person: Application["person"]; until: string | null; blank: number; next: { n: string; company: string; title: string } | null; saving: boolean; onUndo: () => void }) {
  return (
    <div role="status" className="panel moment bg-action text-action-ink">
      <h2 className="text-balance text-2xl font-semibold">{unnamed(`You applied to ${company}.`)}</h2>
      <p className="mt-3 max-w-sentence text-pretty opacity-85">{seen && "Their page thanked you, so I saved it. "}{person && `${person.written ? "I wrote a short note" : "I can write a short note"} to ${[person.name, person.title].filter(Boolean).join(", ")}. It helps most now, while your application is new.`}{!person && (until ? `Nothing to do until ${fullDay(until)}.` : "Nothing to do now. I will tell you when it is time to write.")} I cannot see your mail. When they write, paste it under &ldquo;{pasteName(company)}&rdquo;.</p>
      {blank > 0 && <p className="mt-3 max-w-sentence text-pretty opacity-85">{blank === 1 ? "One answer is" : `${blank} answers are`} blank here. If you wrote more on their form, <a href="#answers" className="font-medium underline underline-offset-4">add it</a>, so you have it for the interview.</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {person && <a href="#follow-up" className={buttonVariants({ className: `max-w-full ${GREEN_MAIN}` })}><span className="truncate">{person.written ? "Read your message and send it" : "See who it is"}</span></a>}
        <Link href={next ? `/applications/${next.n}` : "/"} className={buttonVariants({ variant: person ? "ghost" : "primary", className: `max-w-full ${person ? GREEN_QUIET : GREEN_MAIN}` })}><span className="truncate">{next ? `Next: ${next.company === "?" ? next.title : next.company}` : "Back to Today"}</span></Link>
        <Button variant="ghost" disabled={saving} onClick={onUndo} className={GREEN_QUIET}>Undo</Button>
      </div>
    </div>
  );
}
