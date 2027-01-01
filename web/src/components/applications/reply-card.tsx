"use client";

import { useState } from "react";
import Link from "next/link";
import { askAgent, refresh, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import type { Application, Interview, Reply } from "@/lib/agent/types";
import { asksTime, passedWords, unnamed, whoComes } from "@/lib/applications.mjs";
import { leftOpen } from "@/lib/calls.mjs";
import { longDay } from "@/lib/interviews/words.mjs";
import { onlyPromises } from "@/lib/money.mjs";
import { statusName } from "@/lib/statuses.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";
import { useRouter } from "@/lib/use-router";
import { atWords, Band, callWords, onDay, send, today } from "./band";

function headline({ kind, scam, unsure, interview, test, start_on: start, answer_by: by, call, declined, elsewhere }: Reply, company: string, keeps: boolean, passed: boolean) {
  if (scam) return call ? `The call from ${company} sounds like a job scam.` : `A message from ${company} reads like a job scam.`;
  if (unsure) return `Somebody says no in the name of ${company}.`;
  if (declined) return `You told ${company} no.`;
  if (elsewhere) return `That call was not about ${company}.`;
  const meet = interview?.off ? "took your interview off" : (interview || kind === "interview") && `${passed ? "wanted" : "wants"} to meet you${interview?.on ? ` ${onDay(interview.on)}${interview.at ? ` at ${atWords(interview.at, interview.there)}` : ""}` : ""}`;
  const task = (test || kind === "test") && `sent you a test${test?.on ? `, due ${onDay(test.on)}${test.at ? ` at ${atWords(test.at, test.there)}` : ""}` : ""}`;
  if (meet || task) return `${company} ${[meet, task].filter(Boolean).join(", and ")}.`;
  if (start) return `${company} ${call ? "says" : "writes"} that you start on ${longDay(start.on)}.`;
  if (kind === "other" && by) return `${company} wants your answer by ${longDay(by)}.`;
  return { offer: `${company} wants to ${keeps ? "keep" : "hire"} you.`, rejection: `${company} said no.`, question: `${company} needs something from you.`, receipt: `${company} has your application.`, other: call ? `You talked with ${company}.` : `Nothing changes with ${company} for now.` }[kind as "offer"];
}

/** What reading it is called in the list of my work. */
const readName = (company: string, call = false) => `${company}: read what they ${call ? "said" : "wrote"}`;

/** What to ask about their notes of a call: the one thing that is missing. */
const ASK = { day: "Which day did you agree on?", time: "At what time do you talk?", due: "By which day do they want it back?", hear: "Did they say by which day you will hear from them?" };

/** What is known about a call: who, how long, where and what to have ready. */
export function Meeting({ interview }: { interview: Interview }) {
  const people = whoComes(interview);
  const facts = [["Round", interview.round_name], ["With", people.length > 0 && people.map(({ name, does }) => <span key={name} className="block">{name}{does && `, ${does}`}</span>)], ["Their jobs", !interview.does && people.length !== 1 && interview.roles?.join(", ")], ["How long", interview.minutes && `${interview.minutes} minutes`], ["Where", interview.link && <a href={interview.link} target="_blank" rel="noreferrer" className="link inline-flex min-h-5 items-center [overflow-wrap:anywhere] finger:min-h-11">{interview.link.replace(/^https?:\/\//, "")}</a>]].filter(([, value]) => value) as [string, React.ReactNode][];
  if (!facts.length && !interview.notes.length) return null;
  return (
    <div className="max-w-reading space-y-4 text-sm">
      {facts.length > 0 && <dl className="grid grid-cols-dates items-baseline gap-x-3 gap-y-1">{facts.map(([name, value]) => <div key={name} className="contents"><dt className="text-quiet">{name}</dt><dd>{value}</dd></div>)}</dl>}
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
  const real = async () => onProblem(await askAgent("reply", n, readName(company, reply.call), { text: reply.text, call: reply.call, instead: reply.at, real: true, wrong: "This is real, not a scam." }));
  return <><Button variant={variant} disabled={saving} onClick={apart}>{reply.unsure && !reply.scam ? "Not from them" : unnamed(`It is not from ${company}`)}</Button>{reply.scam && <Button variant="ghost" disabled={saving} onClick={real}>It is real, you read it wrong</Button>}</>;
}

/** After a message that reads like a scam: everything waits until they let it go, or say that I am wrong. */
export function OnHold({ n, company, reply, why, sent, saving, onLetGo, onDone }: { n: string; company: string; reply: Reply; why: string; sent: boolean; saving: boolean; onLetGo: () => void; onDone: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Band title={`${company} is on hold.`} why={why}>
      {problem && <Note kind="problem" title={problem} />}
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={saving} onClick={onLetGo}>{sent ? "Close this application" : "Not for me"}</Button>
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
    <ul role="list" className="mt-2 space-y-2">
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
export function ReplyCard({ n, company, keeps, reply, passed, clash, times, status, first, letterDay = null, onStatus, onKept, onDone }: { n: string; company: string; /** They work there now. */ keeps: boolean; reply: Reply; passed: Application["passed"]; clash: Application["clash"]; times: Application["times"]; status: string; /** The first day there that I have. */ first: string | null; /** The last day for an answer in the offer they have. */ letterDay?: string | null; onStatus: (next: string) => Promise<boolean>; /** Saved, and it can be taken back. */ onKept: (moved: boolean) => void; onDone: () => void }) {
  const set = reply.interview ?? reply.test;
  const start = !set && reply.start_on;
  const [[date, time], setWhen] = useState([set?.on ?? "", set?.at ?? ""]);
  const open = leftOpen(reply);
  const [changing, setChanging] = useState(open !== null && open !== "hear");
  const [hear, setHear] = useState("");
  const [wanted, setWanted] = useState("");
  const [fixing, setFixing] = useState(false);
  const work = useWorkItem("reply", n);
  const [wrong, setWrong] = useDraft(`wrong-${reply.at}`, work?.status);
  const [text, setText] = useDraft(`whole-${reply.at}`, work?.status, reply.text);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const calendar = Boolean(reply.interview && date >= today() && time && !clash);
  // The times stand above as buttons, so the list does not say them a second time.
  const asks = times?.length ? reply.asks.filter((ask) => !asksTime(ask, times)) : reply.asks;
  const moves = reply.status && reply.status !== status ? statusName(reply.status) : null;
  /** `picked`: one of the times they offer. `none`: no time they offer works, so the reply asks for others. `start`: the first day they name is the one from now on. */
  const keep = async ({ picked, none, start }: { picked?: { on: string; at: string }; none?: boolean; start?: boolean } = {}) => {
    setSaving(true);
    const moved = !moves || (await onStatus(reply.status!));
    // The answer that is there says yes to the time they wrote.
    const anew = none || (reply.answer && (reply.call || (changing && !picked && date && reply.interview?.on && (date !== reply.interview.on || (time || null) !== reply.interview.at))));
    const wrong = moved ? await send(`/api/applications/${n}/reply`, "POST", { at: reply.at, none, start, hear_by: hear, answer_by: wanted, ...(picked ? { date: picked.on, time: picked.at } : changing ? { date, time } : {}) }) ?? (anew ? await askAgent("message", n, `${company}: draft a message`, { purpose: "reply", channel: "Email", received: reply.text }) : null) : null;
    setSaving(false);
    setProblem(wrong);
    if (!moved || wrong) return;
    if (calendar && !picked) window.location.assign(`/api/applications/${n}/calendar`);
    if (set || start || reply.hear_by || moves) onKept(Boolean(moves));
    await refresh(); // a new version of their offer is being read by now
    onDone();
  };
  const router = useRouter();
  /** The page for a call opens with these notes and that company. Notes that wait there already stay under them. */
  const takeAlong = async () => {
    setSaving(true);
    const wrong = await send(`/api/applications/${n}/reply`, "POST", { at: reply.at });
    setSaving(false);
    setProblem(wrong);
    if (wrong) return;
    localStorage.setItem(draftKey("call"), [reply.text, localStorage.getItem(draftKey("call"))].filter(Boolean).join("\n\n"));
    localStorage.setItem(draftKey("call-about"), reply.elsewhere!);
    router.push("/applications/call");
  };
  const drop = async () => {
    const wrong = await send(`/api/applications/${n}/reply`, "DELETE", { at: reply.at });
    setProblem(wrong);
    if (!wrong) onDone();
  };
  const again = async () => {
    setProblem(await askAgent("reply", n, readName(company, reply.call), { text, call: reply.call, wrong, instead: reply.at }));
  };
  const failed = problem ?? (work?.status === "failed" ? work.error : null);
  if (fixing) return (
    <Band title="Tell me what is wrong.">
      <form onSubmit={sends(again)} className="space-y-4">
        <Field label="What is wrong"><Input value={wrong} onChange={(event) => setWrong(event.target.value)} autoFocus placeholder="The call is on Thursday, not Tuesday" /></Field>
        <Field label={reply.call ? "Your notes" : unnamed(`What ${company} wrote`)} hint={reply.call ? "If something is missing, add it here." : "If part of it is missing, paste it again."}><Textarea mic={Boolean(reply.call)} value={text} onChange={(event) => setText(event.target.value)} required className="field-sizing-content max-h-64 min-h-24" /></Field>
        {failed && <Note kind="problem" title={failed} />}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary">Read it again</Button>
          <Button variant="ghost" onClick={() => setFixing(false)}>Go back</Button>
          <Button variant="ghost" onClick={drop}>Remove it</Button>
        </div>
      </form>
    </Band>
  );
  return (
    <Band title={headline(reply, company, keeps, passed !== null)} why={passed ? passedWords(passed, undefined, true) : reply.unsure ? `It came from ${reply.from}, and I do not know that address.` : reply.meaning}>
      {reply.interview && <Meeting interview={reply.interview} />}
      {times && times.length > 0 && <Times times={times} disabled={saving} onPick={(picked) => keep({ picked })} />}
      {asks.length > 0 && <div className="max-w-reading"><h3 className="text-sm font-semibold">They ask you to</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm marker:text-quiet">{asks.map((ask) => <li key={ask}>{ask}</li>)}</ul></div>}
      {reply.facts && reply.facts.length > 0 && <div className="max-w-reading"><h3 className="text-sm font-semibold">What they told you</h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm marker:text-quiet">{reply.facts.map(({ says }) => <li key={says}>{says}</li>)}</ul></div>}
      {reply.told_pay && <p className="text-sm">You told them that you want {reply.told_pay}.</p>}
      {reply.against && reply.against.length > 0 && <Note title="This goes against what you told me.">{reply.against.map((line) => <p key={line}>{line}</p>)}</Note>}
      {clash && <Overlap clash={clash} />}
      {reply.clash && <Note title={reply.call ? "The date does not add up." : "Their date does not add up."}>{reply.clash}</Note>}
      {open && <p id="missing" className="font-medium">{ASK[open]} <span className="font-normal text-quiet">If nobody said, leave it empty. The note to them then asks.</span></p>}
      {open === "hear" && <Field label="Day" className="max-w-field"><Input type="date" value={hear} aria-describedby="missing" onChange={(e) => setHear(e.target.value)} /></Field>}
      {reply.answer_days && (
        <div role="group" aria-labelledby="by" className="max-w-field">
          <h3 id="by" className="font-medium">By which day do they want your answer? <span className="font-normal text-quiet">Your notes can mean more than one.</span></h3>
          <div className="mt-2 grid gap-2">{reply.answer_days.map((day) => <Button key={day} variant="secondary" aria-pressed={wanted === day} disabled={saving} onClick={() => setWanted(wanted === day ? "" : day)} className="h-auto min-h-11 justify-between gap-x-4 whitespace-normal py-2 text-left aria-pressed:bg-wash aria-pressed:text-link"><span>{longDay(day)}</span>{day === letterDay && <span className="text-sm font-normal text-quiet">As in the letter</span>}</Button>)}</div>
          <Field label="Another day" className="mt-3"><Input type="date" min={today()} value={reply.answer_days.includes(wanted) ? "" : wanted} onChange={(e) => setWanted(e.target.value)} /></Field>
          {!wanted && <p className="mt-2 text-sm text-quiet">{letterDay ? "If you do not know, save it as it is. The day in the letter then stands." : "If you do not know, save it as it is. The note to them then asks."}</p>}
        </div>
      )}
      {set && changing && (
        <div className="flex max-w-field flex-wrap gap-3">
          <Field label={reply.interview && reply.test ? "Day you meet" : "Day"} className="min-w-0 flex-1 basis-40"><Input type="date" value={date} onChange={(e) => setWhen([e.target.value, time])} /></Field>
          <Field label="Your time" className="min-w-0 flex-1 basis-40"><Input type="time" value={time} onChange={(e) => setWhen([date, e.target.value])} /></Field>
        </div>
      )}
      {failed && <Note kind="problem" title={failed} />}
      <div>
        <div className="flex flex-wrap items-center gap-2">
          {reply.elsewhere && <Button variant="primary" disabled={saving} onClick={takeAlong}>{`Take my notes to ${reply.elsewhere}`}</Button>}
          {times ? <Button variant={times.length ? "ghost" : "primary"} disabled={saving} onClick={() => keep({ none: true })}>{saving ? "Saving" : times.length ? "None of these work" : "Ask for other times"}</Button>
            : start ? <><Button variant="primary" disabled={saving} onClick={() => keep({ start: true })}>{saving ? "Saving" : "Save this first day"}</Button><Button variant="ghost" disabled={saving} onClick={() => keep()}>{first ? `Leave it at ${longDay(first)}` : "Leave the day open"}</Button></>
            : <Button variant={reply.elsewhere ? "ghost" : "primary"} disabled={saving} onClick={() => keep()}>{saving ? "Saving" : calendar ? "Save it and add it to my calendar" : reply.unsure ? "It is a no" : reply.answer && !reply.call && (reply.kind !== "offer" || onlyPromises(reply.text)) ? "Save it and see my reply" : "Save it"}</Button>}
          {passed?.what === "talk" && !changing && <Button variant="secondary" disabled={saving} onClick={() => keep({ none: true })}>Ask for a new day</Button>}
          {set && !times && !changing && <Button variant="ghost" onClick={() => setChanging(true)}>{set.on ? reply.interview && reply.test ? "Change the day you meet" : "Change the day" : "Set the day"}</Button>}
          {reply.scam || reply.unsure ? <NotTheirs n={n} company={company} reply={reply} variant="ghost" saving={saving} onDone={onDone} onProblem={setProblem} />
            : <Button variant="ghost" disabled={saving} onClick={() => setFixing(true)}>Tell me what is wrong</Button>}
        </div>
        <p className="mt-3 text-sm text-quiet">{times?.length ? "The time you pick goes into your reply. " : times ? "" : reply.answer ? (reply.kind === "offer" && (reply.call || onlyPromises(reply.text)) ? "Next comes a short note to them that asks for it in writing. " : reply.call ? "Next comes a short note to them that confirms it. " : calendar ? "Next comes your reply to them. " : "") : moves ? `This then says “${moves}”. ` : ""}{reply.call ? "From your notes:" : "They wrote"} &ldquo;{start ? start.quote : reply.quote}&rdquo;</p>
      </div>
    </Band>
  );
}
