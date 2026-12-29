"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { permitSaid } from "@/components/job-list/job-row";
import { Choice } from "@/components/start/ask";
import { longDay } from "@/lib/interviews/words.mjs";
import { alsoSays, rightHint, RIGHTS, rightWords } from "@/lib/you/start.mjs";
import type { FormChanged, Sponsor, Visa, VisaAnswer, VisaNeed } from "@/lib/you/types";
import { Change } from "./change";
import { send } from "./post";

const LIST = { UK: "the UK government’s list of employers that may sponsor a visa", US: "the US government’s records of what employers filed" };
const NO_LIST = (country: "UK" | "US") => `I could not get ${LIST[country]}. Check your internet connection, then open this page again.`;

/** The answers of RIGHTS, one tap each. */
function Rights({ row, busy, onPick }: { row: VisaAnswer; busy: boolean; onPick: (right: string) => void }) {
  return (
    <>
      {rightHint(row.name) && <p className="mt-3 text-sm text-quiet">{rightHint(row.name)}</p>}
      <div role="group" aria-label={`Work permit in ${row.where}`} className="mt-3 flex flex-wrap gap-2">
        {RIGHTS.map(({ id, name }) => <Choice key={id} on={false} disabled={busy} className="px-3 text-sm" onClick={() => onPick(id)}>{name}</Choice>)}
      </div>
    </>
  );
}

/** Only for someone with a permit where they live, or who needs one there: the last day of the one they have, when it has one. */
function Ends({ row, busy, onSave }: { row: VisaAnswer; busy: boolean; onSave: (day: string) => void }) {
  return (
    <form className="mt-4 flex max-w-field flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); onSave(String(new FormData(event.currentTarget).get("ends"))); }}>
      <Field label="If your permit ends on a set day, which one?" hint="I show it on Today, and compare it with the days a company names." className="w-full"><Input type="date" name="ends" defaultValue={row.ends} /></Field>
      <Button type="submit" size="sm" variant="secondary" disabled={busy}>Save the day</Button>
      {row.ends && <Button size="sm" variant="ghost" disabled={busy} onClick={() => onSave("")}>It has no last day</Button>}
    </form>
  );
}

/** Where they may work, in their own answer for each country, and a way to change it. */
export function VisaFacts({ visas: loaded }: { visas: VisaAnswer[] }) {
  const [visas, setVisas] = useState(loaded);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<FormChanged[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** They just said that they have a permit where they live, so its last day is asked next. */
  const [permit, setPermit] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (!visas.length) return null;
  /** The answers go away with the one that was pressed, so the keyboard goes on from the button that opened them. */
  const close = () => { setOpen(null); opener.current?.focus({ preventScroll: true }); };
  const save = async (change: { country: string; right: string } | { ends: string }, more = false) => {
    setBusy(true);
    const { data, error } = await send<{ visas: VisaAnswer[]; forms: FormChanged[] }>("/api/you/visa", change, "PUT");
    setBusy(false);
    setProblem(error);
    setSaved(data && data.forms);
    if (!data) return;
    setVisas(data.visas);
    setPermit(more);
    if (!more) close();
  };
  return (
    <div id="visa" className="group grid items-baseline gap-x-6 gap-y-1 @sentence:grid-cols-names">
      <dt className="text-sm text-quiet">Work permit</dt>
      <dd className="min-w-0">
        <ul role="list" className="space-y-4">
          {visas.map((row) => (
            <li key={row.name} onKeyDown={(event) => { if (event.key === "Escape" && open === row.name) close(); }}>
              <div className="flex items-baseline justify-between gap-6">
                <p className="min-w-0 break-words">{rightWords(row)}{row.ends && ` ${row.can ? "The last day of your permit is" : "The one you have now ends on"} ${longDay(row.ends)}.`}{row.guessed && <span className="block text-sm text-quiet">My guess, from where you live.</span>}</p>
                <Change aria-expanded={open === row.name} onClick={(event) => { opener.current = event.currentTarget; setPermit(false); setOpen(open === row.name ? null : row.name); }} aria-label={`Change this for ${row.where}`}>{open === row.name ? (permit ? "Close" : "Cancel") : row.can || row.needs ? "Change" : "Tell me"}</Change>
              </div>
              {open === row.name && <Rights row={row} busy={busy} onPick={(right) => void save({ country: row.name, right }, row.home && /^(open|tied)$/.test(right))} />}
              {open === row.name && row.home && (permit || row.ends || row.needs) && <Ends row={row} busy={busy} onSave={(ends) => void save({ ends })} />}
            </li>
          ))}
        </ul>
        {visas.some(({ needs }) => needs) && <p className="mt-4 text-sm text-quiet">I am not a lawyer. What you may do, and from which day, is a question for an immigration lawyer or the office that gives the permit.</p>}
        <p role="status" className="text-sm">{saved && <span className="mt-2 block"><span className="font-medium text-good">Saved.</span> I go by this from now on. {alsoSays(saved)}</span>}</p>
        {problem && <p role="alert" className="mt-1 text-sm font-medium text-problem">{problem}</p>}
      </dd>
    </div>
  );
}

/** What the public list says about a company, and what that is worth. */
function Record({ sponsor, country }: { sponsor: Sponsor; country: "UK" | "US" }) {
  if (!sponsor) return <p className="mt-1 text-sm">{NO_LIST(country)}</p>;
  return <>
    <p className={sponsor.good ? "mt-1 font-medium text-good" : "mt-1"}>{sponsor.says}</p>
    <p className="mt-1 text-sm text-quiet">{sponsor.next}{sponsor.at && ` I got the list on ${longDay(sponsor.at)}.`}</p>
  </>;
}

/** On a job in a country where its employer would have to sponsor them: that, what the post says about it (`permit`), and what the public list says about the employer, which takes a moment to read. */
export function VisaLine({ id, company, visa: { where, country, can }, permit }: { id: string; company: string; visa: VisaNeed; permit?: string | null }) {
  const [sponsor, setSponsor] = useState<Sponsor>();
  useEffect(() => {
    if (!country) return;
    let live = true;
    fetch(`/api/you/visa?job=${id}`, { cache: "no-store" }).then((res) => (res.ok ? res.json() : { sponsor: null })).catch(() => ({ sponsor: null })).then((answer) => { if (live) setSponsor(answer.sponsor); });
    return () => { live = false; };
  }, [id, country]);
  return (
    <div>
      <p><strong>{rightWords({ where, can, needs: true })}</strong> {permitSaid(permit)}</p>
      {country ? sponsor === undefined ? <p className="mt-1 text-quiet">Checking what I know about {company}.</p> : <Record sponsor={sponsor} country={country} />
        : !permit && <p className="mt-1 text-sm text-quiet">Ask the recruiter before the first interview.</p>}
    </div>
  );
}

/** Only on a company whose job is in a country they have not said they can work in (`need`): asks once if they need a permit, then says if this company could sponsor one. */
export function VisaPart({ company, need }: { company: string; need: Omit<Visa, "answer"> }) {
  /** Without an `answer` while I read what is on this computer. */
  const [visa, setVisa] = useState<(Omit<Visa, "answer"> & Partial<Visa>) | null>(need);
  const [said, setSaid] = useState<VisaAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const url = `/api/you/visa?company=${encodeURIComponent(company)}`;
  const { needs } = need;
  useEffect(() => {
    if (!needs) return;
    let live = true;
    fetch(url, { cache: "no-store" }).then((res) => (res.ok ? res.json() : null)).catch(() => null).then((found) => { if (live) setVisa((now) => found?.visa ?? { ...now!, answer: null }); });
    return () => { live = false; };
  }, [url, needs]);
  const pick = async (right: string) => {
    setBusy(true);
    const { data, error } = await send<{ visa: Visa | null }>(url, { country: visa!.name, right }, "PUT");
    setBusy(false);
    setProblem(error);
    if (!data) return;
    setSaid({ ...visa!, ...RIGHTS.find(({ id }) => id === right)!, name: visa!.name });
    setVisa(data.visa);
  };
  if (!visa) return <section><h3 className="text-lg font-semibold">Work permit</h3><p data-said className="mt-3">Saved. {rightWords(said!)} You can change that on <Link href="/you#visa" className="link">the You page</Link>.</p></section>;
  const { where, answer, country } = visa;
  return (
    <section>
      <h3 className="text-lg font-semibold">Work permit</h3>
      {!visa.needs ? (
        <>
          <p className="mt-3">One of their jobs is in {where}. Do you need a work permit there?</p>
          <Rights row={visa} busy={busy} onPick={(right) => void pick(right)} />
        </>
      ) : (
        <>
          <p className="mt-3">{rightWords(visa)} <Link href="/you#visa" className="link text-sm">Change that</Link></p>
          {answer === undefined ? <p className="mt-1 text-quiet">Checking what I know about {company}.</p> : <Record sponsor={answer} country={country} />}
        </>
      )}
      {problem && <Note kind="problem" title={problem} className="mt-3" />}
    </section>
  );
}
