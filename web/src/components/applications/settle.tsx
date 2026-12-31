"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import type { FirstDays, Settling } from "@/lib/agent/types";
import { chosen, unnamed } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { focusHere, showHere } from "@/lib/use-opener";
import { dayWords, longDay, midSentence } from "@/lib/interviews/words.mjs";
import { Band, send, today } from "./band";
import { aboutCheck, beforeNotice, dayOff } from "@/lib/offers.mjs";
import { Looking } from "@/components/today/looking";
import { Copy } from "./words";

type Save = (change: object) => Promise<boolean>;
type Rule = Settling["careful"][number]["link"];

const RuleLink = ({ link }: { link: Rule }) => link && <>{link.unread && <span className="text-quiet">Check this one yourself: </span>}<a href={link.url} target="_blank" rel="noreferrer" className="link">{link.name}</a></>;

/** One date or number, asked for once and saved on its own. */
function Ask({ label, hint, name, initial = "", type = "date", min, max, primary, focus, onSave }: { label: string; hint?: string; name: string; initial?: string; type?: "date" | "number"; min?: string | number; max?: string | number; primary?: boolean; /** They have just asked for it. */ focus?: boolean; onSave: (value: string) => Promise<boolean> }) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  return (
    <form className="min-w-0" onSubmit={async (e) => { e.preventDefault(); setSaving(true); await onSave(value); setSaving(false); }}>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={label} className="min-w-0"><Input name={name} type={type} autoFocus={focus} min={min} max={max} required aria-describedby={hint && `${name}-hint`} value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        <Button type="submit" variant={primary ? "primary" : "secondary"} className="min-h-11" disabled={!value || saving}>{saving ? "Saving" : "Save"}</Button>
      </div>
      {hint && <p id={`${name}-hint`} className="mt-2 max-w-field text-sm text-quiet">{hint}</p>}
    </form>
  );
}

/** What is not for this stage is there to look up. */
const Part = ({ id, title, side, open, children }: { id: string; title: string; side?: string; open: boolean; children: React.ReactNode }) => (
  <Fold id={id} open={open} title={title} side={side}><div className="max-w-reading">{children}</div></Fold>
);

/** Their first 90 days there are over, and a plan for them comes too late. */
const over90 = ({ start_on: start }: Settling) => Boolean(start) && Date.parse(today()) - Date.parse(start!) > 90 * 86_400_000;

/** From a signed offer to being settled in: one thing to do now, and the rest to look up. */
export function Settle({ n, settling: s, dates }: { n: string; settling: Settling; /** Their dates are listed further down. */ dates: boolean }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  /** What comes next. A press further down changes it, so they are brought back to it. */
  const now = useRef<HTMLDivElement>(null);
  const put = async (path: string, method: string, body: object) => {
    const wrong = await send(path, method, body);
    setProblem(wrong);
    if (!wrong) router.refresh();
    return !wrong;
  };
  if (s.keeps) return (
    <div className="space-y-10">
      <Band title={`${chosen(s)}.`} why={<>If another company still waits for you, I ask about it on <Link href="/" className="link">Today</Link>, and the short note to it is there once it is written.</>} />
      <Looking n={n} {...s} />
    </div>
  );
  const save: Save = (change) => put(`/api/applications/${n}/settle`, "PATCH", change);
  const askNotice = s.now && s.stage === "resign" && !s.notice_days && <Ask name="notice" type="number" min={0} max={365} label="How many days’ notice do you have to give?" hint={`Your contract with ${s.now.company} says. I work out your last day from it.`} onSave={(value) => put("/api/you/note", "POST", { key: "notice", value })} />;
  const askStart = !s.off && !s.start_on && <Ask name="start" min={today()} label={unnamed(`When do you start at ${s.company}?`)} hint="The offer did not say, or I have not read it." onSave={(start_on) => save({ start_on })} />;
  const unknown = [askNotice && "your notice", askStart && "your first day"].filter(Boolean).join(" and ");
  return (
    <div className="space-y-10">
      {problem && <Note kind="problem" title={problem} />}
      <div ref={now} tabIndex={-1} className="outline-none"><Now s={s} save={save} onNoJob={() => put("/api/you/note", "POST", { key: "notice", value: "0" })}>{unknown && (s.stage === "resign" ? (
        <details>
          <summary className="text-sm font-medium">Tell me {unknown}, and I work out the day to resign by</summary>
          <div className="flex flex-wrap gap-x-10 gap-y-4 pt-3">{askNotice}{askStart}</div>
        </details>
      ) : askStart)}</Now></div>
      {s.start_on && s.start_on >= today() && dayOff(s.start_on) && <p className="text-quiet">{unnamed(`${longDay(s.start_on)} is ${dayOff(s.start_on)}. Ask ${s.company} on which day they expect you.`)}</p>}
      <div>
        {s.letters.map((letter) => <Part key={letter.id} id={letter.id} title={letter.name} open={letter.id === (s.gap !== null && s.gap < 0 ? "start" : s.check ? (s.check_asked ? "" : "check") : "resign")}><Letter letter={letter} onSent={letter.id === "check" && !s.check_asked ? async () => { if (await save({ check_asked_on: today() })) { focusHere(now.current); showHere(now.current); } } : undefined} /></Part>)}
        {s.stage === "start" && (s.plan || !over90(s)) && <Plan n={n} s={s} />}
        <Papers s={s} save={save} dates={dates} />
        {s.careful.length > 0 && s.stage !== "start" && (
          <Part id="careful" title="What to be careful with" open={false}>
            <ul role="list" className="rows">{s.careful.map(({ what, link }) => <li key={what}>{what} <span className="text-sm"><RuleLink link={link} /></span></li>)}</ul>
          </Part>
        )}
        {s.stage !== "start" && !s.off && <Plan n={n} s={s} />}
      </div>
      {!s.off && <Looking n={n} company={s.company} looking={s.looking} />}
      {(s.checked || s.now) && <p className="text-sm text-quiet">{s.checked ? `I read these rules on ${longDay(s.checked)}${[...s.papers, ...s.careful].some(({ link }) => link?.unread) ? ", all but the ones that say “Check this one yourself”" : ""}. They are general and can change, and your contract comes first. For anything about money or law, ask a professional.` : `I do not know the rules for leaving a job ${s.country ? `in ${s.country}` : "where you live"}, so your contract comes first. Ask HR, or a labour lawyer, about notice and final pay.`}</p>}
    </div>
  );
}

function Now({ s, save, onNoJob, children }: { s: Settling; save: Save; onNoJob: () => void; children: React.ReactNode }) {
  const { now, company, last_day: last, resign_by: by, start_on: start, gap } = s;
  const late = gap !== null && gap < 0;
  const first = late ? beforeNotice(s, longDay) : null;
  const unpaid = gap !== null && gap > 6 ? `${gap} days lie between the two jobs, most likely without pay.` : "";
  const check = s.check ? aboutCheck(s, longDay) : null;
  const [telling, setTelling] = useState(false);
  const resigned = <Ask name="resigned" max={today()} label="I resigned on" initial={today()} primary={!late} focus onSave={(resigned_on) => save({ resigned_on })} />;
  const agreed = <Ask key={start} name="start" min={today()} label={unnamed(`Your new first day at ${company}`)} hint="Once they agree to it." onSave={(start_on) => save({ start_on })} />;
  if (s.stage === "resign") {
    return (
      <Band title={first ? first.title : s.visa ? `Resign from ${now!.company} once your visa is settled.` : check ? unnamed(check.title) : by ? (by <= today() ? `Resign from ${now!.company} today.` : `Resign from ${now!.company} by ${longDay(by)}.`) : `Resign from ${now!.company} once both of you have signed.`} why={<>
        {first ? `${first.why} The letters to both are below.` : s.visa ? null : last && !by && !s.check ? `If you resign today, your last day is ${longDay(last)}.` : s.check ? null : start && by ? unnamed(`That leaves time for your full notice before you start at ${company} on ${longDay(start)}.`) : null} {check && !first && !s.visa ? unnamed(check.why) : s.wait}{unpaid && !s.visa && !s.check && ` If you resign today, ${unpaid}`}
      </>}>
        {late && agreed}
        {telling ? resigned : <div className="flex flex-wrap gap-2">
          {s.check && !late && <>{!s.check_asked && <a href="#check" className={buttonVariants()}>Read the note</a>}<Button variant={s.check_asked ? "primary" : "secondary"} onClick={() => save({ checked_on: today() })}>The check is done</Button></>}
          <Button variant={s.check && !late ? "ghost" : late ? "secondary" : "primary"} onClick={() => setTelling(true)}>{late ? "I have already resigned" : "I have resigned"}</Button>
        </div>}
        <div className="space-y-1">
          {children}
          <p className="text-sm"><Press type="button" className="link min-h-11" onClick={onNoJob}>I have no job to leave</Press></p>
        </div>
      </Band>
    );
  }
  if (s.stage === "notice") {
    return (
      <Band title={last ? `Your last day at ${now!.company} ${last < today() ? "was" : "is"} ${/^To/.test(dayWords(last)) ? midSentence(dayWords(last)) : longDay(last)}.` : `Agree on your last day with ${now!.company}.`} why={<>You resigned on {longDay(s.resigned_on!)}.{unnamed(late && start! <= today() ? ` Your last day is after your first day at ${company}, ${longDay(start!)}. If one of the two has changed, tell me.` : late ? ` That is after ${company} wants you, ${longDay(start!)}, so agree on one of the two dates now.` : start ? ` You start at ${company} on ${longDay(start)}. ${unpaid}` : "")} <Press type="button" className="link" onClick={() => save({ resigned_on: null })}>{s.off ? "I can stay there" : "I have not resigned"}</Press></>}>
        {children}
        {late && agreed}
        <Ask key={last} name="last" min={s.resigned_on!} label={last ? "If you agreed another day" : "Your last day"} initial={last ?? ""} onSave={(last_day) => save({ last_day })} />
      </Band>
    );
  }
  return (
    <Band title={!start ? `Your new job at ${company}.` : start === today() ? `Your first day at ${company} is today.` : start > today() ? `You start at ${company} on ${longDay(start)}.` : `You started at ${company} on ${longDay(start)}.`} why={`${s.plan ? "Your plan for the first 90 days and the papers from the change are below." : over90(s) ? "The papers from the change are below." : "I can plan your first 90 days, and the papers from the change are below."}${s.probation_ends && start! <= today() && today() <= s.probation_ends ? ` Your probation ends around ${longDay(s.probation_ends)}. Before then, ask your manager how they see your first months.` : ""}`}>
      {children}
      {now && !s.resigned_on && start && start <= today() && <details className="text-sm"><summary className="text-quiet">I start on another day</summary><div className="pt-3">{agreed}</div></details>}
    </Band>
  );
}

const Letter = ({ letter: { to, note, subject, body }, onSent }: { letter: Settling["letters"][number]; /** For a letter whose answer I wait for with them. */ onSent?: () => void }) => (
  <>
    <p className="text-sm text-quiet">A draft for you to send.{/\[[^\]]+\]/.test(body) && " Fill in what is in brackets."} {note}</p>
    {subject && <p className="mt-4 text-sm"><span className="text-quiet">Subject </span>{subject}</p>}
    <p className="mt-3 whitespace-pre-line break-words">{body}</p>
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2"><Copy text={body} what={`the letter to ${to}`} />{onSent && <Button variant="secondary" onClick={onSent}>I sent it</Button>}</div>
  </>
);

const WHEN = { old: (s: Settling) => `Get these from ${s.now?.company}`, before: () => "Do these before your last day", new: (s: Settling) => unnamed(`For your start at ${s.company}`) };

function Papers({ s, save, dates }: { s: Settling; save: Save; dates: boolean }) {
  // Ticked at once, and put back when it did not save.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const isDone = (id: string) => ticked[id] ?? s.done.includes(id);
  const tick = async (id: string, on: boolean) => {
    setTicked((now) => ({ ...now, [id]: on }));
    if (!(await save({ done: { id, on } }))) setTicked((now) => ({ ...now, [id]: !on }));
  };
  const order = s.stage === "start" ? (["new", "old", "before"] as const) : (["old", "before", "new"] as const);
  return order.map((when) => ({ when, items: s.papers.filter((paper) => paper.when === when) })).filter(({ items }) => items.length).map(({ when, items }) => (
    <Part key={when} id={`papers-${when}`} title={WHEN[when](s)} side={`${items.filter(({ id }) => isDone(id)).length} of ${items.length} done`} open={s.stage === "start" ? when === "new" : (s.stage === "notice" && when !== "new") || items.some(({ id }) => /^(asked|promise)-/.test(id) && !isDone(id))}>
      <ul role="list" className="rows">
        {items.map(({ id, what, why, link, by }) => (
          <li key={id}>
            {by && <h3 className={cn("mb-1 text-sm font-semibold", !isDone(id) && by <= today() && "text-careful")}>{by < today() ? `The day was ${longDay(by)}` : `By ${longDay(by)}`}</h3>}
            <label className="flex cursor-pointer gap-3">
              <input type="checkbox" aria-label={what} aria-describedby={`why-${id}`} checked={isDone(id)} onChange={(e) => tick(id, e.target.checked)} className="mt-1" />
              <span className="min-w-0"><span className={isDone(id) ? "text-quiet line-through" : "font-medium"}>{what}</span><span id={`why-${id}`} className="block text-sm text-quiet">{why}</span></span>
            </label>
            {link && <p className="pl-8 text-sm"><RuleLink link={link} /></p>}
            {id === "check" && dates && <p className="pl-8 text-sm"><a href="#dates" className="link-alone">See your dates, job by job</a></p>}
          </li>
        ))}
      </ul>
    </Part>
  ));
}

function Plan({ n, s }: { n: string; s: Settling }) {
  const work = useWorkItem("settle", n);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = work?.status === "queued" || work?.status === "running";
  const ask = async () => setProblem(await askAgent("settle", n, `${s.company}: your first 90 days`));
  return (
    <Part id="first-days" title="Your first 90 days" open={s.stage === "start"}>
      {problem && <Note kind="problem" title={problem} className="mb-4" />}
      {!busy && work?.status === "failed" && <Note kind="problem" title="I could not finish the plan." className="mb-4">{work.error}</Note>}
      {s.plan ? <Days plan={s.plan} company={s.company} started={Boolean(s.start_on && s.start_on <= today())} /> : <p>I will plan it from {s.interviews ? "what they said in your interviews" : "the job post and what I know about them"}. It takes about a minute.</p>}
      <Button variant="secondary" className={cn("mt-4", busy && "at-work")} aria-disabled={busy || undefined} onClick={busy ? undefined : ask}>{busy ? work.step ?? "Starting" : s.plan ? "Plan it again" : "Plan my first 90 days"}</Button>
    </Part>
  );
}

/** `started`: their first day has come, so what was for before it is over. */
function Days({ plan, company, started }: { plan: FirstDays; company: string; started: boolean }) {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-lg leading-relaxed">{plan.proof}</p>
        {!plan.from_interviews && <p className="mt-2 text-sm text-quiet">You have not told me about your interviews there, so this comes from the post and my study of the job.</p>}
      </div>
      {plan.parts.filter((part) => !(started && part.when === "Before the first day")).map((part) => (
        <div key={part.when}>
          <h3 className="font-semibold">{part.when}</h3>
          <p className="text-quiet">{part.goal}</p>
          <ul role="list" className="rows">
            {part.steps.map((step) => <li key={step.do}>{step.do}{step.from && <span className="block text-sm text-quiet">{step.from.from}: {step.from.quote ? <>&ldquo;{step.from.quote}&rdquo;</> : step.from.note}</span>}</li>)}
          </ul>
        </div>
      ))}
      <div>
        <h3 className="font-semibold">{unnamed(`Ask your manager at ${company} in the first week`)}</h3>
        <ul className="mt-3 list-disc space-y-1 pl-5">{plan.ask.map((question) => <li key={question}>{question}</li>)}</ul>
      </div>
    </div>
  );
}
