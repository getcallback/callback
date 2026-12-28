"use client";

import { useState } from "react";
import Link from "next/link";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import type { Application, Interview, Reply } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { longDay } from "@/lib/offers.mjs";
import { statusName } from "@/lib/statuses.mjs";
import { useDraft } from "@/lib/use-draft";
import { atWords, Band, callWords, onDay, send } from "./band";

function headline({ kind, scam, interview, test, start_on: start }: Reply, company: string, keeps: boolean) {
  if (scam) return `A message from ${company} reads like a job scam.`;
  const meet = interview?.off ? "took your interview off" : (interview || kind === "interview") && `wants to meet you${interview?.on ? ` ${onDay(interview.on)}${interview.at ? ` at ${atWords(interview.at, interview.there)}` : ""}` : ""}`;
  const task = (test || kind === "test") && `sent you a test${test?.on ? `, due ${onDay(test.on)}` : ""}`;
  if (meet || task) return `${company} ${[meet, task].filter(Boolean).join(", and ")}.`;
  if (start) return `${company} writes that you start on ${longDay(start.on)}.`;
  return { offer: `${company} wants to ${keeps ? "keep" : "hire"} you.`, rejection: `${company} said no.`, question: `${company} needs something from you.`, receipt: `${company} has your application.`, other: `Nothing changes with ${company} for now.` }[kind as "offer"];
}

/** What is known about a call: who, how long, where and what to have ready. */
export function Meeting({ interview }: { interview: Interview }) {
  const facts = [["Round", interview.round_name], ["With", interview.with.join(", ")], ["How long", interview.minutes && `${interview.minutes} minutes`], ["Where", interview.link && <a href={interview.link} target="_blank" rel="noreferrer" className="link break-all">{interview.link.replace(/^https?:\/\//, "")}</a>]].filter(([, value]) => value) as [string, React.ReactNode][];
  if (!facts.length && !interview.notes.length) return null;
  return (
    <div className="max-w-reading space-y-4 text-sm">
      {facts.length > 0 && <dl className="grid grid-cols-dates gap-x-4 gap-y-1">{facts.map(([name, value]) => <div key={name} className="contents"><dt className="text-quiet">{name}</dt><dd>{value}</dd></div>)}</dl>}
      {interview.notes.length > 0 && <ul className="list-disc space-y-1 pl-5 marker:text-quiet">{interview.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
    </div>
  );
}

/** This interview and another at the same hour. */
export const Overlap = ({ clash }: { clash: NonNullable<Application["clash"]> }) => <Note title={unnamed(`This overlaps with ${clash.company}.`)} action={<Link href={`/applications/${clash.n}#next`} className={buttonVariants({ size: "sm", variant: "secondary" })}>Open that one</Link>}>{clash.say}</Note>;

/** Where I am wrong about a scam. Somebody else used the company's name, so the job goes on. Or it is real, and I read it again as such. */
function NotTheirs({ n, company, reply, variant, saving, onDone, onProblem }: { n: string; company: string; reply: Reply; variant: "secondary" | "ghost"; saving: boolean; onDone: () => void; onProblem: (wrong: string | null) => void }) {
  const apart = async () => {
    const wrong = await send(`/api/applications/${n}/reply`, "PATCH", { at: reply.at });
    onProblem(wrong);
    if (!wrong) onDone();
  };
  const real = async () => onProblem(await askAgent("reply", n, `${company}: read what they wrote`, { text: reply.text, instead: reply.at, real: true, wrong: "This is real, not a scam." }));
  return <><Button variant={variant} disabled={saving} onClick={apart}>{unnamed(`It is not from ${company}`)}</Button><Button variant="ghost" disabled={saving} onClick={real}>It is real, you read it wrong</Button></>;
}

/** After a message that reads like a scam: everything waits until they let it go, or say that I am wrong. */
export function OnHold({ n, company, reply, why, sent, saving, onLetGo, onDone }: { n: string; company: string; reply: Reply; why: string; sent: boolean; saving: boolean; onLetGo: () => void; onDone: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Band title={`${company} is on hold.`} why={why}>
      {problem && <Note kind="problem" title={problem} />}
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={saving} onClick={onLetGo}>{sent ? "Close it" : "Not for me"}</Button>
          <NotTheirs n={n} company={company} reply={reply} variant="secondary" saving={saving} onDone={onDone} onProblem={setProblem} />
        </div>
        <p className="mt-3 text-sm text-quiet">From &ldquo;{reply.quote}&rdquo;</p>
      </div>
    </Band>
  );
}

/** The times they offer. One press says yes to one, here, in the reply and in what I plan around it. */
const Times = ({ times, disabled, onPick }: { times: NonNullable<Application["times"]>; disabled: boolean; onPick: (time: { on: string; at: string }) => void }) => (
  <div className="max-w-field">
    <h3 className="text-sm font-semibold">Pick a time</h3>
    <ul className="mt-2 space-y-2">
      {times.map((time) => {
        const other = time.taken ? `You meet ${time.taken} then` : time.theirs.endsWith(" time") ? time.theirs.split(" at ")[1] : time.there;
        return (
          <li key={`${time.on} ${time.at}`}>
            <Button variant="secondary" disabled={disabled} onClick={() => onPick(time)} className="h-auto min-h-11 w-full flex-wrap justify-between gap-x-4 gap-y-0 py-2 text-left">
              <span>{callWords(time.on, time.at)}</span>
              {other && <span className="whitespace-normal text-sm font-normal text-quiet">{other}</span>}
            </Button>
          </li>
        );
      })}
    </ul>
  </div>
);

/** What they wrote, read and waiting for one press. */
export function ReplyCard({ n, company, keeps, reply, clash, times, status, first, onStatus, onKept, onDone }: { n: string; company: string; /** They work there now. */ keeps: boolean; reply: Reply; clash: Application["clash"]; times: Application["times"]; status: string; /** The first day there that I have. */ first: string | null; onStatus: (next: string) => Promise<boolean>; /** Saved, and it can be taken back. */ onKept: (moved: boolean) => void; onDone: () => void }) {
  const set = reply.interview ?? reply.test;
  const start = !set && reply.start_on;
  const [[date, time], setWhen] = useState([set?.on ?? "", set?.at ?? ""]);
  const [changing, setChanging] = useState(false);
  const [fixing, setFixing] = useState(false);
  const work = useWorkItem("reply", n);
  const [wrong, setWrong] = useDraft(`wrong-${reply.at}`, work?.status);
  const [text, setText] = useDraft(`whole-${reply.at}`, work?.status, reply.text);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const calendar = Boolean(reply.interview && date && time && !clash);
  const moves = reply.status && reply.status !== status ? statusName(reply.status) : null;
  /** `picked`: one of the times they offer. `none`: no time they offer works, so the reply asks for others. `start`: the first day they name is the one from now on. */
  const keep = async ({ picked, none, start }: { picked?: { on: string; at: string }; none?: boolean; start?: boolean } = {}) => {
    setSaving(true);
    const moved = !moves || (await onStatus(reply.status!));
    const wrong = moved ? await send(`/api/applications/${n}/reply`, "POST", { at: reply.at, none, start, ...(picked ? { date: picked.on, time: picked.at } : changing ? { date, time } : {}) }) ?? (none ? await askAgent("message", n, `${company}: draft a message`, { purpose: "reply", channel: "Email", received: reply.text }) : null) : null;
    setSaving(false);
    setProblem(wrong);
    if (!moved || wrong) return;
    if (calendar && !picked) window.location.assign(`/api/applications/${n}/calendar`);
    if (set || start || reply.hear_by || moves) onKept(Boolean(moves));
    onDone();
  };
  const drop = async () => {
    const wrong = await send(`/api/applications/${n}/reply`, "DELETE", { at: reply.at });
    setProblem(wrong);
    if (!wrong) onDone();
  };
  const again = async () => {
    setProblem(await askAgent("reply", n, `${company}: read what they wrote`, { text, wrong, instead: reply.at }));
  };
  const failed = problem ?? (work?.status === "failed" ? work.error : null);
  if (fixing) return (
    <Band title="Tell me what is wrong.">
      <form onSubmit={sends(again)} className="space-y-4">
        <Field label="What is wrong"><Input value={wrong} onChange={(event) => setWrong(event.target.value)} autoFocus maxLength={400} placeholder="The call is on Thursday, not Tuesday" /></Field>
        <Field label={unnamed(`What ${company} wrote`)} hint="If part of it is missing, paste it again."><Textarea value={text} onChange={(event) => setText(event.target.value)} required className="field-sizing-content max-h-64 min-h-24" /></Field>
        {failed && <Note kind="problem" title={failed} />}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary">Read it again</Button>
          <Button variant="ghost" onClick={() => setFixing(false)}>Go back</Button>
          <Button variant="ghost" onClick={drop}>Take it off this page</Button>
        </div>
      </form>
    </Band>
  );
  return (
    <Band title={headline(reply, company, keeps)} why={reply.meaning}>
      {reply.interview && <Meeting interview={reply.interview} />}
      {times && <Times times={times} disabled={saving} onPick={(picked) => keep({ picked })} />}
      {reply.asks.length > 0 && <div className="max-w-reading"><h3 className="text-sm font-semibold">They ask you to</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm marker:text-quiet">{reply.asks.map((ask) => <li key={ask}>{ask}</li>)}</ul></div>}
      {reply.against && reply.against.length > 0 && <Note title="This goes against what you told me.">{reply.against.map((line) => <p key={line}>{line}</p>)}</Note>}
      {clash && <Overlap clash={clash} />}
      {reply.clash && <Note title="Their date does not add up.">{reply.clash}</Note>}
      {set && changing && (
        <div className="flex max-w-field gap-3">
          <Field label={reply.interview && reply.test ? "Day you meet" : "Day"} className="flex-1"><Input type="date" value={date} onChange={(e) => setWhen([e.target.value, time])} /></Field>
          <Field label="Your time" className="flex-1"><Input type="time" value={time} onChange={(e) => setWhen([date, e.target.value])} /></Field>
        </div>
      )}
      {failed && <Note kind="problem" title={failed} />}
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {times ? <Button variant="ghost" disabled={saving} onClick={() => keep({ none: true })}>{saving ? "Saving" : "None of these work"}</Button>
            : start ? <><Button variant="primary" disabled={saving} onClick={() => keep({ start: true })}>{saving ? "Saving" : "Save this first day"}</Button><Button variant="ghost" disabled={saving} onClick={() => keep()}>{first ? `Leave it at ${longDay(first)}` : "Leave the day open"}</Button></>
            : <Button variant="primary" disabled={saving} onClick={() => keep()}>{saving ? "Saving" : calendar ? "Save it and add it to my calendar" : reply.status || set ? "Save it" : "Got it"}</Button>}
          {set && !times && !changing && <Button variant="ghost" onClick={() => setChanging(true)}>{set.on ? reply.interview && reply.test ? "Change the day you meet" : "Change the day" : "Set the day"}</Button>}
          {reply.scam ? <NotTheirs n={n} company={company} reply={reply} variant="ghost" saving={saving} onDone={onDone} onProblem={setProblem} />
            : <Button variant="ghost" disabled={saving} onClick={() => setFixing(true)}>Tell me what is wrong</Button>}
        </div>
        <p className="mt-3 text-sm text-quiet">{times ? "The time you pick goes into your reply. " : reply.answer ? "Next comes your reply to them. " : moves ? `This then says “${moves}”. ` : ""}They wrote &ldquo;{start ? start.quote : reply.quote}&rdquo;</p>
      </div>
    </Band>
  );
}
