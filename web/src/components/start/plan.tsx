"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { unsaved } from "@/lib/unsaved.mjs";
import { yearsWords } from "@/lib/you/start.mjs";
import { Ask, Choice } from "./ask";
import type { Act } from "./first-meeting";
import { progress } from "./looking";
import { Noted } from "./talk";
import { Title } from "./title";
import type { Meeting } from "./types";

const WHO_SEES: Record<string, string> = { pay: "I write this when an application asks", lowest: "I never write this in an application" };
const STARTS: [number, string][] = [[0, "Now"], [30, "In 1 month"], [60, "2 months"], [90, "3 months"]];

/** Everything I will act on, on one page. Any line opens where it stands. */
export function Plan({ view, act, busy, error }: { view: Meeting; act: Act; busy: boolean; error: string | null }) {
  const { questions, facts, missing, market, look } = view;
  const [open, setOpen] = useState<string | null>(null);
  const [going, setGoing] = useState(false);
  const about = useRef<HTMLDetailsElement>(null);
  // Leaving a field saves it. Pressing the main button is leaving a field too, so it waits for that, and goes nowhere without it.
  const [details] = useState(() => unsaved((change) => act({ do: "details", ...change }).then(Boolean)));
  /** The field that would not save. `error` says why. */
  const [stuck, setStuck] = useState<string | null>(null);
  const save = async (key: string, change: Record<string, unknown>) => setStuck((await details.save(key, change)) ? null : key);
  const go = async () => {
    setGoing(true);
    const left = await details.settle();
    setStuck(left);
    if (left) {
      setGoing(false);
      const field = document.querySelector<HTMLElement>(`[name=${left}]`);
      if (field && about.current?.contains(field)) about.current.open = true;
      field?.focus();
    } else if (!(await act({ do: "go", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }))) {
      setGoing(false);
      if (about.current && missing.length) { about.current.open = true; about.current.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }
    }
  };
  const field = (key: string, label: string, value: string, change: (value: string) => Record<string, unknown>, rest: React.InputHTMLAttributes<HTMLInputElement> & { hint?: string } = {}) => {
    const { hint, ...input } = rest;
    return (
      <Field label={label} hint={hint} error={stuck === key && error ? error : missing.includes(key) ? "I need this one" : undefined} empty={stuck !== key}>
        <Input name={key} defaultValue={value} aria-invalid={stuck === key || missing.includes(key)} onBlur={(event) => { const now = event.target.value.trim(); if (now !== value || details.has(key)) void save(key, { ...change(now), from: value }); }} {...input} />
      </Field>
    );
  };
  const pending = questions.some((q) => q.pending);
  const failed = questions.find((q) => q.problem);
  const looking = progress(look);
  return (
    <>
      <Title>This is what I will work with</Title>
      {market && <p className="mt-3 text-pretty text-quiet">{market}</p>}
      {/* The button stays at the bottom, so what has the focus stops above it. */}
      <ul className="mt-6 divide-y divide-line [&_:is(button,input,textarea)]:scroll-mb-40">
        {questions.filter((q) => !q.follows).map((q) => (
          <li key={q.id}>
            {open === q.id ? (
              <div className="py-4">
                <h2 className="mb-3 font-semibold">{q.ask}</h2>
                <Ask q={q} busy={busy} button="Save" onAnswer={async (given) => { const next = await act({ do: "answer", id: q.id, ...given }); if (next) setOpen(null); return next; }}><Button variant="ghost" className="order-last" onClick={() => setOpen(null)}>Cancel</Button></Ask>
              </div>
            ) : (
              <button type="button" onClick={() => setOpen(q.id)} className="row -mx-3 grid w-[calc(100%+1.5rem)] grid-cols-ends items-baseline gap-x-6 py-3 text-left sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                <span className="text-sm text-quiet max-sm:col-span-2">{q.name}</span>
                <span className="min-w-0"><span className="block text-pretty break-words"><Noted q={q} /></span>{WHO_SEES[q.id] && /\d/.test(q.words) && <span className="block text-xs text-quiet">{WHO_SEES[q.id]}</span>}</span>
                <span className="text-sm text-quiet">Change</span>
              </button>
            )}
          </li>
        ))}
        <li className="grid items-baseline gap-x-6 gap-y-2 py-3 sm:grid-cols-names">
          <span className="text-sm text-quiet">Can start</span>
          <span role="group" aria-label="When could you start?" className="flex flex-wrap gap-2">
            {[...STARTS, ...(facts.notice === null || STARTS.some(([days]) => days === facts.notice) ? [] : [[facts.notice, `In ${facts.notice} days`] as [number, string]])].map(([days, words]) => <Choice key={days} on={facts.notice === days} className="px-3 text-sm" onClick={() => save("start", { notice: days })}>{words}</Choice>)}
            {stuck === "start" && error && <span id="start-problem" role="alert" className="w-full text-sm font-medium text-problem">{error}</span>}
            <Input key={facts.start} name="start" defaultValue={facts.start} placeholder="June 2027" aria-label="Or another month, day or event" aria-invalid={stuck === "start"} aria-describedby={stuck === "start" ? "start-problem" : undefined} className="min-w-64 flex-1 text-sm" onBlur={(event) => { const now = event.target.value.trim(); if (now && (now !== facts.start || details.has("start"))) void save("start", { start: now }); }} />
          </span>
        </li>
      </ul>
      <details ref={about} open={missing.length > 0 || undefined} className="border-y border-line [&_:is(summary,input)]:scroll-mb-40">
        <summary className="press py-3 text-sm font-medium hover:text-link">{missing.length ? "A few details I could not find on your CV" : `Your name, ${facts.contact.phone ? "email, phone" : "email"} and ${yearsWords({ years: facts.years ?? 0, doctorate: facts.doctorate })}, as employers will see them${facts.contact.phone ? "" : ". Your CV gives no phone number"}`}</summary>
        <div className="grid gap-x-4 gap-y-4 pb-6 pt-1 sm:grid-cols-2">
          {field("name", "Name", facts.contact.full_name, (value) => ({ contact: { full_name: value } }), { autoComplete: "name" })}
          {field("email", "Email", facts.contact.email, (value) => ({ contact: { email: value } }), { type: "email", autoComplete: "email" })}
          {field("phone", "Phone", facts.contact.phone, (value) => ({ contact: { phone: value } }), { type: "tel", autoComplete: "tel" })}
          {field("country", "Country you live in", facts.country, (value) => ({ country: value }), { autoComplete: "country-name" })}
          {field("years", "Years of experience", facts.years === null ? "" : String(facts.years), (value) => ({ years: value === "" ? null : Number(value) }), { inputMode: "decimal", hint: facts.doctorate ? "The years of your doctorate are counted in it" : undefined })}
          {/* Only to put right what I heard. Nobody is asked for it here. */}
          {facts.current && field("current", "What you earn now", facts.current, (value) => ({ current: value }), { hint: "Private. I never write it in an application" })}
        </div>
      </details>
      {error && !stuck && <Note kind="problem" title={error} className="mt-6" />}
      {failed && !error && <Note kind="problem" title={`I could not read your answer about “${failed.name}”. ${failed.problem}`} className="mt-6" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => void act({ do: "retry" })}>Try again</Button>} />}
      <div className="sticky bottom-0 mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 bg-page py-4 md:bottom-2">
        <Button disabled={going || pending} onClick={() => void go()}>{going ? "Starting" : pending ? "Saving your answer" : "Get my first job ready"}</Button>
        {looking && <p className="min-w-0 flex-1 basis-64 text-sm text-quiet">{looking}</p>}
      </div>
    </>
  );
}
