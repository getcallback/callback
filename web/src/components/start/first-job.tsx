import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { real } from "@/components/applications/job-part";
import { PutRight, reasonNow, takeBack } from "@/components/corrections/wrong";
import { useAhead } from "@/components/apply/use-apply";
import { LOOK } from "@/components/job-list/look-line";
import { askAgent, useLooking } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { ReportHere } from "@/components/settings/report";
import { Questions } from "@/components/today/questions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Facts } from "@/components/ui/facts";
import { Note } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { send } from "@/components/you/post";
import type { Correction } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { say } from "@/lib/keep-focus";
import { oneAtATime } from "@/lib/once.mjs";
import { useCommand } from "@/lib/use-command";
import { draftKey } from "@/lib/use-draft";
import { doing, kept, some } from "./looking";
import { Mornings } from "./mornings";
import { Quick } from "./quick";
import { asRead, Desk, Picture, Text } from "./sheet";
import { Steps } from "./steps";
import { Title } from "./title";
import type { Act } from "./first-meeting";
import type { Door, First, Look, Meeting } from "./types";

const ORDER = ["search", "choose", "read", "research", "found", "again", "prepare", "ready"];

/** Every line is a number or a name from the search itself. */
function stepsOf(look: Look) {
  const { stage, found, chosen, read, good, preparing, stopped } = look;
  const past = (name: string) => ORDER.indexOf(stage ?? "search") > ORDER.indexOf(name);
  const worth = good && `${some(good, "looks", "look")} worth your time`;
  const steps: { words: React.ReactNode; done: boolean }[] = [{ words: past("search") ? `Found ${some(found, "job", "jobs")} by title and place` : "Going through employers’ own job boards", done: past("search") }];
  if (past("search")) steps.push({ words: past("read") ? `Read ${some(read, "post", "posts")}${good || past("again") ? "" : ": none fits you well yet"}` : stage === "choose" ? "Choosing the best of them to read" : `Reading the best ${chosen}`, done: past("read") });
  if (past("read")) steps.push({ words: past("again") ? `Checked the good ones against your limits and pay${good ? `: ${good === 1 ? "1 holds" : `${good} hold`} up` : ""}` : "Checking the good ones against your limits and pay", done: past("again") });
  if (past("again")) {
    const names = preparing.map(({ company }) => unnamed(` ${company}`).trim());
    steps.push({ words: names.length ? <>Studying {names.join(" and ")}, and writing a CV, letter and answers for {names.length > 1 ? "each" : "it"}{preparing.map(({ company, step }) => step && <span key={company} className="mt-1 block text-sm text-quiet">{names.length > 1 && `${company}: `}{step}</span>)}</> : "Writing your CV for the best one", done: past("prepare") });
  }
  // The step I am on says what I am on at this moment. While I prepare a job, its own steps do.
  const now = !past("again") && [stage === "read" && read > 0 && `${[`${read} read`, worth].filter(Boolean).join(", ")}.`, !stopped && doing(look)].filter(Boolean).join(" ");
  if (now) steps[steps.length - 1].words = <>{steps[steps.length - 1].words}<span aria-live="off" className="mt-1 block text-sm text-quiet">{now}</span></>;
  return steps;
}

/** The end of the first meeting: one real job, ready to apply to, or how far I am with it. Their CV still lies at the right, and the one for that job takes its place when it is written. */
export function FirstJob({ view: { first, nothing, wider: now, look, cv, told, door, left }, act, failed }: { view: Meeting; act: Act; /** Why the job that should be here did not come. */ failed: string | null }) {
  const paper = first?.cv;
  /** The change they pressed. With it made, the page would have another one or none. */
  const [taken, setTaken] = useState<Meeting["wider"]>(null);
  const wider = (taken ?? now) && <Wider wider={(taken ?? now)!} onTake={setTaken} />;
  const ask = <Questions questions={left ? [left] : []} className="mt-8" />;
  /** The one they just said no to. */
  const [no, setNo] = useState<{ first: First; entry: Correction | null; /** Why it could not be taken back. */ wrong?: string } | null>(null);
  /** Say no, and the next best one comes, or take it back. Gives back an error sentence, or null. */
  const pass = async (job: First, done: boolean) => {
    const { error } = await send(`/api/jobs/${job.id}`, { passed: done }, "PUT");
    if (error) return error;
    const came = await act({});
    setNo(done ? { first: job, entry: null } : null);
    if (came || !done) say(done ? `${job.company} is in Not for me.` : `${job.company} is back in Jobs.`); // the job that comes takes the focus, so the note above it is not read
    return null;
  };
  const [once] = useState(() => oneAtATime(async () => {}));
  const undo = () => once(async () => {
    const entry = await reasonNow(no!.first.id, no!.entry);
    const wrong = (entry && (await takeBack(entry.id))) ?? (await pass(no!.first, false));
    if (wrong) setNo({ ...no!, entry, wrong });
  });
  useCommand(no && { id: "undo", title: "Undo Not for me", key: "mod+z", run: undo });
  return (
    <div className="page-edge page-top pb-24">
      <div className="max-w-reading @beside/page:grid @beside/page:max-w-page @beside/page:grid-cols-aside @beside/page:gap-12">
        <div className="min-w-0">
          {no && <div className="mb-10"><PutRight key={no.first.id} about={{ job: no.first.id }} kind="no" entry={no.entry} title={no.wrong ?? `${no.first.company} is in Not for me.`} why={no.first.whyNot} onLine={(entry) => setNo((now) => now && { ...now, entry })} onUndo={undo} /></div>}
          {failed && <Note kind="problem" title={failed} className="mb-10" action={<Button size="sm" onClick={() => void act({})}>Try again</Button>} />}
          {door?.kind === "job" && door.problem && <Unread door={door} />}
          {first ? <Job key={first.id} first={first} look={look} wider={wider} ask={ask} asked={door?.kind === "job" && Boolean(door.name) && !first.next} act={act} onNo={() => pass(first, true)} /> : nothing ? <Nothing look={look} wider={wider} /> : <Working look={look} ask={ask} />}
        </div>
        {paper ? <Desk key="new" under={unnamed(`Your CV for ${first.company}`)} className="moment @max-beside/page:mt-10"><Picture src={paper} label={`Your CV for ${first.title} at ${first.company}`} /></Desk>
          : cv && <Desk under={told ? "Your first CV" : "The CV I work from"} className="@max-beside/page:hidden"><Text>{asRead(cv.markdown)}</Text></Desk>}
      </div>
      <ReportHere />
    </div>
  );
}

/** I could not read the job they came with, so it is not among these. */
const Unread = ({ door }: { door: Door }) => <Note title="I could not read the job you want." className="mb-6" action={<Link href="#add-job" className={buttonVariants({ size: "sm", variant: "secondary" })}>Give it to me again</Link>}>{door.problem}</Note>;

/** What went wrong, what comes next, and the one button that gets me going again. When Claude is away I go on by myself, and the button is the way back to it. */
function Stopped({ stopped: { message, limit, final }, again, children }: { stopped: NonNullable<Look["stopped"]>; again: [kind: string, subject: string, label: string]; children: React.ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  const retry = async () => setProblem(await askAgent(...again));
  // They pressed "Try again" on Today, so nothing here asks for it a second time.
  useEffect(() => {
    if (location.hash !== "#again") return;
    history.replaceState(history.state, "", location.pathname + location.search);
    if (!limit && !final) void retry();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Note kind={limit ? "plain" : "problem"} title={problem ?? message} className="mt-6" action={limit ? <SwitchAccount /> : !final && <Button size="sm" onClick={retry}>Try again</Button>}>{children}</Note>;
}

function Working({ look, ask }: { look: Look; /** When their last job ended, while their CV says that it goes on. */ ask: React.ReactNode }) {
  const { stopped } = look;
  return (
    <>
      <Title>{!stopped ? "I am getting your first application ready" : !stopped.limit ? "I had to stop" : stopped.message.includes("internet") ? "I am waiting for your connection" : "I am waiting for Claude"}</Title>
      {stopped ? <Stopped stopped={stopped} again={["first", "first job", "Your first application"]}>{stopped.limit ? "What I found so far is saved. Leave the computer on, and it will be on Today." : kept("What I found so far", stopped)}</Stopped> : (
        <>
          <p className="mt-3 text-pretty text-quiet">This takes five to ten minutes, sometimes longer. You can close this page, but leave the computer on. It will be on Today.</p>
          {ask}
          <Mornings />
          <Quick />
        </>
      )}
      <Steps steps={stepsOf(look)} stopped={stopped !== null} />
      {/* While I write for one of them, the step above names it. */}
      {look.best.length > 0 && look.stage !== "prepare" && (
        <section aria-labelledby="best-so-far" className="mt-10">
          <h2 id="best-so-far" className="text-sm font-semibold">The best so far</h2>
          <ul role="list" className="mt-3 space-y-3">
            {look.best.map(({ company, title }) => <li key={company + title} className="flex items-center gap-3"><Tile name={company} /><span className="min-w-0"><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-quiet">{company}</span></span></li>)}
          </ul>
        </section>
      )}
    </>
  );
}

/** `asked`: it is the job they came with. */
function Job({ first, look, wider, ask, asked, act, onNo }: { first: First; look: Look; /** The button that looks in more places, when I can count what it brings. */ wider: React.ReactNode; ask: React.ReactNode; asked: boolean; act: Act; onNo: () => Promise<string | null> }) {
  const { read, good: looked } = look;
  const looking = useLooking();
  const { id, form, next, wanted, ready, close, unfinished, n, company, title, place, pay, permit, why, worry, url, study, cv, letter, weak, doing, stopped, others } = first;
  const good = ready || unfinished;
  /** The job came while they were writing an answer about their work. */
  const [writing, setWriting] = useState(false);
  useEffect(() => setWriting(Object.keys(localStorage).some((key) => key.startsWith(draftKey("talk-")))), []);
  const done = Boolean(cv && letter);
  useAhead(done && form && !doing ? n : null);
  const halted = doing ? null : stopped;
  const here = n ? `/applications/${n}` : `/jobs?job=${id}`;
  const facts: [string, React.ReactNode][] = [["Place", place || "Not stated"], ["Pay", pay], ...(permit ? [["Work permit", permit] as [string, string]] : [])];
  const answering = writing && <p className="mt-4 text-pretty text-sm text-quiet">I kept what you were writing about your work. <Link href="/you/talk" className="link">Finish your answer</Link></p>;
  if (!good && others.view === "best" && others.count > 0) {
    return (
      <>
        <Title>I found {some(others.count, "good job", "good jobs")} for you</Title>
        {looking && <p className="mt-3 text-pretty text-quiet">I am still looking. When I am through, I get the best one ready for you.</p>}
        <Link href="/jobs?view=best" className={buttonVariants({ className: "mt-6" })}>{others.count === 1 ? "See the job" : "See the jobs"}</Link>
      </>
    );
  }
  const label = done ? weak ? "See what is missing" : form ? "Open their form" : "Check it and apply" : n ? "Open the application" : "Open the job";
  const main = good && !doing && !halted;
  /** Nobody has asked me for this one yet. */
  const asks = main && !n;
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const press = async (step: () => Promise<string | null>) => { setSaving(true); setProblem(await step()); setSaving(false); };
  const getReady = async () => { const wrong = await askAgent("prepare", id, `${company}: application`); if (!wrong) await act({}); return wrong; };
  const start = useCommand(asks && !saving && { id: "prepare", title: "Get my application ready", main: true, run: () => press(getReady) });
  const keys = useCommand(good && !saving && { id: "pass", title: "Not for me", key: "mod+backspace", run: () => press(onNo) });
  const elsewhere = others.count > 0 ? <Link href={others.view === "best" ? "/jobs?view=best" : "/jobs"} className={buttonVariants({ variant: good || wider ? "ghost" : "primary" })}>See {others.view === "best" ? some(others.count, "other good job", "other good jobs") : `${others.count} more that ${others.count === 1 ? "comes" : "come"} close`}</Link> : !good && !wider && <Link href="/you#want" className={buttonVariants()}>Change what I look for</Link>;
  if (!good) return (
    <>
      <Title>{next ? "No other good job yet" : "Nothing fits you well yet"}</Title>
      <p className="mt-3 text-pretty text-quiet">{next ? `I read ${some(read, "post", "posts")}, and none of the others fits you well enough.` : read === 1 ? "I read 1 post, and it does not fit you well enough." : looked ? `I studied the best of the ${read} posts I read, and none fits you well enough.` : `I read ${read} posts and I would not send you to any of them.`} <NotRead look={look} />{looking && (next ? "I am looking further now, and what I find shows up in Jobs. " : FURTHER)}{read !== 1 && "This one came closest."}</p>
      <div className="mt-6 flex items-start gap-4">
        <Tile name={company} className="size-11 rounded-xl text-lg" />
        <div className="min-w-0"><h2 className="text-pretty text-lg font-semibold"><Link href={here} className="link">{title}</Link></h2><p className="text-quiet">{company}</p></div>
      </div>
      <Facts className="mt-6 @sentence:grid-cols-names" facts={facts} />
      {worry && <><h3 className="mt-6 text-sm font-semibold">Why it does not fit</h3><p className="mt-1 text-pretty">{worry}</p></>}
      <div className="mt-6 flex flex-wrap items-center gap-2">{wider}{elsewhere}</div>
      {answering}
    </>
  );
  return (
    <div className="moment">
      <p className="text-pretty text-quiet">{done && !doing && !halted && (weak ? "Your first application is written, and it needs a little more from you. " : "Your first application is ready. ")}{asked ? "This is the job you asked for." : close ? `I read ${some(read, "post", "posts")}. None is a clear yes, and this one comes closest. I go on looking.` : `I read ${some(read, "post", "posts")}, and ${next ? "this one comes next" : wanted ? "you said that you want this one" : "I would start with this one"}.`}</p>
      <div className="mt-6 flex items-start gap-4">
        <Tile name={company} className="mt-1 size-11 rounded-xl text-lg @reading:size-14 @reading:rounded-2xl @reading:text-2xl" />
        <div className="min-w-0">
          <Title className="text-balance text-3xl @max-reading:text-2xl">{title}</Title>
          <p className="mt-1 text-lg text-quiet">{company}</p>
        </div>
      </div>
      {why && <section className="mt-6"><h2 className="text-sm font-semibold">Why it fits</h2><p className="mt-1 text-pretty text-xl font-medium @max-reading:text-lg">{why}</p></section>}
      {worry && <section className="mt-4"><h2 className="text-sm font-semibold text-careful">Why it may not fit</h2><p className="mt-1 text-pretty">{worry}</p></section>}
      <Facts className="mt-6 @sentence:grid-cols-names" facts={facts} />
      {halted && <Stopped stopped={halted} again={["prepare", id, `${company}: application`]}>{halted.limit ? "What I have so far is saved. Leave the computer on, and it will be on Today." : kept("What I have so far", halted)}</Stopped>}
      {problem && <Note kind="problem" title={problem} className="mt-6" />}
      {ask}
      <div className="mt-6 flex flex-wrap gap-2">
        {asks && <Button aria-keyshortcuts={start} disabled={saving} onClick={() => press(getReady)}>Get my application ready</Button>}
        <Open href={done && weak ? `${here}#cv` : done && form ? `${here}/apply` : here} main={main && !asks}>{label}</Open>
        <Button variant="ghost" aria-keyshortcuts={keys} disabled={saving} onClick={() => press(onNo)}>Not for me</Button>
        {elsewhere}
      </div>
      {ready && <p className="mt-4 text-pretty text-sm text-quiet">{study?.checked && `${real(study, url)} `}Nothing goes to {company} until you send it. {done && form && <Link href={here} className="link">See all of it on one page</Link>}</p>}
      {answering}
      <Papers first={first} />
    </div>
  );
}

/** The way into the application. Green, once there is nothing to wait for. */
function Open({ href, main, children }: { href: string; main: boolean; children: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  const keys = useCommand({ id: "open", title: children, main, run: () => link.current?.click() });
  return <Link ref={link} href={href} aria-keyshortcuts={keys} className={buttonVariants({ variant: main ? "primary" : "secondary" })}>{children}</Link>;
}

/** What they need to apply, each part ticked and open to read as soon as it is written. */
function Papers({ first: { n, company, cv, letter, letter_unasked: unasked, answers, yours, doing } }: { first: First }) {
  const read = (part: string, say = "Read it") => <Link href={`/applications/${n}${part}`} className="link">{say}</Link>;
  const parts = [
    { done: Boolean(cv), words: cv ? <>{unnamed(`Your CV, written for ${company}.`)} {read("/cv")}</> : doing ? "Writing your CV for this job" : "Your CV for this job, not written yet" },
    { done: unasked === "none" ? null : letter, words: unasked === "none" ? "No letter, because their form has no place for one" : unasked ? <>A letter you can send by email, because their form has no place for one. {read("#letter")}</> : letter ? <>A letter. {read("#letter")}</> : doing ? "Writing a letter" : "A letter, not written yet" },
    { done: letter && yours > 0 ? null : letter, words: answers ? <>{[answers > yours && `${some(answers - yours, "answer", "answers")} for the form`, yours > 0 && `${some(yours, "question", "questions")} only you can answer. I ask ${yours === 1 ? "it" : "them"} when you open the form`].filter(Boolean).join(", and ")}. {read("#answers", `${yours ? "Answer" : "Read"} ${(yours || answers) === 1 ? "it" : "them"}${yours ? " now" : ""}`)}</> : letter ? "No questions on the form that need an answer from me" : doing ? "Writing the answers for the form" : "The answers for the form, not written yet" },
  ];
  return (
    <section aria-labelledby="papers">
      <h2 id="papers" className="mt-10 text-lg font-semibold">{cv && letter ? "Everything you need to apply" : doing ? "What I am writing for it" : "What it still needs"}</h2>
      <Steps steps={parts} stopped={!doing} className="mt-3" />
      {doing && <p className="mt-4 text-pretty text-sm text-quiet">{cv && letter ? "I am checking your CV once more, so it can still change." : "The rest comes in a few minutes, here and on Today."}</p>}
    </section>
  );
}

/** The one change that brings most, with the number I counted. Pressed, it is saved as they would save it under You, and I look at once. */
function Wider({ wider, onTake }: { wider: NonNullable<Meeting["wider"]>; onTake: (wider: Meeting["wider"]) => void }) {
  const [state, setState] = useState<"open" | "busy" | "done">("open");
  const [problem, setProblem] = useState<string | null>(null);
  const widen = async () => {
    onTake(wider);
    setState("busy");
    const wrong = (await send("/api/you/note", { key: "places", value: wider.places, from: wider.was })).error ?? (await askAgent(...LOOK, "Looking for new jobs"));
    setProblem(wrong);
    setState(wrong ? "open" : "done");
  };
  const label = `${wider.say}: ${wider.jobs.toLocaleString("en-IN")} more`;
  const keys = useCommand(state === "open" && { id: "wider", title: label, main: true, run: widen });
  if (state === "done") return <Note title="Saved. I look at them now." className="w-full">The good ones show up in Jobs. <Link href="/you#want" className="link">Change it back</Link></Note>;
  return <>{problem && <Note kind="problem" title={problem} className="w-full" />}<Button aria-keyshortcuts={keys} disabled={state === "busy"} onClick={widen}>{label}</Button></>;
}

/** What happens by itself when the first search had nothing: the rule `first` in agent/follows.mjs. */
const FURTHER = "I am looking further now. When a job fits, or comes close, I write your first application for it, and it will be on Today. ";

/** The posts I could not open are no posts I said no to, and they can open those themselves. */
const NotRead = ({ look: { unread } }: { look: Look }) => unread > 0 && <>I could not read <Link href="/jobs?view=unread" className="link">{some(unread, "post", "posts")}</Link> that looked right by title. </>;

function Nothing({ look, wider }: { look: Look; wider: React.ReactNode }) {
  const looking = useLooking();
  return (
    <>
      <Title>I found nothing that fits yet</Title>
      <p className="mt-3 text-pretty text-quiet">{look.found ? `I went through ${some(look.found, "job", "jobs")} and none fits what you told me.` : "None of the first job boards has a job for this."} {look.missed && "The biggest job board did not answer, so there may be more. I ask it again with every search. "}<NotRead look={look} />{looking && FURTHER}{wider ? <>You can also <Link href="/you#want" className="link">change what I look for</Link>.</> : "Add a place or a kind of work, and I find more."}</p>
      <div className="mt-6 flex flex-wrap items-center gap-2">{wider || <Link href="/you#want" className={buttonVariants()}>Change what I look for</Link>}</div>
    </>
  );
}
