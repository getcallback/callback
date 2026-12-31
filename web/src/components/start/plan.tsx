"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Keep, Lines } from "@/components/today/questions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { backTo } from "@/components/ui/pick-list";
import { cn } from "@/lib/cn";
import { unsaved } from "@/lib/unsaved.mjs";
import { useCommand } from "@/lib/use-command";
import { yearsWords } from "@/lib/you/start.mjs";
import { Ask } from "./ask";
import type { Act } from "./first-meeting";
import { CvAsRead } from "./introduction";
import { progress, some, stepOf } from "./looking";
import { Mornings } from "./mornings";
import { Posts } from "./posts";
import { Foot, InView, Place } from "./room";
import { Noted } from "./talk";
import { Title } from "./title";
import type { Meeting, Question } from "./types";

const WHO_SEES: Record<string, string> = { pay: "I write this when an application asks.", lowest: "I never write this in an application." };

/** Everything I will act on, on one page. Any line opens where it stands. Back goes to the last question. */
export function Plan({ view, act, busy, error, nth, onNext, onJob, onBack }: { view: Meeting; act: Act; busy: boolean; error: string | null; /** "9 of 9". */ nth: string; /** To a question that came up here. */ onNext: () => void; /** To give me the job they want once more. */ onJob: () => void; onBack: () => void }) {
  const { questions, facts, jobs, missing, look, behind, door } = view;
  const [open, setOpen] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = () => { const row = open!; flushSync(() => setOpen(null)); backTo(list.current!, row); }; // the row has to stand there before the keyboard can go to it
  const [going, setGoing] = useState(false);
  const about = useRef<HTMLDetailsElement>(null);
  /** What I could not find comes first, where nobody can miss it. It stays there while they fill it in, and is only wrong once they go on without it. */
  const [incomplete] = useState(missing.length ? (view.told ? "A few details you have not given me" : "A few details I could not find on your CV") : "");
  /** The phone number alone is one box, and not all of their details. */
  const [noPhone] = useState(!missing.length && !facts.contact.phone);
  /** The jobs without dates. A field stays when it is filled in, for a second thought. */
  const [undated] = useState(() => jobs.flatMap(({ dates }, i) => (dates ? [] : [i])));
  const [tried, setTried] = useState(false);
  // Leaving a field saves it. Pressing the main button is leaving a field too, so it waits for that, and goes nowhere without it.
  const [details] = useState(() => unsaved((change) => act({ do: "details", ...change }).then(Boolean)));
  /** The field that would not save. `error` says why. */
  const [stuck, setStuck] = useState<string | null>(null);
  const save = async (key: string, change: Record<string, unknown>) => setStuck((await details.save(key, change)) ? null : key);
  const go = async (without = false) => {
    setGoing(true);
    const left = await details.settle();
    setStuck(left);
    if (left) {
      setGoing(false);
      const field = document.querySelector<HTMLElement>(`[name=${left}]`);
      if (field && about.current?.contains(field)) about.current.open = true;
      field?.focus();
    } else if (more) onNext();
    else if (!(await act({ do: "go", without }))) {
      setGoing(false);
      setTried(true);
      if (about.current && missing.length) { about.current.open = true; about.current.querySelector<HTMLElement>(`[name=${missing[0]}]`)?.focus(); }
    }
  };
  const field = (key: string, label: string, value: string, change: (value: string) => Record<string, unknown>, rest: React.InputHTMLAttributes<HTMLInputElement> & { hint?: string } = {}) => {
    const { hint, ...input } = rest;
    const needed = tried && missing.includes(key);
    return (
      <Field label={label} hint={hint} error={stuck === key && error ? error : needed ? "I need this one" : undefined} empty={stuck !== key}>
        <Input name={key} defaultValue={value} aria-invalid={stuck === key || needed} onBlur={(event) => { const now = event.target.value.trim(); if (now !== value || details.has(key)) void save(key, { ...change(now), from: value }); }} {...input} />
      </Field>
    );
  };
  const pending = questions.some((q) => q.pending);
  // The answer they just gave can lead to one more question. So until I have read it, this is not yet the last page.
  const [fresh, setFresh] = useState(true);
  const more = view.moment === "talk";
  /** The pages that are still open. */
  const waiting = new Set(questions.filter((q) => !q.answered).map(stepOf)).size;
  if (fresh && !pending && !more) setFresh(false);
  const next = useEffectEvent(onNext);
  useEffect(() => { if (fresh && !pending && more) next(); }, [fresh, pending, more]);
  const waits = fresh && pending;
  const failed = questions.find((q) => q.problem);
  // Once it is theirs to change by hand it stays, so nothing they write in it goes when I get my own correction in.
  const [byHand, setByHand] = useState(false);
  if (!byHand && behind && !behind.working && !behind.problem?.limit) setByHand(true);
  const [clash, setClash] = useState(false);
  const [editing, setEditing] = useState(false);
  /** The boxes that are open under their lines. */
  const [writing, setWriting] = useState(0);
  const onWriting = useCallback((by: 1 | -1) => setWriting((open) => open + by), []);
  const keepLine: Keep = async ({ id, value, words }) => {
    const next = await act({ do: "line", id, value, said: words });
    return { data: (next && "unsaid" in next && next.unsaid?.lines?.find((line) => line.id === id)) || null, error: next ? null : "" };
  };
  // They stand under all the lines, and the button is in view long before them.
  const looking = !waits && look.posts.length && look.posts.every(({ want }) => want === null) ? "At the end of this page are a few real jobs I found, for a quick yes or no." : progress(look);
  const button = more ? "Next" : "Yes, get my first application ready";
  const keys = useCommand(open === null && !writing && !going && !pending && !behind && { id: "open", title: button, main: true, run: () => go() });
  const phone = (hint?: string) => field("phone", "Phone (optional)", facts.contact.phone, (value) => ({ contact: { phone: value } }), { type: "tel", autoComplete: "tel", hint });
  const who = (
    <details ref={about} open={Boolean(incomplete) || undefined} className={cn("border-line [&_:is(summary,input)]:scroll-mb-40", incomplete ? "mt-6 border-b" : "border-y")}>
      <summary className="py-3 text-sm font-medium hover:text-link">{incomplete || `Your name, ${[facts.contact.phone && !noPhone ? "email, phone" : "email", (facts.years || facts.doctorate) && yearsWords({ years: facts.years ?? 0, doctorate: facts.doctorate })].filter(Boolean).join(" and ")}, as employers will see them`}</summary>
      <div className="grid gap-x-4 gap-y-4 pb-6 pt-1 @sentence:grid-cols-2">
        {field("name", "Name", facts.contact.full_name, (value) => ({ contact: { full_name: value } }), { autoComplete: "name" })}
        {field("email", "Email", facts.contact.email, (value) => ({ contact: { email: value } }), { type: "email", autoComplete: "email" })}
        {!noPhone && phone()}
        {field("country", "Country you live in", facts.country, (value) => ({ country: value }), { autoComplete: "country-name" })}
        {field("years", "Years of experience", facts.years === null ? "" : String(facts.years), (value) => ({ years: value === "" ? null : Number(value) }), { inputMode: "decimal", hint: `Paid work in software, data or research${facts.doctorate ? ", with the years of your doctorate" : ""}. Other jobs stay on your CV` })}
        {undated.map((i) => jobs[i] && <div key={i} className="contents">{field(`dates-${i}`, `When were you at ${jobs[i].company}?`, jobs[i].dates, (dates) => ({ do: "dates", company: jobs[i].company, role: jobs[i].role, was: jobs[i].dates, dates }), { hint: `As ${jobs[i].role}. The years are enough, such as “2020 - 2022”` })}</div>)}
        {/* Only to put right what I heard. Nobody is asked for it here. */}
        {facts.current && field("current", "What you earn now, or earned last", facts.current, (value) => ({ current: value }), { hint: "Private. I never write it in an application" })}
      </div>
    </details>
  );
  // What I read elsewhere comes last: each wish they ticked there has a line of its own.
  const lines = questions.filter((q) => q.answered && !q.follows).toSorted((a, b) => Number(a.page?.id === "leads") - Number(b.page?.id === "leads"));
  /** What they went past holds nothing to check, so it stands folded under the rest. */
  const leftOpen = lines.filter((q) => q.open);
  const line = (q: Question) => (
    <li key={q.id}>
      {open === q.id ? (
        <div className="py-4" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
          <h2 className="mb-3 font-semibold">{q.ask}</h2>
          <Ask q={q} busy={busy} button="Save" onAnswer={async (given) => { const next = await act({ do: "answer", id: q.id, asked: q.ask, ...given }); if (next) close(); return next; }}><Button variant="ghost" className="order-last" onClick={close}>Cancel</Button></Ask>
        </div>
      ) : (
        <button type="button" data-row={q.id} onClick={() => setOpen(q.id)} className="row -mx-3 grid w-[calc(100%+1.5rem)] grid-cols-ends items-baseline gap-x-6 py-3 text-left @sentence:grid-cols-[10rem_minmax(0,1fr)_auto]">
          <span className="text-sm text-quiet @max-sentence:col-span-2">{q.name}</span>
          <span className="min-w-0"><span className="block text-pretty break-words"><Noted q={q} /></span>{WHO_SEES[q.id] && /\d/.test(q.words) && <span className="block text-xs text-quiet">{WHO_SEES[q.id]}</span>}{q.known && q.id.startsWith("permit:") && <span className="block text-xs text-quiet">From {view.told ? "what you told me" : "your CV"} and where you live.</span>}</span>
          <span className="text-sm text-quiet">Change</span>
        </button>
      )}
    </li>
  );
  return (
    <>
      {/* Not off while something saves: leaving a field saves it, and this press is what leaves it. */}
      <Place nth={waits ? "" : nth} busy={going} onBack={onBack} />
      <Title key={String(waits)}>{waits ? "One moment, I am reading your answer" : "Last: is all of this right?"}</Title>
      {behind && (behind.working ? <Note title="I am correcting your CV. It takes up to a minute." className="mt-6" />
        : <Note kind={behind.problem?.limit ? "plain" : "problem"} title="I have not put what you corrected into your CV yet." className="mt-6" action={!behind.problem?.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{behind.problem?.limit ? "Try now" : "Try again"}</Button>}>
          {behind.problem?.message}{!behind.problem?.limit && " You can change your CV yourself below, or continue without it."}
        </Note>)}
      {door?.kind === "job" && door.problem && <Note kind="problem" title="I could not read the job you want." className="mt-6" action={<Button size="sm" variant="secondary" disabled={going} onClick={onJob}>Give me its text</Button>}>{door.problem}</Note>}
      {door?.kind === "job" && door.name && <p className="mt-3 text-pretty text-quiet">I have read the job you want: {door.name}. I write for that one first.</p>}
      {view.more?.problem && <p className="mt-3 text-pretty text-quiet">{view.more.problem}</p>}
      {byHand && <CvAsRead view={view} act={act} busy={busy} clash={clash} onClash={setClash} onOpen={setEditing} />}
      {incomplete && who}
      {noPhone && <div className="mt-6 max-w-field">{phone(view.told ? "You gave me none." : "Your CV gives none.")}</div>}
      {/* Not while a correction goes in: it would write over what they press here. */}
      {view.unsaid && !behind && <section className="mt-6 rounded-2xl bg-soft px-5 py-4 [&_:is(button,textarea)]:scroll-mb-40"><Lines question={view.unsaid} heading="h2" keep={keepLine} onWriting={onWriting} /></section>}
      {/* The button stays at the bottom, so what has the focus stops above it. */}
      <ul role="list" ref={list} className={cn("divide-y divide-line [&_:is(button,input,textarea)]:scroll-mb-40", !incomplete && "mt-6")}>
        {lines.filter((q) => !leftOpen.includes(q)).map(line)}
        {leftOpen.length > 0 && <li><details><summary className="py-3 text-sm font-medium hover:text-link">{some(leftOpen.length, "question", "questions")} you left open</summary><ul role="list" className="divide-y divide-line">{leftOpen.map(line)}</ul></details></li>}
      </ul>
      {!incomplete && who}
      {!waits && <Mornings />}
      {/* They stay when one more question comes up, because they may be on one of them. Never off while something saves: leaving the box saves it, and a press here can be what leaves it. */}
      {!waits && <Posts posts={look.posts} stuck={stuck} error={error} say={(id, want, why) => void save(`post-${id}`, { do: "post", id, want, why })} />}
      {error && !stuck && !clash && <InView className="mt-6"><Note kind="problem" title={error} /></InView>}
      {failed && !error && <Note kind={failed.limit ? "plain" : "problem"} title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={!failed.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{failed.limit ? "Try now" : "Try again"}</Button>} />}
      <Foot>
        {/* An open answer has its own button. Going on over it would lose what they are writing there. */}
        {open !== null || editing || writing ? null : behind && !behind.working && !pending && !going ? <Button variant="secondary" disabled={busy} onClick={() => go(true)}>Continue without my correction</Button>
          : <Button disabled={going || pending || Boolean(behind)} aria-keyshortcuts={keys} onClick={() => go()}>{going ? "Starting" : pending ? "Saving your answer" : button}</Button>}
        {(more || looking) && <p className="w-full text-pretty text-sm text-quiet">{more ? (waiting === 1 ? "I have one more question for you." : `I have ${some(waiting, "question", "questions")} more for you.`) : looking}</p>}
      </Foot>
    </>
  );
}
