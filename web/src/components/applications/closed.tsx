"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import type { Application, Kit, Person } from "@/lib/agent/types";
import { endedLate, pasteName, theirNo, toWhom } from "@/lib/applications.mjs";
import { Band, send } from "./band";
import { Send, SentToday, unsent, Write } from "./message";

/** What the user can say about how it ended. `stage` is my guess at how far it got. `theirs`: the reason I read in their message. `after`: what a no does and does not mean, and who is still in play. */
export type Ending = { reasons: string[]; stages: string[]; stage: string; theirs: string | null; after: string; left: string };

/** An application that is over: why, in one tap, and what to do with it. */
export function Closed({ application, kit, people, ending, saving, onBack }: { application: Application; kit: Kit | null; people: Person[]; ending: Ending | null; saving: boolean; /** They want one back that was not for them. */ onBack: () => void }) {
  const { n, status, company, no_answer: silent, put_aside: aside } = application;
  const router = useRouter();
  const kept = kit?.outcome && ending?.reasons.includes(kit.outcome.reason) ? kit.outcome : null;
  const [changing, setChanging] = useState(false);
  const [stage, setStage] = useState(kept?.stage ?? ending?.stage ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const no = status === "Rejected";
  const last = theirNo(kit);
  const said = last?.ended?.quote ?? last?.quote ?? null;
  if (!ending) return status === "Evaluated"
    ? <Band title="This job has closed." why="It closed before you applied. What I wrote stays here in case it opens again." />
    : <Band title="You said this one is not for you."><Button variant="secondary" disabled={saving} onClick={onBack}>Bring it back</Button></Band>;
  const keep = async (reason: string) => {
    const wrong = (await send(`/api/applications/${n}/outcome`, "POST", { reason, stage: no ? stage : null, said })) ?? (await askAgent("outcome", n, `${company}: save how it ended`));
    setProblem(wrong);
    if (wrong) return;
    setChanging(false);
    router.refresh();
  };
  const draft = unsent(kit, application);
  // A question can come with the no, or after a goodbye. What I wrote back is newer than their message.
  const reply = draft?.purpose === "reply" && draft.at > (kit?.replies?.[0]?.at ?? "") && (no || kit?.messages?.some(({ purpose }) => purpose === "withdraw"));
  // Theirs to open or to leave. Nothing asks for it, here or on Today.
  const thanks = !reply && !endedLate(status, stage) ? null
    : draft && (reply || draft.purpose === "after_no") ? <Send key={draft.at} application={application} replies={kit?.replies} message={draft} people={people} main={false} />
    : kit?.messages?.some(({ purpose }) => purpose === "after_no") ? <SentToday application={application} />
    : <details><summary className="text-sm font-medium">Thank them and stay in touch, if you like</summary><div className="mt-4"><Write n={n} company={company} purpose="after_no" first={toWhom(kit, "after_no", application.sent.length)} people={people} received={kit?.replies?.find((reply) => reply.kind === "rejection")?.text} main={false} /></div></details>;
  const title = no ? `${company} said no.` : silent ? `${company} did not answer.` : "You closed this one.";
  if (kept && !changing) return (
    <Band title={title} why={silent ? `${aside ? "I put it aside after a month without a word. Many companies never answer, so it says little about you." : "I have kept what you sent."} If they write, paste it under “${pasteName(company)}”, and it comes back by itself.` : <>Your reason: {(/^I /.test(kept.reason) ? "I" : kept.reason[0].toLowerCase()) + kept.reason.slice(1)}. {no && kept.stage && `It ended ${kept.stage === ending.stages[0] ? "before any call" : `after ${kept.stage.toLowerCase()}`}. `}{no && kept.reason !== ending.reasons[0] ? "We will work on that when you practise." : "I have kept what you sent."}</>}>
      <div className="flex flex-wrap items-center gap-2">
        {no && kept.stage !== ending.stages[0] ? <Link href={`/interviews?open=real&job=${n}`} className={buttonVariants()}>Go over what they asked</Link> : !/^I (?:took another|stayed in my) job$/.test(kept.reason) && <Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>See your best jobs</Link>}
        <Button variant="ghost" onClick={() => setChanging(true)}>Change the reason</Button>
      </div>
      {thanks}
    </Band>
  );
  const why = <div role="group" aria-label="Why it ended" className="flex flex-wrap gap-2">{ending.reasons.map((reason) => <Button key={reason} variant="secondary" className="aria-pressed:bg-wash aria-pressed:text-link" aria-pressed={reason === (kept?.reason ?? ending.theirs)} onClick={() => keep(reason)}>{reason}</Button>)}</div>;
  return (
    <Band title={title} why={no ? `${ending.after} ${reply ? `${company} asked you something, and your reply is ready.` : ending.left}` : "Tell me why, and I will look for better ones."}>
      {said && <blockquote className="text-sm text-quiet">{last?.call ? "From your notes:" : "They wrote"} &ldquo;{said}&rdquo;</blockquote>}
      {no ? (
        <details open={changing}>
          <summary className="text-sm font-medium">{ending.theirs && !kept ? `I read the reason as “${ending.theirs}”, and we will work on it when you practise. Change it` : "If you know why, tell me and we will practise it"}</summary>
          <label className="my-4 flex flex-wrap items-center gap-x-2 text-sm">You reached<Filter wide value={stage} onChange={(e) => setStage(e.target.value)}>{ending.stages.map((name) => <option key={name}>{name}</option>)}</Filter></label>
          {why}
        </details>
      ) : why}
      {thanks}
      {problem && <Note kind="problem" title={problem} />}
      {no && !changing && <Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>See your best jobs</Link>}
    </Band>
  );
}
