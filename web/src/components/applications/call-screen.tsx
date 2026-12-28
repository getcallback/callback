"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { Back } from "@/components/ui/back";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Press, sends } from "@/components/ui/press";
import { Tile } from "@/components/ui/tile";
import type { Stage } from "@/lib/agent/types";
import { namedIn, unnamed } from "@/lib/applications.mjs";
import { foundFor, inPlay, knownAt } from "@/lib/calls.mjs";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "@/lib/cv/upload.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";
import { focusHere } from "@/lib/use-opener";
import { useSaid } from "@/lib/use-said";
import { startPage } from "./paste-reply";

/** `told`: they gave this company that figure already. `now`: what to say when they ask what the person earns. `earns`: what the form of this company has on that. */
type Pay = { say: string; told: boolean; now: string; earns?: string };
type Entry = { n: string; company: string; title: string; stage: Stage; scam: string | null; stands: string[]; job: string[]; cv: { sent: boolean; opens: string | null } | null; pay: Pay; asks: string[] };
export type OnTheCall = { pay: Pay; notice: string | null; why: { say: string; own: string | null }; /** Their last career break, when there was one. `own`: what it was for. */ away: { dates: string; say: string; own: string | null } | null; asks: string[]; /** What no real recruiter asks for. */ fake: string[]; /** When they are taken. */ taken: { n: string; company: string; when: string }[]; applications: Entry[] };

/** More than this many at once is a list to read, and nobody reads one on the phone. */
const SHOWN = 4;

/** What stands in the field for it. A company nobody named has nothing to stand there. */
const nameOf = (entry?: Entry) => (!entry || entry.company === "?" ? "" : entry.company);

/** One thing they may be asked, and what to answer, large enough to read from where the phone is held. */
const Say = ({ when, children, more }: { when: string; children: React.ReactNode; more?: React.ReactNode }) => (
  <div className="py-3">
    <dt className="text-sm text-quiet">{when}</dt>
    <dd className="mt-1 text-pretty text-lg font-medium">{children}{more && <div className="mt-1 text-sm font-normal text-quiet">{more}</div>}</dd>
  </div>
);

const Fake = ({ signs }: { signs: string[] }) => <>
  <p>A real recruiter never asks you for:</p>
  <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-quiet">{signs.map((sign) => <li key={sign}>{sign}</li>)}</ul>
  <p className="mt-3">When one of these comes up, say that you will call back, and hang up. Pay nothing and send nothing. A real one can write to you from an address at the company.</p>
</>;

/** For while the phone is at their ear: who this is, what to say, and then what they said. `about`: the application they came from. */
export function CallScreen({ applications, about, pay, notice, why, away, asks, fake, taken }: OnTheCall & { about: string | null }) {
  const from = applications.find(({ n }) => n === about);
  const [typed, setTyped] = useState(nameOf(from));
  const [picked, setPicked] = useState(about);
  // Notes that wait to be saved are still about the company they were written for.
  useEffect(() => {
    const theirs = !about && localStorage.getItem(draftKey("call")) ? localStorage.getItem(draftKey("call-about")) : null;
    if (!theirs) return;
    const kept = applications.find(({ n }) => n === theirs);
    setPicked(kept?.n ?? null);
    setTyped(kept ? nameOf(kept) : theirs);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, before they pick another one
  const found = foundFor(applications, typed);
  const chosen = applications.find(({ n }) => n === picked) ?? found[0] ?? null;
  const said = typed.trim();
  // One press is less than two letters, so the likely companies are there before they type.
  const listed = said || chosen ? found : inPlay(applications);
  const who = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (picked !== about && document.activeElement === document.body) focusHere(who.current); }, [picked, about]);
  const stand = useRef<HTMLElement>(null);
  useSaid(`${said} ${chosen?.n}`, () => (who.current?.parentElement ?? stand.current)!.innerText);
  const own = chosen?.pay ?? pay;
  return (
    <div className="page-edge page-top pb-24"><div className="max-w-page">
      <Back href="/applications" label="Applications" />
      <h1 className="text-2xl font-semibold">A recruiter is calling</h1>
      <div className="mt-6 max-w-field">
        <Field label="Which company?"><Input type="search" value={typed} onChange={(event) => { setTyped(event.target.value); setPicked(null); }} autoFocus={!from} autoComplete="off" spellCheck={false} placeholder="Two letters are enough" className="text-lg" /></Field>
      </div>
      {listed.length > (said ? 1 : 0) && (
        <div role="group" aria-label="Which one is it?" className="mt-3 flex flex-wrap gap-2">
          {listed.slice(0, SHOWN).map((entry) => <Button key={entry.n} variant={!said || entry === chosen ? "secondary" : "ghost"} aria-pressed={entry === chosen} onClick={() => { setPicked(entry.n); if (!said) setTyped(nameOf(entry)); }} className="h-auto max-w-full whitespace-normal text-left">{said ? unnamed(`${entry.company}, ${entry.title}`) : entry.company}</Button>)}
          {listed.length > SHOWN && <p className="self-center text-sm text-quiet">And {listed.length - SHOWN} more. Type {said ? "another letter" : "two letters"}.</p>}
        </div>
      )}
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-aside">
        <div className="min-w-0 space-y-10">
          <section ref={stand} aria-label="Where you stand with them" className="empty:mb-0">
            {chosen ? <Stands entry={chosen} name={who} /> : said.length > 1 ? <p className="text-lg"><span className="font-semibold">I do not know {said} yet.</span> You have not applied there with me. What you can say is the same.</p> : null}
          </section>
          <section aria-labelledby="say">
            <h2 id="say" className="text-lg font-semibold">What you can say</h2>
            <dl className="divide-y divide-line">
              <Say when="When they ask what pay you want" more={own.told && "This is the figure you gave them already."}>&ldquo;{own.say}&rdquo;</Say>
              <Say when="When they ask what you earn now" more={own.earns && <>On their form you wrote: {own.earns}</>}>&ldquo;{own.now}&rdquo;</Say>
              <Say when="When you can start">{notice ? <>&ldquo;{notice}&rdquo;</> : <span className="font-normal">You have not told me. <Link href="/you#want" className="link">Tell me now</Link></span>}</Say>
              <Say when="Why you are looking" more={why.own && <>You told me: &ldquo;{why.own}&rdquo; Say it kindly, and in one sentence.</>}>&ldquo;{why.say}&rdquo;</Say>
              {away && <Say when={`When they ask about ${away.dates}`} more={<>{away.own && <>Your CV says: {away.own}. </>}You do not have to say more than that.</>}>&ldquo;{away.say}&rdquo;</Say>}
              <Say when="When you can talk again" more={taken.length > 0 && <>You are taken {taken.map(({ n, company, when }, at) => <span key={n}>{at > 0 && ", "}{when} ({company})</span>)}.</>}>&ldquo;Can you send me the day, the hour and who will be there by email?&rdquo;</Say>
            </dl>
          </section>
        </div>
        <div className="min-w-0 space-y-10">
          <section aria-labelledby="ask">
            <h2 id="ask" className="text-lg font-semibold">Good questions to ask</h2>
            <ol className="rows text-pretty">{(chosen?.asks ?? asks).map((ask) => <li key={ask}>{ask}</li>)}</ol>
          </section>
          {chosen ? <details><summary className="font-medium">Is it a real recruiter?</summary><div className="pl-5 pt-1 text-sm"><Fake signs={fake} /></div></details>
            : <section aria-labelledby="fake" className="rounded-2xl bg-soft px-5 py-4 text-sm"><h2 id="fake" className="mb-1 text-base font-semibold">Is it a real recruiter?</h2><Fake signs={fake} /></section>}
        </div>
      </div>
      <Notes chosen={chosen} said={said} applications={applications} pick={(entry) => { setPicked(entry.n); setTyped(nameOf(entry)); }} />
    </div></div>
  );
}

/** Where they stand with this company, and what the job is. */
function Stands({ entry: { n, company, title, scam, stands, job, cv }, name }: { entry: Entry; name: React.Ref<HTMLHeadingElement> }) {
  return (
    <div className="flex items-start gap-4">
      <Tile name={company} className="size-11 rounded-xl text-lg" />
      <div className="min-w-0 flex-1">
        <h2 ref={name} tabIndex={-1} className="text-xl font-semibold wrap-anywhere">{unnamed(company)}</h2>
        <p className="wrap-anywhere"><Link href={`/applications/${n}`} className="link">{title}</Link></p>
        {scam && <Note kind="problem" inText title={scam} className="mt-3" />}
        <p className="mt-3 text-pretty text-lg font-medium">{stands.join(" ")}</p>
        {job.map((line) => <p key={line} className="mt-2 text-pretty">{line}</p>)}
        {cv && <p className="mt-2 text-sm text-quiet">{cv.sent ? "They have the CV I wrote for this job" : "I wrote a CV for this job"}{cv.opens && <>, which opens with &ldquo;{cv.opens}&rdquo;</>}. <a href={`/api/applications/${n}/file`} target="_blank" rel="noreferrer" className="link">See it</a></p>}
      </div>
    </div>
  );
}

/** What they said, in any shape. It goes to the application it is about, or starts one, and I read it there as I read a message. */
function Notes({ chosen, said, applications, pick }: { chosen: Entry | null; said: string; applications: Entry[]; pick: (entry: Entry) => void }) {
  const router = useRouter();
  const [text, setText] = useDraft("call");
  /** They called about another job at that company. */
  const [other, setOther] = useState(false);
  const [them, setThem] = useState<{ company?: string; title?: string }>({});
  const [problem, setProblem] = useState<string | null>(null);
  const about = other ? null : chosen;
  useEffect(() => { if (text) localStorage.setItem(draftKey("call-about"), about?.n ?? (other ? "" : said)); }, [text, about?.n, other, said]);
  const guess = namedIn(text);
  const company = them.company ?? ((other && chosen?.company) || said || guess.company);
  const title = them.title ?? guess.title;
  const known = about || other ? undefined : knownAt(applications, company);
  const notes = useRef<HTMLTextAreaElement>(null);
  const change = (changes: typeof them) => { setThem({ ...them, ...changes }); setProblem(null); };
  const keep = async () => {
    if (text.trim().length > MAX_CV_SOURCE_CHARS) return setProblem(TOO_LONG);
    if (!about && !(company.trim() && title.trim())) return setProblem("Tell me the company and the job, so that I can start a page for it.");
    const made = about ? { n: about.n } : await startPage({ company, title });
    const wrong = "error" in made ? made.error : await askAgent("reply", made.n, `${about?.company ?? company.trim()}: read what they said`, { text, call: true });
    if (wrong || "error" in made) return setProblem(wrong);
    // The page I send them to keeps their words until I have read them.
    localStorage.setItem(draftKey(`wrote-${made.n}`), text);
    setText("");
    router.push(`/applications/${made.n}#next`);
  };
  return (
    <section aria-labelledby="notes" className="panel mt-10 bg-canvas">
      <h2 id="notes" className="text-xl font-semibold">What did they say?</h2>
      <form onSubmit={sends(keep)} className="mt-3 max-w-reading space-y-4">
        <Field label={about ? unnamed(`Your notes about ${about.company}, ${about.title}`) : "Your notes"} hint="Half sentences are fine. I put the next step in its place with its day, keep what they said about pay and rounds, and write a short message for you to send.">
          <Textarea ref={notes} value={text} onChange={(event) => { setText(event.target.value); setProblem(null); }} className="field-sizing-content max-h-64" placeholder="Next round Friday 4 pm with the team lead, 3 rounds, budget 40 fixed" />
        </Field>
        {chosen && <p><Press type="button" onClick={() => setOther(!other)} className="link-alone text-sm">{other ? unnamed(`It was about ${chosen.title}`) : "It was about another job"}</Press></p>}
        {!about && (
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <Field label="The company, or the agency"><Input value={company} maxLength={120} autoComplete="off" onChange={(event) => change({ company: event.target.value })} /></Field>
            <Field label="The title of the job"><Input value={title} maxLength={120} autoComplete="off" onChange={(event) => change({ title: event.target.value })} /></Field>
          </div>
        )}
        {known && <p className="text-pretty">You have a page for {known.company} already: {known.title}. <Press type="button" onClick={() => { notes.current?.focus(); pick(known); }} className="link">It was about that job</Press></p>}
        {problem && <Note kind="problem" title={problem} />}
        <Button type="submit" disabled={!text.trim()}>Save what they said</Button>
      </form>
    </section>
  );
}
