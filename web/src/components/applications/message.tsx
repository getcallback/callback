"use client";

import { useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import type { Application, Kit, Message, Person } from "@/lib/agent/types";
import { addressFor } from "@/lib/applications.mjs";
import { useDraft } from "@/lib/use-draft";
import { onDay, send, today } from "./band";
import { Done } from "./done";
import { isRunning, usePageWork } from "./use-page-work";
import { Copy, Doubts, NotSaved, patch, useSaved } from "./words";

const NAMES: Record<string, string> = { reply: "Your answer", follow_up: "Your follow-up", thank_you: "Your thank-you", chase: "Asking for news", withdraw: "Withdrawing your application", more_time: "Asking for more time", sooner: "Asking them to answer faster", referral: "Asking for a referral", intro: "Introducing yourself" };
const CHANNELS = ["Email", "LinkedIn"] as const;

export function Written({ message, children }: { message: Message; children?: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-sm text-quiet">{NAMES[message.purpose] ?? "A message"}{message.to ? ` to ${message.to}` : ""}, {message.channel}</h3>
      {message.subject && <p className="mt-2 font-semibold">{message.subject}</p>}
      {children ?? <p className="mt-2 whitespace-pre-line break-words">{message.body}</p>}
    </div>
  );
}

/** The message that still waits to be sent. */
export const unsent = (kit: Kit | null, { draft }: Application) => kit?.messages?.find((message) => message.at === draft) ?? null;

/** The message to send now, theirs to change: open it in their mail, or copy it, then say it went. I never send it. `main`: nothing else on the page is more pressing. */
export function Send({ application, replies, message, people, main = true }: { application: Application; replies: Kit["replies"]; message: Message; people: Person[]; main?: boolean }) {
  const { n, row, company, title } = application;
  const router = useRouter();
  const saved = useSaved(`message-${n}-${message.at}`, message.body, (body, from) => patch(n, { message: message.at, body, from }));
  const { text, change, flush } = saved;
  const gaps = [...new Set(text.match(/\[[^\]]+\]/g))];
  const [problem, setProblem] = useState<string | null>(null);
  const email = addressFor(message, replies, people);
  const where = useId();
  const mail = message.channel === "Email" && `mailto:${encodeURIComponent(email ?? "")}?subject=${encodeURIComponent(message.subject ?? "")}&body=${encodeURIComponent(text)}`;
  const log = async () => {
    if (!(await flush())) return;
    // Once they know, this application is over. That goes first: it can be sent again, and each line in the log is one message.
    const wrong = (message.purpose === "withdraw" ? await send("/api/status", "POST", { n: row, expectStatus: application.status, expectReport: application.report_link, status: "Discarded" }) : null)
      ?? (await send("/api/followups/log", "POST", { appNum: row, company, role: title, channel: message.channel, notes: NAMES[message.purpose] }));
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return (
    <div className="rounded-2xl bg-page px-5 py-4 shadow-ring">
      <Written message={message}><Textarea aria-label="Your message" value={text} onChange={(e) => change(e.target.value)} onBlur={flush} className="field-sizing-content mt-3 min-h-24 border-line" /></Written>
      <Doubts claims={message.doubts?.filter((claim) => text.includes(claim))} />
      <NotSaved of={saved} />
      {problem && <Note className="mt-4" kind="problem" title={problem} />}
      {mail && <p id={where} className="mt-4 text-sm text-quiet [overflow-wrap:anywhere]">{email ? <>It goes to {email}{!message.to && ", who wrote to you last"}.</> : `I do not have ${message.to ? `the address of ${message.to}` : "their address"}, so you put it in yourself.`}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {mail && <a href={mail} aria-describedby={where} className={buttonVariants({ variant: main ? "primary" : "secondary" })}>Open in my email</a>}
        <Button variant={mail || !main ? "secondary" : "primary"} onClick={log}>I sent it</Button>
        <span className="px-3"><Copy text={text} what="the message" /></span>
        {gaps.length > 0 && <p role="status" className="text-sm font-medium text-careful">Still to fill in: {gaps.join(", ")}</p>}
      </div>
    </div>
  );
}

export function SentToday({ application }: { application: Application }) {
  const last = [...application.sent].reverse().find(({ num, date }) => num !== null && date === today());
  return last ? <Done title="You wrote to them today." path="/api/followups/log" body={{ num: last.num }} /> : null;
}

/** Ask for a message. With `purpose` I have chosen why; without it they choose, before applying. `until`: the day to ask for, which they can change. `main`: nothing else on the page is more pressing. */
export function Write({ n, company, purpose, people, received = "", until, main = !until }: { n: string; company: string; purpose?: string; people: Person[]; received?: string; until?: string; main?: boolean }) {
  const [chosen, setWhy] = useState<string | null>(null);
  const [channel, setChannel] = useState<string>("Email");
  // The company page links here with the person picked.
  const asked = useSearchParams().get("to");
  const [to, setTo] = useState(people.find((entry) => entry.name === asked)?.name ?? "");
  const [day, setDay] = useState(until);
  const [problem, setProblem] = useState<string | null>(null);
  const work = usePageWork(n).find("message");
  const [note, setNote] = useDraft(`mention-${n}`, work?.status);
  const busy = isRunning(work);
  const person = people.find((entry) => entry.name === to);
  // Only someone they know can refer them. A recruiter or the hiring team is who a referral goes to.
  const why = chosen ?? (person?.type === "internal-referral" ? "referral" : "intro");
  const about = purpose ?? why;
  const draft = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(await askAgent("message", n, `${company}: draft a message`, { purpose: about, channel, note, received, until: day, person: person ? { name: person.name, title: person.title, notes: person.notes } : null }));
  };
  const Where = <Field label="Where"><Select value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((name) => <option key={name}>{name}</option>)}</Select></Field>;
  const To = <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">{purpose === "reply" || purpose === "more_time" ? "Whoever wrote to you last" : "The hiring team"}</option>{people.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}</Select></Field>;
  const Mention = <Field label={about === "thank_you" ? "One thing you talked about" : "Anything to mention"} className="sm:col-span-2"><Input value={note} maxLength={400} onChange={(e) => setNote(e.target.value)} placeholder={about === "thank_you" ? "How they test each release" : undefined} /></Field>;
  return (
    <form onSubmit={draft} className="max-w-reading space-y-4">
      {!purpose ? (
        <div className="grid gap-4 sm:grid-cols-3"><Field label="Why"><Select value={why} onChange={(e) => setWhy(e.target.value)}><option value="referral">Ask for a referral</option><option value="intro">Introduce yourself</option></Select></Field>{Where}{To}{Mention}</div>
      ) : until ? <Field label="Ask for until" className="max-w-field"><Input type="date" required min={today()} value={day} onChange={(e) => setDay(e.target.value)} /></Field> : purpose === "thank_you" && Mention}
      {(problem ?? (work?.status === "failed" ? work.error : null)) && <Note kind="problem" title={problem ?? work?.error ?? ""} />}
      <Button type="submit" variant={purpose && main ? "primary" : "secondary"} disabled={busy}>{busy ? "Writing it" : "Write it for me"}</Button>
      {purpose && <details><summary className="text-sm font-medium">Change who it goes to</summary><div className="mt-3 grid gap-4 sm:grid-cols-2">{Where}{To}{purpose !== "thank_you" && Mention}</div></details>}
    </form>
  );
}

/** Who writes next, and when, in one sentence. */
export const waitFor = (day: string, company: string) => (day <= today() ? `Write to ${company} now.` : `Nothing to do for ${company} until ${onDay(day).replace(/^on /, "")}.`);
