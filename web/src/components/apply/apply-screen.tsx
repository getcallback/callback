"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { ArrowUpRight } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import type { Application } from "@/lib/agent/types";
import { AI_IS_THEIRS } from "@/lib/apply/ai-directed-field.mjs";
import { fillPress } from "@/lib/apply/fill-press.mjs";
import type { ApplyQuestion, ApplyState } from "@/lib/apply/types";
import { cn } from "@/lib/cn";
import { say } from "@/lib/keep-focus";
import { whyNotSaved } from "@/lib/stopped";
import { focusHere } from "@/lib/use-opener";
import { whenBack } from "@/lib/when-back.mjs";
import { spoken } from "@/lib/typeset.mjs";
import { Doubts } from "@/components/applications/words";
import { unnamed } from "@/lib/applications.mjs";
import { CopyList } from "./copy-list";
import { AnswerRow, CopyRow, FilledRow, hintFor, QuestionField, Row } from "./questions";
import { useApply } from "./use-apply";

const LINK = "link-alone";
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Why the form could not be filled in, and whether trying again can help. */
function stopWords({ code, name }: { code: string; name?: string }, site: string, says: string | null): { title: string; text: string; again?: string } {
  const byHand = "Everything you need is below, ready to copy. When you have submitted it, tell me here.";
  switch (code) {
    case "own-account": return { title: `${name} forms are yours to fill in`, text: `${name} asks you to make an account with the company first, and I never sign in for you. ${byHand}` };
    case "by-hand": return { title: "You do this site yourself", text: `Your settings say I never fill in forms on ${name}. ${byHand}` };
    case "refused": return { title: `${name ?? "This site"} does not allow software`, text: `So I never open it, and the form is yours to fill in. ${byHand}` };
    case "login-wall": case "auth-required": return { title: "This site wants you to sign in", text: `I never sign in for you. ${byHand}` };
    case "bot-block": case "bot-challenge": return { title: "This site checks for a person", text: `It wants proof that a person is there, so this one has to be you. ${byHand}` };
    case "forbidden": case "geo-block": return { title: "This site will not let me in", text: `It may still open for you. ${byHand}` };
    case "expired": case "not-found": return { title: "This job looks closed", text: "The post says it no longer takes applications. Open it to check." };
    case "no-form": case "listing-page": return { title: "I could not find the form", text: `The post does not lead to a form I can read. ${byHand}`, again: "Look again" };
    case "no-browser": return { title: "I need Google Chrome for this", text: "Install Google Chrome, then try again. I open the form in it.", again: "Try again" };
    case "no-link": case "bad-link": return says ? { title: "Their post gives an address to write to", text: `It says: “${says}” Everything you need is below, ready to copy. When you have sent it, tell me here.` } : { title: "I have no link to their form", text: `Find the job on the company’s own site. ${byHand}` };
    case "claude": return { title: name!, text: `The post does not open their form by itself, and I need Claude to find it. Open the form again ${whenBack(name)}. ${byHand}`, again: "Try again" };
    case "profile": return { title: "I cannot read one of your files", text: `Nothing is lost. There is a mistake in ${name}. Open that file in a text editor, correct it, save it, then try again.`, again: "Try again" };
    case "untrue": return { title: "Your CV is not ready any more", text: "You put something right after I opened this form, and your CV does not say it yet, so I closed the form with nothing in it." };
    case "closed": return { title: "The form’s window was closed", text: "Your answers are saved. Open the form again to go on.", again: "Open it again" };
    case "unreachable": case "rate-limited": case "server-error": return { title: `${site || "The site"} did not answer`, text: `Check your connection and try again. ${byHand}`, again: "Try again" };
    default: return { title: "I could not finish with this form", text: `Try once more. If it stops again, fill it in yourself. ${byHand}`, again: "Try again" };
  }
}

/** What I am at while they wait. */
const STEPS: Record<string, string> = { opening: "Opening the form", reading: "Reading its questions", matching: "Finding your answers", writing: "Writing the answers that are missing", filling: "Filling in the form" };

const NOTES: Record<string, string> = {
  "captcha-present": "Tick the box that checks you are a person.",
  "ai-interpreted": "Look at each answer once more. This form is built in an unusual way.",
  "unlabeled-fields": "Look at the boxes with no name. I could not tell what they ask.",
  moved: "Check which page you are on. The form moved while I was filling it in.",
  validation: "Fix what the form marks in red.",
};

const COPYING = "Press a line to copy it. Then Enter copies the next one.";
const BY_HAND = "What forms like this ask is below, ready to copy.";
/** What became of a page after the first. The window is theirs, and it is open in each of these. */
function laterWords({ code, name }: NonNullable<ApplyState["later"]>, more: boolean, typed: number, left: number): { heading: string; text: string } {
  switch (code) {
    case "nothing": return { heading: "I see nothing new to fill in", text: "Press Next in the form first, then tell me here. If it was the last page, check it and press Submit there." };
    case "sign-in": return { heading: "This page wants you to sign in", text: `I never do that for you. Sign in there and go on to the next page, then tell me here. ${BY_HAND}` };
    case "refused": return { heading: `The form went on to ${name}`, text: `I never fill in forms there, so this part is yours. ${BY_HAND} When you have submitted it, tell me here.` };
    case "moved": return { heading: "The page changed while I was reading it", text: "So I typed nothing. When it is the page you want, I can fill it in." };
    case "untrue": return { heading: "Your CV is not ready any more", text: "You put something right after I opened this form, and your CV does not say it yet. So I typed nothing on this page. Try again when your CV is ready." };
    case "failed": return { heading: "I could not fill in this page", text: `I pressed nothing there. Try once more, or do this page yourself. ${BY_HAND}` };
  }
  const then = more ? "Then press Next there yourself. When the page after it is open, I can fill in that one too." : "Then press Submit there. Keep this page open: when theirs thanks you, I save that you applied.";
  return typed ? { heading: "This page is filled in, and not sent yet", text: `${left ? "Do what is below in the form, and check the rest." : "Check it in the other window."} ${then}` } : { heading: "This page is for you", text: `I know nothing that it asks. ${then}` };
}

export function Header({ application: { n, company }, heading, text, children }: { application: Application; heading: string; text: React.ReactNode; children?: React.ReactNode }) {
  // Each step is said once: the heading by the focus when the button they pressed is gone, and the rest where they are.
  const top = useRef<HTMLHeadingElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const was = useRef<{ heading: string; text: string } | null>(null);
  useEffect(() => {
    if (was.current?.heading === heading) return;
    const [before, now] = [was.current, words.current?.textContent ?? ""];
    was.current = { heading, text: now };
    if (!before) return;
    const lost = document.activeElement === document.body;
    if (lost) focusHere(top.current);
    say([!lost && `${heading}.`, now !== before.text && now].filter(Boolean).join(" "));
  }, [heading, text]);
  return <Head back={{ href: `/applications/${n}`, label: unnamed(`${company} application`) }} tile={company} title={heading} titleRef={top} under={<span ref={words} className="block max-w-sentence">{text}</span>}>{children}</Head>;
}

const Body = ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={cn("page-edge pb-24 pt-10", className)}><div className="max-w-reading">{children}</div></div>;

const WAITS = "I will attach this one.";
const ATTACHED = "Attached to the form.";
const REFUSED = "The form did not take it. Download it and attach it yourself.";

const Files = ({ file, more = "" }: { file: string; more?: string }) => <p className="mt-1 flex gap-6 text-sm"><a href={`${file}${more && `?${more}`}`} target="_blank" rel="noreferrer" className={LINK}>Open the PDF</a><a href={`${file}?${more && `${more}&`}download`} className={LINK}>Download</a></p>;

/** The letter, where the form takes it as a file. */
function Letter({ n, question: { id, letter, doubts } }: { n: string; question: ApplyQuestion }) {
  return (
    <Section id={`answer-${id}`} title="Your letter" className="scroll-mt-24">
      <p className={letter === "refused" ? "text-sm font-medium text-problem" : "text-sm text-quiet"}>{letter === "refused" ? REFUSED : letter === "attached" ? ATTACHED : WAITS}</p>
      <Files file={`/api/applications/${n}/file`} more="letter" />
      <Doubts claims={doubts} />
    </Section>
  );
}

function Cv({ n, state: { cv, phase, questions } }: { n: string; state: ApplyState }) {
  const unnamed = questions.some((q) => q.by_hand === "file" && q.why === "unread");
  const said = {
    waiting: phase === "stopped" ? "" : WAITS,
    attached: ATTACHED,
    refused: REFUSED,
    unasked: `${phase === "filled" ? "I did not attach it. " : ""}${unnamed ? "The form takes a file, and I cannot tell if it is for this. If it is, attach it yourself." : "I do not see a place for it on this page of the form. If there is one, attach it yourself."}`,
    missing: "The file is not there. Make the CV again on the application’s page.",
  }[cv.state];
  return (
    <>
    <Section title="Your CV">
      {cv.name && <p className="font-medium [overflow-wrap:anywhere]">{cv.name}</p>}
      {said && <p className={cv.state === "refused" || cv.state === "missing" ? "text-sm font-medium text-problem" : cv.state === "unasked" ? "text-sm font-medium text-careful" : "text-sm text-quiet"}>{said}</p>}
      {cv.state !== "missing" && <Files file={`/api/applications/${n}/file`} />}
    </Section>
    {phase !== "stopped" && questions.filter((q) => q.letter).map((q) => <Letter key={q.id} n={n} question={q} />)}
    </>
  );
}

function ByHand({ title, state, extra = [] }: { title: string; state: ApplyState; extra?: ApplyQuestion[] }) {
  const own = state.questions.filter((q) => q.by_hand && !q.letter && !q.there);
  const notes = state.notes.filter((code) => NOTES[code]);
  if (!own.length && !notes.length && !extra.length) return null;
  return (
    <Section title={title}>
      <ul className="divide-y divide-line">
        {extra.map((q) => <Left key={q.id} question={q} />)}
        {own.map((q) => {
          const todo = q.why === "unread" ? "Look at the form to see what goes there." : q.by_hand === "file" ? "A file only you have. Attach it in the form." : "Read it, then tick it yourself.";
          return <Row key={q.id} label={spoken(q.label)} note={`${q.why === "ai_rule" ? `${AI_IS_THEIRS} ` : ""}${todo}${q.required ? "" : " The form does not mark it as needed."}`} />;
        })}
        {notes.map((code) => <Row key={code} label={NOTES[code]} />)}
      </ul>
    </Section>
  );
}

/** One thing they still do in the form, with my words for it when I have them, and why it is theirs. */
function Left({ question: q }: { question: ApplyQuestion }) {
  const label = spoken(q.label);
  if (q.value) return <CopyRow label={label} value={q.value} note="This did not go in as written." />;
  if (q.suggestion) return <CopyRow label={label} value={q.suggestion} note={hintFor(q)} doubts={q.doubts} />;
  return <Row label={label} note={hintFor(q) ?? "The form needs this."} />;
}

export function ApplyScreen({ application, says }: { application: Application; /** Whom their post says to write to. */ says: string | null }) {
  const { n, company, url, status, row, report_link: report } = application;
  const router = useRouter();
  const { state, problem, setProblem, act } = useApply(n);
  const [asked, setAsked] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (asked) document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [asked]);

  const run = async (action: Parameters<typeof act>[0]) => {
    setBusy(true);
    const wrong = await act(action);
    setProblem(wrong);
    setBusy(false);
    if (wrong && action.do === "fill") setAsked((times) => times + 1);
  };
  /** It is being saved, because they told me or because their page did. */
  const told = useRef(false);
  /** `seen`: what their page said, when I noticed it myself. */
  const submitted = async (seen?: string) => {
    told.current = true;
    setBusy(true);
    const res = await fetch("/api/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n: row, status: "Applied", expectStatus: status, expectReport: report }) }).catch(() => null);
    if (!res?.ok) {
      told.current = false;
      setBusy(false);
      return setProblem(await whyNotSaved(res));
    }
    await act({ do: "sent" });
    router.push(`/applications/${n}?applied=${seen ? "seen" : 1}`);
    router.refresh();
  };
  // Their page says it went in, so nobody has to come back and tell me.
  const sent = state?.sent;
  useEffect(() => {
    if (sent && !told.current) void submitted(sent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent]);

  const main = (label: string, onClick: () => void) => <Button variant="primary" disabled={busy} onClick={onClick}>{label}</Button>;
  const other = (label: string, onClick: () => void) => <Button variant="secondary" disabled={busy} onClick={onClick}>{label}</Button>;
  const post = (style: string, label = "See the post") => url && <a href={url} target="_blank" rel="noreferrer" className={style}>{label} <ArrowUpRight aria-hidden className="size-4" /></a>;
  const alert = problem && <Note kind="problem" title={problem} className="mb-6" />;
  const phase = state?.phase ?? "opening";
  // Only the heading changes from step to step, so nothing under it moves.
  if (!state || STEPS[phase]) {
    return (
      <>
        <Header application={application} heading={STEPS[phase]} text={state?.shown ? "Leave the form’s window alone for a moment: its buttons do nothing until I am done. I never press Next or Submit." : "This can take a minute or two. I never press Submit: you do. Some sites save what I type or attach before that."} />
        <Body key="wait">{alert}<div aria-hidden className="space-y-6">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-6" /></div>)}</div></Body>
      </>
    );
  }

  const questions = state.questions.filter((q) => !q.by_hand);
  if (phase === "stopped") {
    const { title, text, again } = stopWords(state.stop!, state.site, says);
    // The old CV, letter and answers are not here to copy or download.
    if (state.stop!.code === "untrue") return <Header application={application} heading={title} text={text}><Link href={`/applications/${n}`} className={buttonVariants({ variant: "primary" })}>See the application</Link></Header>;
    const noLink = /^(no|bad)-link$/.test(state.stop!.code);
    const gone = /^(expired|not-found)$/.test(state.stop!.code);
    return (
      <>
        <Header application={application} heading={title} text={text}>
          {again ? main(again, () => void run({ do: "open" })) : !noLink && post(buttonVariants(), gone ? undefined : "Open the post and apply there")}
          {again && post(buttonVariants({ variant: "secondary" }))}
          {!state.copy.length && other("I submitted it", () => void submitted())}
        </Header>
        <Body key={phase} className={state.copy.length ? "pb-0" : undefined}>
          {alert}
          <Cv n={n} state={state} />
          {state.copy.length > 0 && (
            <>
              <Section title="To copy" intro={`${COPYING} ${state.questions.length ? "What they asked comes first, in the order of the form." : "This is what most forms ask, in the usual order."}`}><CopyList groups={state.copy} /></Section>
              <div className="foot">{other("I submitted it", () => void submitted())}</div>
            </>
          )}
        </Body>
      </>
    );
  }

  if (phase === "filled") {
    const { later } = state;
    // The questions of a later page, and those the form asked after an answer, they have not seen. So each one I left is told.
    const todo = questions.filter((q) => q.missed || (q.required && !q.value && !q.there));
    const blank = questions.filter((q) => (later || q.id.startsWith("new")) && q.yours && !q.value && !q.there && !todo.includes(q));
    const differs = questions.filter((q) => q.there && q.suggestion);
    const inForm = questions.filter((q) => (q.value || (later && !q.yours)) && !q.missed);
    const refused = state.cv.state === "refused";
    const more = state.notes.includes("multi-step");
    const fill = fillPress(state);
    const { heading, text } = state.closed ? { heading: "The form’s window is closed", text: "If you pressed Submit, tell me. If you did not, I can open the form again." }
      : !state.shown ? { heading: refused ? "The form did not take your CV" : "Some answers did not go in", text: refused ? "The rest is filled in. Attach the CV below yourself, then check the form and press Submit." : "The rest is filled in. Finish what is below in the form, then press Submit there." }
      : state.next && (!later?.code || later.code === "nothing") ? { heading: "The next page is open", text: "I can fill in this one too. I never press Next or Submit." }
      : later ? laterWords(later, more, inForm.filter((q) => q.value).length, todo.length + differs.length)
      : { heading: more ? "The first page is filled in, and not sent yet" : "Your form is filled in, and not sent yet", text: `${/^(unasked|missing)$/.test(state.cv.state) ? "Your CV is not attached. " : ""}${state.questions.some((q) => q.letter === "refused") ? "Your letter is not attached. " : ""}${more ? "Check it in the other window and press Next there. When the next page is open, I can fill in that one too." : "Check the form in the other window and press Submit there. Keep this page open: when theirs thanks you, I save that you applied."}` };
    const show = fill?.first ? other : main;
    const fillIn = fill && (fill.first ? main : other)(fill.label, () => void run({ do: "next" }));
    return (
      <>
        <Header application={application} heading={heading} text={text}>
          {fill?.first && fillIn}
          {state.closed ? main("I submitted it", () => void submitted()) : show("Show me the form", () => void run({ do: "show" }))}
          {!fill?.first && fillIn}
          {state.closed ? other("Open it again", () => void run({ do: "open" })) : state.shown && other("I submitted it", () => void submitted())}
        </Header>
        <Body key={phase}>
          {alert}
          {state.shown && !state.closed && <p className="mb-6 text-sm text-quiet">If you cannot see the window, look behind this one. It is a second browser among your open apps.</p>}
          {later && state.unanswered && <Note title="I could not answer every question this time." className="mb-6">{state.unanswered}</Note>}
          <ByHand title="Still for you in the form" state={state} extra={[...todo, ...differs]} />
          {blank.length > 0 && <Fold title={`${count(blank.length, "question")} you can leave blank`}><ul className="divide-y divide-line">{blank.map((q) => <Left key={q.id} question={q} />)}</ul></Fold>}
          <Cv n={n} state={state} />
          {inForm.length > 0 && <Fold title={later ? "What I filled in on this page" : "What I filled in"}><ul className="divide-y divide-line">{inForm.map((q) => <FilledRow key={q.id} question={q} />)}</ul></Fold>}
          {state.copy.length > 0 && !state.closed && (later?.code && /^(sign-in|refused|failed)$/.test(later.code)
            ? <Section title="To copy" intro={COPYING}><CopyList groups={state.copy} /></Section>
            : <Fold title="Everything to copy"><p className="mb-4 text-sm text-quiet">{COPYING}</p><CopyList groups={state.copy} /></Fold>)}
        </Body>
      </>
    );
  }

  const save = async (id: string, value: string) => {
    const wrong = await act({ do: "answer", id, value });
    if (!wrong) setProblem(null); // it was about what was open before this answer
    return wrong;
  };
  const yours = questions.filter((q) => q.yours);
  const needed = yours.filter((q) => q.required || q.suggestion);
  const optional = yours.filter((q) => !needed.includes(q));
  const open = needed.filter((q) => q.required && !q.value).length;
  const doubtful = state.questions.filter((q) => q.doubts?.length && (q.value || q.letter));
  const named = (q: ApplyQuestion) => <a href={`#answer-${q.id}`} className="link">{q.letter ? "your letter" : `“${spoken(q.label)}”`}</a>;
  const check = doubtful.length > 0 && <>Check {named(doubtful[0])}{doubtful.length === 2 ? <> and {named(doubtful[1])}</> : doubtful.length > 2 && ` and ${doubtful.length - 1} more`} {open ? "too" : "first"}: {doubtful.length === 1 ? "it says something" : "they say things"} your history does not show.</>;
  return (
    <>
      <Header application={application} heading={open ? `${count(open, "question")} left for you` : "Ready to fill in"}
        text={open ? <>Answer {open === 1 ? "it" : "them"} here, and I type everything into their form. {check}</> : check ? <>{check} Then I type your answers into their form.</> : "Check the answers, and I type them into their form."} />
      {/* What the keyboard reaches stays clear of the strip at the bottom. */}
      <Body key="ready" className="pb-0 [&_:is(a,button,input,select,summary,textarea)]:scroll-mb-40">
        {state.unanswered && open > 0 && <Note title="I could not answer every question this time." className="mb-6">{state.unanswered} So more of them are for you. I save what you write.</Note>}
        {needed.length > 0 && <Section title="Only you can answer these" intro="I save what you write with this application."><div className="space-y-6">{needed.map((q) => <QuestionField key={q.id} question={q} save={save} missing={asked > 0 && q.must} />)}</div></Section>}
        {optional.length > 0 && (
          <Fold title={`${count(optional.length, "question")} you can leave blank`}><div className="space-y-6">{optional.map((q) => <QuestionField key={q.id} question={q} save={save} />)}</div></Fold>
        )}
        {questions.length > yours.length && <Section title="What I will fill in" className={needed.length ? undefined : "first-of-type:border-t first-of-type:pt-10"}><ul className="divide-y divide-line">{questions.filter((q) => !q.yours).map((q) => <AnswerRow key={q.id} question={q} save={save} />)}</ul></Section>}
        <Cv n={n} state={state} />
        <ByHand title={unnamed(`You do these in ${company}’s form`)} state={state} />
        <div className="foot">
          {problem && <Note kind="problem" title={problem} className="mb-4" />}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {main("Fill it in", () => void run({ do: "fill" }))}
            <p className="text-sm text-quiet">I stop before Submit. You press it.</p>
          </div>
        </div>
      </Body>
    </>
  );
}
