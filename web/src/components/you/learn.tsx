"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { askAgent, useNewer, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Fit } from "@/components/ui/fit";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { longDay } from "@/lib/interviews/words.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import type { Gap, Gaps, LearningPlan } from "@/lib/you/types";
import { Add } from "./add";

const JOBS_SHOWN = 4;
const count = (n: number) => `${n} ${n === 1 ? "job" : "jobs"}`;

/** The few skills that would help with the most jobs, each with one free course and one small thing to build. */
export function Learn({ at, gaps: { gaps, jobs }, plan }: { at: string; gaps: Gaps; plan: LearningPlan | null }) {
  const [problem, setProblem] = useState<string | null>(null);
  const work = useWorkItem("skills", "all");
  const busy = work?.status === "queued" || work?.status === "running";
  useNewer(at, work);

  const asked = gaps.some((gap) => gap.jobs.length > 0);
  const one = gaps.length === 1;
  const adviceFor = (gap: Gap) => plan?.plan.find((entry) => entry.skill === gap.skill);
  const planned = gaps.every((gap) => adviceFor(gap)?.course !== undefined);
  const failed = problem ?? (work?.status === "failed" ? work.error : work?.status === "waiting" ? `${work.error} I will continue ${whenBack(work.error)}.` : null);
  const look = async () => setProblem(await askAgent("skills", "all", "What to learn next"));
  return (
    <div className="max-w-reading">
      <p>{[asked && `The ${count(jobs)} that fit you ask for ${one ? "this" : "these"} most`, gaps.some((gap) => gap.no) && `${asked ? "a" : "A"} company named ${one ? "it" : "them"} when it said no`].filter(Boolean).join(", or ")}. Nothing on your CV shows {one ? "it" : "them"} in use yet.</p>
      <div className="mt-3 divide-y divide-line border-b border-line">
        {gaps.map((gap, i) => <Skill key={gap.skill} gap={gap} advice={adviceFor(gap)} open={planned && i === 0} />)}
      </div>
      {failed && !busy && <Note kind="problem" title={failed} className="mt-4" action={work?.status === "waiting" && <SwitchAccount />} />}
      {busy ? <p data-said data-wait className="at-work mt-4 text-sm text-quiet">{work?.step ?? "Starting"}. This takes a few minutes, and you can leave the page.</p>
        : planned ? <p className="mt-4 text-sm text-quiet">{gaps.some((gap) => adviceFor(gap)?.course) ? `I opened each course on ${longDay(plan!.at)} to check that it is there.` : "I found no free course I could open."} <Press type="button" onClick={look} className="link">Look again</Press></p>
          : <Button variant="secondary" className="mt-4" onClick={look}>Find a free course and a project for each</Button>}
    </div>
  );
}

function Skill({ gap: { skill, jobs, no }, advice, open }: { gap: Gap; advice?: LearningPlan["plan"][number]; open: boolean }) {
  const [all, setAll] = useState(false);
  const [built, setBuilt] = useState(false);
  const course = advice?.course;
  const steps: [string, React.ReactNode][] = !advice ? [] : !advice.worth_it ? [["My advice", "Skip this one. Use your time for the others."], ["If they ask about it", advice.proof]] : [
    ["Learn it", course ? <><a href={course.url} target="_blank" rel="noreferrer" className="link">{course.title} <ArrowUpRight aria-hidden className="inline size-4" /></a> <span className="text-quiet">by {course.by}, free.</span> {course.after}</> : advice.first_step],
    ...(advice.at_work ? [["Try it at work first", `${advice.at_work} Ask for permission before you start, and keep your employer\u2019s data at work.`] as [string, React.ReactNode]] : []),
    [advice.at_work ? "Or build this on your own" : "Build this", advice.project],
    ["When they ask", advice.proof],
  ];
  return (
    <details open={open}>
      <summary className="flex flex-wrap items-baseline justify-between gap-x-6 py-3 font-semibold">{skill} <span className="text-sm font-normal text-quiet">{[no && "Named in a no", jobs.length > 0 && count(jobs.length)].filter(Boolean).join(", ")}</span></summary>
      <div className="pb-6 pl-5">
        {no && <p className="break-words"><Link href={`/applications/${Number(no.n)}`} className="link">{no.company}</Link> said no and wrote: “{no.words}”.</p>}
        {advice && <p className={no ? "mt-3 text-quiet" : "text-quiet"}>{advice.why}</p>}
        {steps.length > 0 && <dl className="mt-4 space-y-4">{steps.map(([name, words]) => <div key={name}><dt className="text-sm font-semibold">{name}</dt><dd className="break-words">{words}</dd></div>)}</dl>}
        {advice?.worth_it && advice.line && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold">Then your CV can say</h3>
            <p className="break-words">{advice.line.replaceAll("**", "")}</p>
            {built ? <div className="mt-4"><Add start={{ skill, line: advice.line.replaceAll("**", "") }} /></div> : <Button variant="secondary" className="mt-3" aria-label={`I built this: ${skill}`} onClick={() => setBuilt(true)}>I built this</Button>}
          </div>
        )}
        {jobs.length > 0 && <h3 className={advice || no ? "mt-6 text-sm font-semibold" : "sr-only"}>Jobs that ask for it</h3>}
        <ul role="list" className="-mx-3 mt-1">
          {(all ? jobs : jobs.slice(0, JOBS_SHOWN)).map((job) => (
            <li key={job.id}><Link href={`/jobs?job=${job.id}`} className="row grid min-h-11 grid-cols-ends items-center gap-x-6 text-sm"><span className="font-medium">{job.title}, {job.company}</span><Fit score={job.score} /></Link></li>
          ))}
        </ul>
        {jobs.length > JOBS_SHOWN && !all && <Button variant="ghost" className="-ml-4 mt-1" onClick={() => setAll(true)}>Show all {jobs.length}</Button>}
      </div>
    </details>
  );
}
