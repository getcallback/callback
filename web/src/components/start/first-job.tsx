import Link from "next/link";
import { useEffect, useState } from "react";
import { real } from "@/components/applications/job-part";
import { askAgent, useLooking } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Facts, Verdict } from "@/components/ui/facts";
import { Note } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { unnamed } from "@/lib/applications.mjs";
import { draftKey } from "@/lib/use-draft";
import { doing, kept, some } from "./looking";
import { Quick } from "./quick";
import { Sheet } from "./sheet";
import { Steps } from "./steps";
import { Title } from "./title";
import type { First, Look, Meeting } from "./types";

const ORDER = ["search", "choose", "read", "research", "found", "again", "prepare", "ready"];

/** Every line is a number or a name from the search itself. */
function stepsOf(look: Look) {
  const { stage, found, chosen, read, good, preparing, stopped } = look;
  const past = (name: string) => ORDER.indexOf(stage ?? "search") > ORDER.indexOf(name);
  const worth = good && `${some(good, "looks", "look")} worth your time`;
  const steps: { words: React.ReactNode; done: boolean }[] = [{ words: past("search") ? `Found ${some(found, "opening", "openings")} by their title and place` : "Going through employers’ own job boards", done: past("search") }];
  if (past("search")) steps.push({ words: past("read") ? `Read ${some(read, "post", "posts")}: ${worth || "none fits you well yet"}` : stage === "choose" ? "Choosing the best of them to read" : `Reading the best ${chosen}`, done: past("read") });
  if (past("read")) steps.push({ words: past("again") ? "Checked the good ones against your limits and pay" : "Checking the good ones against your limits and pay", done: past("again") });
  if (past("again")) {
    const names = preparing.map(({ company }) => unnamed(` ${company}`).trim());
    steps.push({ words: names.length ? <>Studying {names.join(" and ")}, and writing a CV, letter and answers for {names.length > 1 ? "each" : "it"}{preparing.map(({ company, step }) => step && <span key={company} className="mt-1 block text-sm text-quiet">{names.length > 1 && `${company}: `}{step}</span>)}</> : "Writing your CV for the best one", done: past("prepare") });
  }
  // The step I am on says what I am on at this moment. While I prepare a job, its own steps do.
  const now = !past("again") && [stage === "read" && read > 0 && `${[`${read} read`, worth].filter(Boolean).join(", ")}.`, !stopped && doing(look)].filter(Boolean).join(" ");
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

/** What went wrong, what comes next, and the one button that gets me going again. When Claude is away I go on by myself, and the button is the way back to it. */
function Stopped({ stopped: { message, limit, final }, again, children }: { stopped: NonNullable<Look["stopped"]>; again: [kind: string, subject: string, label: string]; children: React.ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  return <Note kind={limit ? "plain" : "problem"} title={problem ?? message} className="mt-6" action={limit ? <SwitchAccount /> : !final && <Button size="sm" onClick={async () => setProblem(await askAgent(...again))}>Try again</Button>}>{children}</Note>;
}

function Working({ look }: { look: Look }) {
  const { stopped } = look;
  return (
    <>
      <Title>{!stopped ? "I am getting your first application ready" : !stopped.limit ? "I had to stop" : stopped.message.includes("internet") ? "I am waiting for your connection" : "I am waiting for Claude"}</Title>
      {stopped ? <Stopped stopped={stopped} again={["first", "first job", "Your first application"]}>{stopped.limit ? "What I found so far is saved. You can close this page and leave the computer on. It will be on Today." : kept("What I found so far", stopped)}</Stopped> : (
        <>
          <p className="mt-3 text-pretty text-quiet">This takes five to ten minutes, or longer when the first job I study is not good enough. You can close this page and leave the computer on. It will be on Today.</p>
          <Quick />
        </>
      )}
      <Steps steps={stepsOf(look)} stopped={stopped !== null} />
      {/* While I write for one of them, the step above names it. */}
      {look.best.length > 0 && look.stage !== "prepare" && (
        <section aria-labelledby="best-so-far" className="mt-10">
          <h2 id="best-so-far" className="text-sm font-semibold">The best so far</h2>
          <ul className="mt-3 space-y-3">
            {look.best.map(({ company, title }) => <li key={company + title} className="flex items-center gap-3"><Tile name={company} /><span className="min-w-0"><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-quiet">{company}</span></span></li>)}
          </ul>
        </section>
      )}
    </>
  );
}

function Job({ first, look }: { first: First; look: Look }) {
  const { read, good: looked } = look;
  const looking = useLooking();
  const { id, ready, unfinished, n, company, title, place, pay, permit, why, worry, url, study, cv, letter, weak, doing, stopped, others } = first;
  const good = ready || unfinished;
  /** The job came while they were writing an answer about their work. */
  const [writing, setWriting] = useState(false);
  useEffect(() => setWriting(Object.keys(localStorage).some((key) => key.startsWith(draftKey("talk-")))), []);
  const done = Boolean(cv && letter);
  const halted = doing ? null : stopped;
  const here = n ? `/applications/${n}` : `/jobs?job=${id}`;
  if (!good && others.view === "best" && others.count > 0) {
    return (
      <>
        <Title>I found {some(others.count, "good job", "good jobs")} for you</Title>
        <p className="mt-3 max-w-sentence text-pretty text-quiet">The first posts I read were not good enough, so I looked further.</p>
        <Link href="/jobs?view=best" className={buttonVariants({ className: "mt-6" })}>{others.count === 1 ? "See it" : "See them"}</Link>
      </>
    );
  }
  return (
    <>
      {good ? <p className="text-pretty text-quiet">{done && !doing && !halted && (weak ? "Your first application is written, and it needs a little more from you. " : "Your first application is ready. ")}I read {some(read, "post", "posts")}. This is the one I would start with.</p> : (
        <>
          <Title>Nothing fits you well yet</Title>
          <p className="mt-3 max-w-sentence text-pretty text-quiet">{read === 1 ? "I read 1 post, and it does not fit you well enough." : looked ? `I studied the best of the ${read} posts I read, and none fits you well enough.` : `I read ${read} posts and I would not send you to any of them.`} {looking && "I am looking further now, and what I find shows up in Jobs. "}{read !== 1 && "This one came closest."}</p>
        </>
      )}
      <div className={cn("flex items-start gap-4", good ? "mt-4" : "mt-6")}>
        <Tile name={company} className="size-11 rounded-xl text-lg md:size-14 md:rounded-2xl md:text-2xl" />
        <div className="min-w-0">
          {good ? <Title>{title}</Title> : <h2 className="text-pretty text-lg font-semibold"><Link href={here} className="link">{title}</Link></h2>}
          <p className="text-quiet">{company}</p>
        </div>
      </div>
      <Facts className="mt-6 sm:grid-cols-names" facts={[["Place", place || "Not stated"], ["Pay", pay], ...(permit ? [["Work permit", permit] as [string, string]] : [])]} />
      {halted && <Stopped stopped={halted} again={["prepare", id, `${company}: application`]}>{halted.limit ? "What I have so far is saved. You can close this page and leave the computer on." : kept("What I have so far", halted)}</Stopped>}
      <div className="mt-6 flex flex-wrap gap-2 max-md:gap-x-4">
        {good && <Link href={done && weak ? `${here}#cv` : here} className={buttonVariants({ variant: doing || halted ? "secondary" : "primary" })}>{done ? weak ? "See what is missing" : "Check it and apply" : n ? "Open the application" : "Open the job"}</Link>}
        {others.count > 0 ? <Link href={`/jobs?view=${others.view}`} className={buttonVariants({ variant: good ? "secondary" : "primary", className: good ? "max-md:bg-transparent max-md:px-0 max-md:text-link" : undefined })}>See {others.view === "best" ? some(others.count, "other good job", "other good jobs") : `${others.count} more that ${others.count === 1 ? "comes" : "come"} close`}</Link> : !good && <Link href="/you#want" className={buttonVariants()}>Change what I look for</Link>}
      </div>
      {ready && <p className="mt-4 max-w-sentence text-pretty text-sm text-quiet">{study?.checked && `${real(study, url)} `}Nothing goes to {company} until you send it.</p>}
      {writing && <p className="mt-4 max-w-sentence text-pretty text-sm text-quiet">I kept what you were writing about your work. <Link href="/you/talk" className="link">Finish your answer</Link></p>}
      <div className="mt-6"><Verdict level={good ? "h2" : "h3"} good={good && why ? ["Why it fits you", why] : undefined} catch={worry ? [good ? "Why it may not fit" : "Why it does not fit", worry] : undefined} /></div>
      {good && <Papers first={first} />}
    </>
  );
}

/** What they need to apply, each part ticked and open to read as soon as it is written. */
function Papers({ first: { n, company, cv, letter, letter_unasked: unasked, answers, yours, doing } }: { first: First }) {
  const read = (part: string, say = "Read it") => <Link href={`/applications/${n}${part}`} className="link">{say}</Link>;
  const parts = [
    { done: Boolean(cv), words: cv ? <>{unnamed(`Your CV, written for ${company}.`)} {read("/cv")}</> : doing ? "Writing your CV for this job" : "Your CV for this job, not written yet" },
    { done: letter, words: unasked ? "No letter, because their form has no place for one" : letter ? <>A letter. {read("#letter")}</> : doing ? "Writing a letter" : "A letter, not written yet" },
    { done: letter && yours > 0 ? null : letter, words: answers ? <>{[answers > yours && `${some(answers - yours, "answer", "answers")} for the form`, yours > 0 && `${some(yours, "question", "questions")} only you can answer`].filter(Boolean).join(", and ")}. {read("#answers", `${yours ? "Answer" : "Read"} ${(yours || answers) === 1 ? "it" : "them"}`)}</> : letter ? "No questions on the form that need an answer from me" : doing ? "Writing the answers for the form" : "The answers for the form, not written yet" },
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
      <p className="mt-3 max-w-sentence text-pretty text-quiet">{look.found ? `I went through ${some(look.found, "opening", "openings")} and none fits what you told me.` : "None of the first boards I asked has an opening for this."} {look.missed && "The biggest list of jobs did not answer, so this is not all there is. I ask it again with every search. "}{looking && "I am going through more boards now, and what I find shows up in Jobs. "}If you add a place or a kind of work, I will find more.</p>
      <Link href="/you#want" className={buttonVariants({ className: "mt-6" })}>Change what I look for</Link>
    </>
  );
}
