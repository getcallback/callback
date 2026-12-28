"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { backTo } from "@/components/ui/pick-list";
import { cn } from "@/lib/cn";
import { unsaved } from "@/lib/unsaved.mjs";
import { yearsWords } from "@/lib/you/start.mjs";
import { Ask } from "./ask";
import type { Act } from "./first-meeting";
import { CvAsRead } from "./introduction";
import { progress } from "./looking";
import { Noted } from "./talk";
import { Title } from "./title";
import type { Meeting } from "./types";

const WHO_SEES: Record<string, string> = { pay: "I write this when an application asks", lowest: "I never write this in an application" };

/** Everything I will act on, on one page. Any line opens where it stands. Back goes to the introduction, where their CV is. */
export function Plan({ view, act, busy, error, onStart }: { view: Meeting; act: Act; busy: boolean; error: string | null; onStart: () => void }) {
  const { questions, facts, jobs, missing, look, behind } = view;
  const [open, setOpen] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const close = () => { backTo(list.current!, open!); setOpen(null); };
  const [going, setGoing] = useState(false);
  const about = useRef<HTMLDetailsElement>(null);
  /** What I could not find comes first, where nobody can miss it. It stays there while they fill it in, and is only wrong once they go on without it. */
  const [incomplete] = useState(missing.length ? (view.told ? "A few details you have not given me" : "A few details I could not find on your CV") : !facts.contact.phone && (view.told ? "You gave me no phone number" : "Your CV gives no phone number"));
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
    } else if (!(await act({ do: "go", without }))) {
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
  if (fresh && !pending) setFresh(false);
  const waits = fresh && pending;
  const failed = questions.find((q) => q.problem);
  // Once it is theirs to change by hand it stays, so nothing they write in it goes when I get my own correction in.
  const [byHand, setByHand] = useState(false);
  if (!byHand && behind && !behind.working && !behind.problem?.limit) setByHand(true);
  const [clash, setClash] = useState(false);
  const looking = progress(look);
  const who = (
    <details ref={about} open={Boolean(incomplete) || undefined} className={cn("border-line [&_:is(summary,input)]:scroll-mb-40", incomplete ? "mt-6 border-b" : "border-y")}>
      <summary className="press py-3 text-sm font-medium hover:text-link">{incomplete || `Your name, ${[facts.contact.phone ? "email, phone" : "email", (facts.years || facts.doctorate) && yearsWords({ years: facts.years ?? 0, doctorate: facts.doctorate })].filter(Boolean).join(" and ")}, as employers will see them`}</summary>
      <div className="grid gap-x-4 gap-y-4 pb-6 pt-1 sm:grid-cols-2">
        {field("name", "Name", facts.contact.full_name, (value) => ({ contact: { full_name: value } }), { autoComplete: "name" })}
        {field("email", "Email", facts.contact.email, (value) => ({ contact: { email: value } }), { type: "email", autoComplete: "email" })}
        {field("phone", "Phone (optional)", facts.contact.phone, (value) => ({ contact: { phone: value } }), { type: "tel", autoComplete: "tel" })}
        {field("country", "Country you live in", facts.country, (value) => ({ country: value }), { autoComplete: "country-name" })}
        {field("years", "Years of experience", facts.years === null ? "" : String(facts.years), (value) => ({ years: value === "" ? null : Number(value) }), { inputMode: "decimal", hint: `Paid work in software, data or research${facts.doctorate ? ", with the years of your doctorate" : ""}. Other jobs stay on your CV` })}
        {undated.map((i) => jobs[i] && <div key={i} className="contents">{field(`dates-${i}`, `When were you at ${jobs[i].company}?`, jobs[i].dates, (dates) => ({ do: "dates", company: jobs[i].company, role: jobs[i].role, was: jobs[i].dates, dates }), { hint: `As ${jobs[i].role}. The years are enough, such as “2020 - 2022”` })}</div>)}
        {/* Only to put right what I heard. Nobody is asked for it here. */}
        {facts.current && field("current", "What you earn now, or earned last", facts.current, (value) => ({ current: value }), { hint: "Private. I never write it in an application" })}
      </div>
    </details>
  );
  return (
    <>
      {/* Not off while something saves: leaving a field saves it, and this press is what leaves it. */}
      <div className="-ml-3 mb-3"><Button size="sm" variant="ghost" disabled={going} onClick={onStart}>Back</Button></div>
      <Title key={String(waits)}>{waits ? "One moment, I am reading your answer" : "Is all of this right?"}</Title>
      {behind && (behind.working ? <Note title="I am putting what you corrected into your CV. It takes up to a minute." className="mt-6" />
        : <Note kind={behind.problem?.limit ? "plain" : "problem"} title="I have not put what you corrected into your CV yet." className="mt-6" action={!behind.problem?.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{behind.problem?.limit ? "Try now" : "Try again"}</Button>}>
          {behind.problem?.message}{!behind.problem?.limit && " You can change your CV yourself below, or go on without it."}
        </Note>)}
      {byHand && <CvAsRead view={view} act={act} busy={busy} clash={clash} onClash={setClash} />}
      {incomplete && who}
      {/* The button stays at the bottom, so what has the focus stops above it. */}
      <ul ref={list} className={cn("divide-y divide-line [&_:is(button,input,textarea)]:scroll-mb-40", !incomplete && "mt-6")}>
        {questions.filter((q) => !q.follows).map((q) => (
          <li key={q.id}>
            {open === q.id ? (
              <div className="py-4" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
                <h2 className="mb-3 font-semibold">{q.ask}</h2>
                <Ask q={q} busy={busy} button="Save" onAnswer={async (given) => { const next = await act({ do: "answer", id: q.id, ...given }); if (next) close(); return next; }}><Button variant="ghost" className="order-last" onClick={close}>Cancel</Button></Ask>
              </div>
            ) : (
              <button type="button" data-row={q.id} onClick={() => setOpen(q.id)} className="row -mx-3 grid w-[calc(100%+1.5rem)] grid-cols-ends items-baseline gap-x-6 py-3 text-left sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                <span className="text-sm text-quiet max-sm:col-span-2">{q.name}</span>
                <span className="min-w-0"><span className="block text-pretty break-words"><Noted q={q} /></span>{WHO_SEES[q.id] && /\d/.test(q.words) && <span className="block text-xs text-quiet">{WHO_SEES[q.id]}</span>}{q.known && q.id.startsWith("permit:") && <span className="block text-xs text-quiet">I took this from {view.told ? "what you told me" : "your CV"} and where you live. Change it if it is wrong.</span>}</span>
                <span className="text-sm text-quiet">Change</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {!incomplete && who}
      {error && !stuck && !clash && <Note kind="problem" title={error} className="mt-6" />}
      {failed && !error && <Note kind={failed.limit ? "plain" : "problem"} title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={!failed.final && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act({ do: "retry" })}>{failed.limit ? "Try now" : "Try again"}</Button>} />}
      <div className="sticky bottom-0 mt-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-page before:to-transparent flex flex-wrap items-center gap-x-4 gap-y-2 bg-page py-4 md:bottom-2">
        {/* An open answer has its own button. Going on over it would lose what they are writing there. */}
        {open !== null ? null : behind && !behind.working && !pending && !going ? <Button variant="secondary" disabled={busy} onClick={() => go(true)}>Go on without my correction</Button>
          : <Button disabled={going || pending || Boolean(behind)} onClick={() => go()}>{going ? "Starting" : pending ? "Saving your answer" : "Yes, get my first application ready"}</Button>}
        {looking && <p className="min-w-0 flex-1 basis-64 text-sm text-quiet">{looking}</p>}
      </div>
    </>
  );
}
