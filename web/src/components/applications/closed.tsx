"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import type { Application, Kit } from "@/lib/agent/types";
import { Band, send } from "./band";

/** What the user can say about how it ended. `stage` is my guess at how far it got. `after`: what a no does and does not mean, and who is still in play. */
export type Ending = { reasons: string[]; stages: string[]; stage: string; after: string };

/** An application that is over: why, in one tap, and what to do with it. */
export function Closed({ application, kit, ending }: { application: Application; kit: Kit | null; ending: Ending | null }) {
  const { n, status, company, no_answer: silent, put_aside: aside } = application;
  const router = useRouter();
  const kept = kit?.outcome && ending?.reasons.includes(kit.outcome.reason) ? kit.outcome : null;
  const [changing, setChanging] = useState(false);
  const [stage, setStage] = useState(kept?.stage ?? ending?.stage ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const no = status === "Rejected";
  const said = kit?.replies?.find((reply) => reply.kind === "rejection")?.quote ?? null;
  if (!ending) return status === "Evaluated"
    ? <Band title="This job has closed." why="They stopped taking applications before you sent yours. What I wrote stays here in case it opens again." />
    : <Band title="You said this one is not for you." why="Change the status above if you want it back." />;
  const keep = async (reason: string) => {
    const wrong = (await send(`/api/applications/${n}/outcome`, "POST", { reason, stage: no ? stage : null, said })) ?? (await askAgent("outcome", n, `${company}: save how it ended`));
    setProblem(wrong);
    if (wrong) return;
    setChanging(false);
    router.refresh();
  };
  const title = no ? `${company} said no.` : silent ? `${company} did not answer.` : "You closed this one.";
  if (kept && !changing) return (
    <Band title={title} why={silent ? `${aside ? "I put it aside after a month without a word." : "I have kept what you sent."} If they write, paste it under “${company} wrote to me”, and it comes back by itself.` : <>Your reason: {(/^I /.test(kept.reason) ? "I" : kept.reason[0].toLowerCase()) + kept.reason.slice(1)}. {no && kept.stage && `It ended ${kept.stage === ending.stages[0] ? "before any call" : `after ${kept.stage.toLowerCase()}`}. `}{no && kept.reason !== ending.reasons[0] ? "We will work on that when you practise." : "I have kept what you sent."}</>}>
      <div className="flex flex-wrap items-center gap-2">
        {no && kept.stage !== ending.stages[0] ? <Link href={`/interviews?open=real&job=${n}`} className={buttonVariants()}>Go over what they asked</Link> : kept.reason !== "I took another job" && <Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>See your best jobs</Link>}
        <Button variant="ghost" onClick={() => setChanging(true)}>Change</Button>
      </div>
    </Band>
  );
  const why = <div role="group" aria-label="Why it ended" className="flex flex-wrap gap-2">{ending.reasons.map((reason) => <Button key={reason} variant="secondary" aria-pressed={reason === kept?.reason} onClick={() => keep(reason)}>{reason}</Button>)}</div>;
  return (
    <Band title={title} why={no ? `${ending.after} You have nothing to do here.` : "Tell me why, and I will look for better ones."}>
      {said && <blockquote className="max-w-reading text-sm text-quiet">They wrote &ldquo;{said}&rdquo;</blockquote>}
      {no ? (
        <details open={changing}>
          <summary className="text-sm font-medium">If you know why, tell me and we will practise it</summary>
          <label className="my-4 flex flex-wrap items-center gap-x-2 text-sm">You reached<Filter wide value={stage} onChange={(e) => setStage(e.target.value)}>{ending.stages.map((name) => <option key={name}>{name}</option>)}</Filter></label>
          {why}
        </details>
      ) : why}
      {problem && <Note kind="problem" title={problem} />}
      {no && !changing && <Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>See your best jobs</Link>}
    </Band>
  );
}
