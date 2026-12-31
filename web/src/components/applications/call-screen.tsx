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
import { Tabs } from "@/components/ui/tabs";
import { Tile } from "@/components/ui/tile";
import type { Stage } from "@/lib/agent/types";
import { namedIn, unnamed } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { foundFor, inPlay, knownAt } from "@/lib/calls.mjs";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "@/lib/cv/upload.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";
import { focusHere } from "@/lib/use-opener";
import { useSaid } from "@/lib/use-said";
import { startPage } from "./paste-reply";

/** `told`: they gave this company that figure already. `now`: what to say when they ask what the person earns. `earns`: what the form of this company has on that. */
type Pay = { say: string; /** The part of `say` that is the pay. */ figure: string | null; told: boolean; now: string; earns?: string };
/** `open`: what is still to settle. `done`: they have signed, so pay, notice and why they look are no subject any more. */
type About = { say: string[]; open: string[]; asks: string[]; done?: boolean };
type Entry = { n: string; company: string; title: string; stage: Stage; scam: string | null; stands: string[]; job: string[]; cv: { sent: boolean; opens: string | null } | null; pay: Pay; asks: string[]; /** They have an offer there, or have signed, so the call is about that. */ offer: About | null };
export type OnTheCall = { pay: Pay; notice: string | null; why: { say: string; own: string | null }; /** Their last career break, when there was one. `own`: what it was for. */ away: { dates: string; say: string; own: string | null } | null; asks: string[]; /** What no real recruiter asks for. */ fake: string[]; /** What to tell anybody who calls once they have signed. */ signed: About | null; /** When they are taken. */ taken: { n: string; company: string; when: string }[]; applications: Entry[] };

/** More than this many at once is a list to read, and nobody reads one on the phone. */
const SHOWN = 4;

type Part = "say" | "ask" | "notes";
const PARTS: [Part, string][] = [["say", "Say"], ["ask", "Ask"], ["notes", "Notes"]];

/** What stands in the field for it. A company nobody named has nothing to stand there. */
const nameOf = (entry?: Entry) => (!entry || entry.company === "?" ? "" : entry.company);

/** Their sentence, with the part that the eye has to find first in bold. */
const Aloud = ({ say, mark }: { say: string; mark?: string | null }) => {
  const at = mark ? say.indexOf(mark) : -1;
  return at < 0 ? <>&ldquo;{say}&rdquo;</> : <>&ldquo;{say.slice(0, at)}<strong>{mark}</strong>{say.slice(at + mark!.length)}&rdquo;</>;
};

/** The two things every recruiter asks, large enough to read from where the phone is held. */
const First = ({ when, children, more }: { when: string; children: React.ReactNode; more?: React.ReactNode }) => (
  <div className="min-w-0 rounded-2xl bg-soft px-4 py-3">
    <dt className="text-sm text-quiet">{when}</dt>
    <dd className="mt-1 text-pretty text-lg @sentence/page:@max-field:text-base">{children}{more && <span className="mt-1 block text-sm text-quiet">{more}</span>}</dd>
  </div>
);
/** What else they may ask. */
const Say = ({ when, children, more }: { when: string; children: React.ReactNode; more?: React.ReactNode }) => (
  <div className="grid gap-x-4 py-2 @field:grid-cols-names">
    <dt className="text-sm text-quiet">{when}</dt>
    <dd className="text-pretty text-sm @field:text-base">{children}{more && <span className="block text-xs text-quiet">{more}</span>}</dd>
  </div>
);

/** `open`: I do not know who this is. */
function Real({ signs, open, className }: { signs: string[]; open: boolean; className?: string }) {
  const words = <>
    <p>A real recruiter never asks you for:</p>
    <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-quiet">{signs.map((sign) => <li key={sign}>{sign}</li>)}</ul>
    <p className="mt-3">When one of these comes up, say that you will call back, and hang up. Pay nothing and send nothing. A real one can write to you from an address at the company.</p>
  </>;
  return open
    ? <section aria-label="Is it a real recruiter?" className={cn("rounded-2xl bg-soft px-4 py-3 text-sm", className)}><h2 className="mb-1 text-base font-semibold">Is it a real recruiter?</h2>{words}</section>
    : <details className={className}><summary className="text-sm font-medium">Is it a real recruiter?</summary><div className="pl-5 pt-1 text-sm">{words}</div></details>;
}

/** What the job is, and the CV that they have. */
const Job = ({ entry: { n, job, cv }, className }: { entry: Entry; className?: string }) => (job.length > 0 || cv) && (
  <p className={cn("text-pretty text-sm text-quiet", className)}>{job.join(" ")} {cv && <>{cv.sent ? "They have the CV I wrote for this job" : "I wrote a CV for this job"}{cv.opens && <>, which opens with &ldquo;{cv.opens}&rdquo;</>}. <a href={`/api/applications/${n}/file`} target="_blank" rel="noreferrer" className="link">See it</a></>}</p>
);

/** For while the phone is at their ear: who this is, what to say, and then what they said. `about`: the application they came from. */
export function CallScreen({ applications, about, pay, notice, why, away, asks, fake, taken, signed }: OnTheCall & { about: string | null }) {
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
  const offer = chosen ? chosen.offer : signed;
  const questions = offer?.asks ?? chosen?.asks ?? asks;
  const notes = useRef<HTMLTextAreaElement>(null);
  /** With less room one part shows at a time. Notes stand beside the others as soon as they fit there. */
  const [part, setPart] = useState<Part>("say");
  const shows = (id: Part) => cn(part !== id && (id === "notes" ? "@max-sentence/page:hidden" : id === "say" && part === "notes" ? "@max-sentence/page:hidden" : "@max-beside/page:hidden"));
  const onEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault(); // or the line break goes into their notes
    // They have found who it is, so the next thing they type is what is said. On a phone the keyboard would cover what to say.
    if (notes.current?.checkVisibility() && !matchMedia("(pointer: coarse)").matches) notes.current.focus();
    else event.currentTarget.blur();
  };
  return (
    <div className="page-edge page-top pb-12"><div className="max-w-page">
      {/* What they read stands at the left, and what they type at the right. */}
      <div className="grid gap-x-8 gap-y-4 @sentence/page:grid-cols-ends @beside/page:grid-cols-aside @beside/page:gap-x-12 @beside/page:grid-rows-[auto_auto_1fr] @beside/page:gap-y-5">
        {/* The toolbar of the window on a Mac has both, so there they take no place, and the company begins at the top. */}
        <div className="in-data-[window=mac]:sr-only">
          <Back href="/applications" label="Applications" />
          <h1 className="text-2xl font-semibold finger:min-h-11 finger:content-center">A recruiter is calling</h1>
        </div>
        <Field label="Which company?" className="self-end max-w-field @sentence/page:w-64 @beside/page:col-start-2 @beside/page:row-start-1 @beside/page:w-auto"><Input type="search" value={typed} onChange={(event) => { setTyped(event.target.value); setPicked(null); }} onKeyDown={onEnter} autoFocus={!from} autoComplete="off" spellCheck={false} enterKeyHint="done" placeholder="Two letters are enough" className="text-lg" /></Field>
        <section ref={stand} aria-label="Where you stand with them" className="min-w-0 space-y-4 @sentence/page:col-span-2 @beside/page:col-span-1 @beside/page:col-start-1 in-data-[window=mac]:@beside/page:row-span-2 in-data-[window=mac]:@beside/page:row-start-1">
          {listed.length > (said ? 1 : 0) && (
            <div role="group" aria-label="Which one is it?" className="flex flex-wrap gap-2">
              {listed.slice(0, SHOWN).map((entry) => <Button key={entry.n} variant={!said || entry === chosen ? "secondary" : "ghost"} aria-pressed={entry === chosen} onClick={() => { setPicked(entry.n); if (!said) setTyped(nameOf(entry)); }} className="h-auto max-w-full whitespace-normal text-left">{said ? unnamed(`${entry.company}, ${entry.title}`) : entry.company}</Button>)}
              {listed.length > SHOWN && <p className="self-center text-sm text-quiet">And {listed.length - SHOWN} more. Type {said ? "another letter" : "two letters"}.</p>}
            </div>
          )}
          {chosen ? <Stands entry={chosen} name={who} /> : said.length > 1 ? <p className="text-lg"><span className="font-semibold">I do not know {said} yet.</span> You have not applied there with me. What you can say is the same.</p> : null}
        </section>
        <div className="@container min-w-0 space-y-4">
          <Tabs label="What to show" value={part} options={PARTS} onChange={setPart} className="@beside/page:hidden @sentence/page:[&>:last-child]:hidden" />
          <section aria-labelledby="say" className={shows("say")}>
            <h2 id="say" className="sr-only">What you can say</h2>
            <dl className="grid gap-3 @sentence:grid-cols-2 @beside/page:grid-cols-2">
              {offer && offer.say.length > 0 ? <First when="What to say first">{offer.say.map((line) => <span key={line} className="mt-1 block first:mt-0">&ldquo;{line}&rdquo;</span>)}</First> : <First when="The pay you want" more={own.told && "This is the figure you gave them already."}><Aloud say={own.say} mark={own.figure} /></First>}
              {!offer?.done && <First when="When you can start">{notice ? <Aloud say={notice} mark={notice.match(/\d[\d.,]*\s[\p{L}]+/u)?.[0]} /> : <>You have not told me. <Link href="/you#want" className="link">Tell me now</Link></>}</First>}
            </dl>
            {!offer?.done && <dl className="mt-3 divide-y divide-line">
              <Say when="What you earn now" more={own.earns && <>On their form you wrote: {own.earns}</>}>&ldquo;{own.now}&rdquo;</Say>
              {!offer && <Say when="Why you are looking" more={why.own && <>You told me: &ldquo;{why.own}&rdquo; Say it kindly, and in one sentence.</>}>&ldquo;{why.say}&rdquo;</Say>}
              {!offer && away && <Say when={`About ${away.dates}`} more={<>{away.own && <>Your CV says: {away.own}. </>}You do not have to say more than that.</>}>&ldquo;{away.say}&rdquo;</Say>}
              <Say when="When you can talk again" more={taken.length > 0 && <>Already taken: {taken.slice(0, SHOWN).map(({ n, company, when }, at) => <span key={n}>{at > 0 && ", "}{when} ({company})</span>)}{taken.length > SHOWN ? <>, and {taken.length - SHOWN} more. <Link href="/interviews" className="link">See all</Link></> : "."}</>}>&ldquo;Can you send me the day, the hour and who will be there by email?&rdquo;</Say>
            </dl>}
          </section>
          <section aria-labelledby="ask" className={shows("ask")}>
            {chosen && <Job entry={chosen} className="mb-4 @sentence/page:hidden" />}
            {offer && offer.open.length > 0 && <div className="mb-4"><h2 className="font-semibold">Still open</h2><ul className="mt-1 list-disc space-y-1 pl-5 marker:text-quiet">{offer.open.map((what) => <li key={what}>{what}</li>)}</ul></div>}
            <h2 id="ask" className="font-semibold">{questions.length > 0 ? "Good questions to ask" : "Nothing to ask"}</h2>
            <ol role="list" className="mt-1 divide-y divide-line text-pretty">{questions.map((ask) => <li key={ask} className="py-1">{ask}</li>)}</ol>
          </section>
          <div className={cn("@sentence/page:hidden", part !== (chosen ? "ask" : "say") && "hidden")}><Real signs={fake} open={!chosen} /></div>
        </div>
        <div className={cn("min-w-0 @sentence/page:w-64 @beside/page:col-start-2 @beside/page:row-span-2 @beside/page:row-start-2 @beside/page:w-auto", shows("notes"))}>
          <Notes box={notes} autoFocus={Boolean(from)} onLed={() => setPart("notes")} chosen={chosen} said={said} applications={applications} pick={(entry) => { setPicked(entry.n); setTyped(nameOf(entry)); }} />
          <Real signs={fake} open={!chosen} className="mt-6 @max-sentence/page:hidden" />
        </div>
      </div>
    </div></div>
  );
}

/** Where they stand with this company. On a phone what the job is waits under Ask, because what to say comes first. */
function Stands({ entry, name }: { entry: Entry; name: React.Ref<HTMLHeadingElement> }) {
  const { n, company, title, scam, stands } = entry;
  return (
    <div className="flex items-start gap-4">
      <Tile name={company} className="size-11 rounded-xl text-lg" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 ref={name} tabIndex={-1} className="text-xl font-semibold wrap-anywhere">{unnamed(company)}</h2>
          <p className="wrap-anywhere"><Link href={`/applications/${n}`} className="link-alone">{title}</Link></p>
        </div>
        {scam && <Note kind="problem" inText title={scam} className="mt-3" />}
        <p className="mt-1 text-pretty font-medium">{stands.join(" ")}</p>
        <Job entry={entry} className="mt-1 @max-sentence/page:hidden" />
      </div>
    </div>
  );
}

/** What they said, in any shape. It goes to the application it is about, or starts one, and I read it there as I read a message. */
function Notes({ box: notes, autoFocus, onLed, chosen, said, applications, pick }: { box: React.RefObject<HTMLTextAreaElement | null>; autoFocus: boolean; /** "Go to" led them to their notes. */ onLed: () => void; chosen: Entry | null; said: string; applications: Entry[]; pick: (entry: Entry) => void }) {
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
  // "Go to" leads here. Notes that wait from an earlier call stay behind their tab, because what to say comes first when the phone rings.
  useEffect(() => {
    const led = () => { if (location.hash === "#notes") onLed(); };
    led();
    addEventListener("popstate", led);
    return () => removeEventListener("popstate", led);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps -- `onLed` only sets what shows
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
    <section aria-labelledby="notes" className="@container">
      <h2 id="notes" className="sr-only">What they say</h2>
      <form onSubmit={sends(keep)} className="space-y-3">
        <Field label={about ? unnamed(`Your notes about ${about.company}, ${about.title}`) : "Your notes"} hint="Half sentences are fine. They are kept while you type.">
          <Textarea ref={notes} autoFocus={autoFocus} value={text} onChange={(event) => { setText(event.target.value); setProblem(null); }} className="field-sizing-content max-h-[50dvh] min-h-40" placeholder={about?.offer ? "They can pay 47 fixed, start on 8 February, answer by Friday 8 January" : "Next round Friday 4 pm with the team lead, 3 rounds, budget 40 fixed"} />
        </Field>
        {!about && (other || text.trim()) && (
          <div className="grid items-end gap-3 @sentence:grid-cols-2">
            <Field label="The company, or the agency"><Input value={company} maxLength={120} autoComplete="off" onChange={(event) => change({ company: event.target.value })} /></Field>
            <Field label="The title of the job"><Input value={title} maxLength={120} autoComplete="off" onChange={(event) => change({ title: event.target.value })} /></Field>
          </div>
        )}
        {known && <p className="text-pretty">You have a page for {known.company} already: {known.title}. <Press type="button" onClick={() => { notes.current?.focus(); pick(known); }} className="link">It was about that job</Press></p>}
        {problem && <Note kind="problem" title={problem} />}
        <Button type="submit" disabled={!text.trim()}>Save what they said</Button>
        <p className="text-xs text-quiet">Then I put the next step in its place with its day, keep what they said about pay and rounds, and write a short message for you to send.</p>
        {chosen && <p><Press type="button" onClick={() => setOther(!other)} className="link-alone text-sm">{other ? unnamed(`It was about ${chosen.title}`) : "It was about another job"}</Press></p>}
      </form>
    </section>
  );
}
