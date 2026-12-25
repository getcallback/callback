import Link from "next/link";
import { useState } from "react";
import { real } from "@/components/applications/job-part";
import { askAgent, useLooking } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Facts, Verdict } from "@/components/ui/facts";
import { Note } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { doing, some } from "./looking";
import { Sheet } from "./sheet";
import { Steps } from "./steps";
import { Title } from "./title";
import type { First, Look, Meeting } from "./types";

const ORDER = ["search", "choose", "read", "research", "found", "again", "prepare", "ready"];

/** Every line is a number or a name from the search itself. */
function stepsOf(look: Look) {
  const { stage, found, chosen, read, good, preparing } = look;
  const past = (name: string) => ORDER.indexOf(stage ?? "search") > ORDER.indexOf(name);
  const worth = good ? `${some(good, "looks", "look")} worth your time` : "none is worth your time so far";
  const steps: { words: React.ReactNode; done: boolean }[] = [{ words: past("search") ? `Found ${some(found, "opening", "openings")} by their title and place` : "Going through employers’ own job boards", done: past("search") }];
  if (past("search")) steps.push({ words: past("read") ? `Read ${some(read, "post", "posts")}: ${worth}` : stage === "choose" ? "Choosing the best of them to read" : `Reading the best ${chosen}: ${read} read${read ? `, ${worth}` : " so far"}`, done: past("read") });
  if (past("read")) steps.push({ words: past("again") ? "Checked the good ones against your limits and pay" : "Checking the good ones against your limits and pay", done: past("again") });
  if (past("again")) {
    const names = preparing.map(({ company }) => company);
    steps.push({ words: names.length ? <>Studying {names.join(" and ")}, and writing a CV, letter and answers for {names.length > 1 ? "each" : "it"}{preparing.map(({ company, step }) => step && <span key={company} className="mt-1 block text-sm text-quiet">{company}: {step}</span>)}</> : "Writing your CV for the best one", done: past("prepare") });
  }
  // The step I am on says what I am on at this moment. While I prepare a job, its own steps do.
  const now = !past("again") && doing(look);
  if (now) steps[steps.length - 1].words = <>{steps[steps.length - 1].words}<span aria-live="off" className="mt-1 block text-sm text-quiet">{now}</span></>;
  return steps;
}

/** The end of the first meeting: one real job, ready to apply to, or how far I am with it. */
export function FirstJob({ view: { first, nothing, look } }: { view: Meeting }) {
  const paper = first?.cv;
  return (
    <div className="page-edge page-top pb-24">
      <div className={cn("max-w-reading", paper && "lg:grid lg:max-w-page lg:grid-cols-aside lg:gap-12")}>
        <div className="min-w-0">{first ? <Job first={first} look={look} /> : nothing ? <Nothing look={look} /> : <Working look={look} />}</div>
        {paper && <Sheet src={paper} label={`Your CV for ${first.title} at ${first.company}`} className="max-lg:mt-10" />}
      </div>
    </div>
  );
}

/** What went wrong, and the one button that gets me going again. With nothing to try, their Claude account is used up. */
function Stopped({ message, again }: { message: string; again?: [kind: string, subject: string, label: string] }) {
  const [problem, setProblem] = useState<string | null>(null);
  return <Note kind={again ? "problem" : "plain"} title={problem ?? message} className="mt-6" action={again ? <Button size="sm" onClick={async () => setProblem(await askAgent(...again))}>Try again</Button> : <SwitchAccount />} />;
}

function Working({ look }: { look: Look }) {
  return (
    <>
      <Title>{look.stopped && !look.stopped.limit ? "I had to stop" : "I am getting your first job ready"}</Title>
      <Steps steps={stepsOf(look)} stopped={look.stopped !== null} />
      {look.best.length > 0 && (
        <section aria-labelledby="best-so-far" className="mt-10">
          <h2 id="best-so-far" className="text-sm font-semibold">The best so far</h2>
          <ul className="mt-3 space-y-3">
            {look.best.map(({ company, title }) => <li key={company + title} className="flex items-center gap-3"><Tile name={company} /><span className="min-w-0"><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-quiet">{company}</span></span></li>)}
          </ul>
        </section>
      )}
      {look.stopped ? <Stopped message={look.stopped.message} again={look.stopped.limit ? undefined : ["first", "first job", "Get your first job ready"]} />
        : <p className="mt-6 text-pretty text-quiet">This takes five to ten minutes. You can close this page and leave the computer on. I continue, and the job will be on Today.</p>}
    </>
  );
}

function Job({ first, look }: { first: First; look: Look }) {
  const { read, good: looked } = look;
  const looking = useLooking();
  const { id, ready, unfinished, n, company, title, place, pay, why, worry, url, study, cv, letter, doing, stopped, others } = first;
  const good = ready || unfinished;
  const done = Boolean(cv && letter);
  return (
    <>
      {good ? <p className="text-quiet">I read {some(read, "post", "posts")}. This is the one I would start with.</p> : (
        <>
          <Title>Nothing is good enough yet</Title>
          <p className="mt-3 max-w-sentence text-pretty text-quiet">{looked ? `I studied the best of the ${read} posts I read, and none is good enough.` : `I read ${some(read, "post", "posts")} and I would not send you to any of them.`} {looking && "I am looking further now, and what I find shows up in Jobs. "}This one came closest.</p>
        </>
      )}
      <div className={cn("flex items-start gap-4", good ? "mt-4" : "mt-6")}>
        <Tile name={company} className="size-14 rounded-2xl text-2xl" />
        <div className="min-w-0">
          {good ? <Title>{title}</Title> : <h2 className="text-pretty text-lg font-semibold">{title}</h2>}
          <p className="text-quiet">{company}</p>
        </div>
      </div>
      <Facts className="mt-6 sm:grid-cols-names" facts={[["Place", place || "Not stated"], ["Pay", pay]]} />
      <div className="mt-6 flex flex-wrap gap-2">
        {good && <Link href={n ? `/applications/${n}` : `/jobs?job=${id}`} className={buttonVariants({ variant: done ? "primary" : "secondary" })}>{done ? "Check it and apply" : n ? "Open the application" : "Open the job"}</Link>}
        {others.count > 0 ? <Link href={`/jobs?view=${others.view}`} className={buttonVariants({ variant: good ? "secondary" : "primary", className: good ? "max-md:bg-transparent max-md:px-2 max-md:text-link" : undefined })}>See {others.view === "best" ? good ? some(others.count, "other good job", "other good jobs") : `the ${some(others.count, "good job", "good jobs")} I found since` : `${others.count} more that ${others.count === 1 ? "comes" : "come"} close`}</Link> : !good && <Link href="/you#want" className={buttonVariants()}>Change what I look for</Link>}
      </div>
      {ready && <p className="mt-4 max-w-sentence text-pretty text-sm text-quiet">{study?.checked && `${real(study, url)} `}Nothing goes to {company} until you send it.</p>}
      <div className="mt-6"><Verdict good={good && why ? ["Why it fits you", why] : undefined} catch={worry ? [good ? "Why it may not fit" : "Why it does not fit", worry] : undefined} /></div>
      {good && <Papers first={first} />}
      {stopped && !doing && <Stopped message={stopped.message} again={stopped.limit ? undefined : ["prepare", id, `${company}: application`]} />}
    </>
  );
}

/** What they need to apply, each part ticked and open to read as soon as it is written. */
function Papers({ first: { n, company, cv, letter, answers, yours, doing } }: { first: First }) {
  const read = (part: string, say = "Read it") => <Link href={`/applications/${n}${part}`} className="link">{say}</Link>;
  const parts = [
    { done: Boolean(cv), words: cv ? <>Your CV, written for {company}. {read("/cv")}</> : doing ? "Writing your CV for this job" : "Your CV for this job, not written yet" },
    { done: letter, words: letter ? <>A letter. {read("#letter")}</> : doing ? "Writing a letter" : "A letter, not written yet" },
    { done: letter, words: answers ? <>{[answers > yours && `${some(answers - yours, "answer", "answers")} for the form`, yours > 0 && `${some(yours, "question", "questions")} only you can answer`].filter(Boolean).join(", and ")}. {read("#answers", yours ? "Answer them" : "Read them")}</> : letter ? "No questions on the form that need an answer from me" : doing ? "Writing the answers for the form" : "The answers for the form, not written yet" },
  ];
  return (
    <section aria-labelledby="papers">
      <h2 id="papers" className="mt-10 text-lg font-semibold">{cv && letter ? "Everything you need to apply" : doing ? "What I am writing for it" : "What it still needs"}</h2>
      <Steps steps={parts} stopped={!doing} className="mt-3" />
      {doing && <p className="mt-4 max-w-sentence text-pretty text-sm text-quiet">{cv && letter ? "I am reading your CV once more as the person who hires, so it can still change." : "The rest appears here as I finish it, in a few minutes. You can close this page, and it will be on Today."}</p>}
    </section>
  );
}

function Nothing({ look }: { look: Look }) {
  const looking = useLooking();
  return (
    <>
      <Title>I found nothing that fits yet</Title>
      <p className="mt-3 max-w-sentence text-pretty text-quiet">{look.found ? `I went through ${some(look.found, "opening", "openings")} and none fits what you told me.` : "None of the first boards I asked has an opening for this."} {looking && "I am going through more boards now, and what I find shows up in Jobs. "}If you add a place or a kind of work, I will find more.</p>
      <div className="mt-6 flex flex-wrap gap-2"><Link href="/you" className={buttonVariants()}>Change what I look for</Link><Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>Open Jobs</Link></div>
    </>
  );
}
