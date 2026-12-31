"use client";

import { useId, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useNewer, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Application, Kit, Message, Person } from "@/lib/agent/types";
import { addressFor, leftUnsaid, MESSAGE_NAMES, toWhom, unnamed } from "@/lib/applications.mjs";
import { gmailLink, mailLink } from "@/lib/mail-link.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { onDay, send, today } from "./band";
import { Done } from "./done";
import { isRunning, usePageWork } from "./use-page-work";
import { Copy, Doubts, NotSaved, patch, useSaved } from "./words";

const CHANNELS = ["Email", "LinkedIn"] as const;
const KNOWN = { wrote: "who wrote to you", written: "whom you wrote to", found: "from the web" };
/** The hiring team, when they would rather not write to the person I chose. */
const TEAM = "team";

export function Written({ message, children }: { message: Message; children?: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-sm text-quiet">{MESSAGE_NAMES[message.purpose] ?? "A message"}{message.to ? ` to ${message.to}` : ""}, {message.channel}</h3>
      {message.subject && <p className="mt-2 font-semibold">{message.subject}</p>}
      {children ?? <p className="mt-2 whitespace-pre-line break-words">{message.body}</p>}
    </div>
  );
}

/** What is left to do in Callback after they sent it somewhere else. */
export const THEN = "When you have sent it, press “I sent it” here.";

/** The message that still waits to be sent. */
export const unsent = (kit: Kit | null, { draft }: Application) => kit?.messages?.find((message) => message.at === draft) ?? null;

/** The message to send now, theirs to change: open it in their mail, or copy it, then say it went. I never send it. `main`: nothing else on the page is more pressing. `name`: what the log calls it, when its purpose does not say enough. */
export function Send({ application, replies, message, people, main = true, name = MESSAGE_NAMES[message.purpose] }: { application: Application; replies: Kit["replies"]; message: Message; people: Person[]; main?: boolean; name?: string }) {
  const { n, row, company, title } = application;
  const router = useRouter();
  const saved = useSaved(`message-${n}-${message.at}`, message.body, (body, from) => patch(n, { message: message.at, body, from }));
  const { text, change, flush, onKeyDown } = saved;
  const gaps = [...new Set(text.match(/\[[^\]]+\]/g))];
  const [problem, setProblem] = useState<string | null>(null);
  const email = addressFor({ ...message, body: text }, replies, people);
  const last = addressFor({}, replies, people);
  const other = !email && last;
  const where = useId();
  const saving = useWorkItem("gmail", "drafts");
  const [opened] = useState(() => new Date().toISOString());
  useNewer(opened, saving);
  const gmail = message.in_gmail;
  // What they changed here a moment ago is not in the draft yet, so until it is, Gmail opens with these words.
  const draft = gmail === "there" && text === message.body ? message.gmail?.link : null;
  const coming = gmail === "coming" && (saving?.status === "queued" || saving?.status === "running");
  const mail = message.channel === "Email" && (draft ?? (gmail ? gmailLink : mailLink)({ to: email, subject: message.subject, body: text }));
  const openIt = gmail ? "Open in Gmail" : "Open in my email";
  const keys = useCommand(main && mail && { id: "open", title: openIt, main: true, run: () => { if (gmail) window.open(mail, "_blank", "noopener"); else location.href = mail; } });
  const log = async () => {
    if (!(await flush())) return;
    // Once they know, this application is over. That goes first: it can be sent again, and each line in the log is one message.
    const wrong = (message.purpose === "withdraw" ? await send("/api/status", "POST", { n: row, expectStatus: application.status, expectReport: application.report_link, status: "Discarded" }) : null)
      ?? (await send("/api/followups/log", "POST", { appNum: row, company, role: title, channel: message.channel, notes: name, n, message: message.at }));
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return (
    <div className="rounded-2xl bg-page px-5 py-4 shadow-ring">
      {message.left_out && <p className="mb-3 text-sm font-medium">{leftUnsaid(message.left_out)}</p>}
      {message.pay_aside && <p className="mb-3 text-sm text-quiet">{message.pay_aside}</p>}
      <Written message={message}><Textarea aria-label="Your message" value={text} onChange={(e) => change(e.target.value)} onBlur={flush} onKeyDown={onKeyDown} className="field-sizing-content mt-3 min-h-24" /></Written>
      <Doubts claims={message.doubts?.filter((doubt) => text.includes(typeof doubt === "string" ? doubt : doubt.claim))} />
      <NotSaved of={saved} />
      {problem && <Note className="mt-4" kind="problem" title={problem} />}
      <p id={where} className="mt-4 text-sm text-quiet [overflow-wrap:anywhere]">{draft ? "It is in your Gmail drafts, under their email. Read it there and press Send." : !mail ? `Copy it and send it${message.to ? ` to ${message.to}` : ""} on ${message.channel}.` : email ? <>It goes to {email}{!message.to && email === last && ", who wrote to you last"}.</> : `I do not have ${message.to ? `the address of ${message.to}` : "their address"}, so you put it in yourself.${other ? ` ${unnamed(`${company} wrote to you from ${other}.`)}` : ""}`} {coming ? "I am putting it into your Gmail drafts." : draft ? "I see by myself when you sent it." : THEN}</p>
      {message.cv && <p className="mt-4 text-sm font-medium">Attach your CV before you send it. <a href={`/api/applications/${n}/file?download`} className="link">Download it</a></p>}
      {message.found && <p className="mt-4 text-sm text-quiet">I found {message.to} on the web, and the two of you have never been in touch. If you know somebody better, change the name before you send it.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {mail && <a href={mail} {...(gmail && { target: "_blank", rel: "noreferrer" })} aria-describedby={where} aria-keyshortcuts={keys} className={buttonVariants({ variant: main ? "primary" : "secondary" })}>{openIt}</a>}
        {!mail && <Copy text={text} what="the message" className={buttonVariants({ variant: main ? "primary" : "secondary" })} />}
        <Button variant="secondary" onClick={log}>I sent it</Button>
        {mail && <span className="px-3"><Copy text={text} what="the message" /></span>}
        {gaps.length > 0 && <p role="status" className="text-sm font-medium text-careful">Still to fill in: {gaps.join(", ")}</p>}
      </div>
    </div>
  );
}

/** What they wrote to them today, if it can be taken back. */
export const lastToday = ({ sent }: Application, test = false) => sent.findLast((one) => one.num !== null && one.date === today() && Boolean(one.test) === test);

/** `test`: only my reply about a test beside an offer, and without it only the rest. */
export function SentToday({ application, test = false }: { application: Application; test?: boolean }) {
  const last = lastToday(application, test);
  return last ? <Done title="You wrote to them today." path="/api/followups/log" body={{ num: last.num, n: application.n }} /> : null;
}

/** Ask for a message. `purpose`: why, which I have chosen. `first`: who it goes to when they choose nobody. `until`: the day to ask for, which they can change. `fixed`: the words are always the same, so nothing can be added to them here. `main`: nothing else on the page is more pressing. */
export function Write({ n, company, purpose, first = null, people, received = "", until, fixed = false, main = true }: { n: string; company: string; purpose: string; first?: ReturnType<typeof toWhom>; people: Person[]; received?: string; until?: string; fixed?: boolean; main?: boolean }) {
  const [channel, setChannel] = useState<string>("Email");
  const [to, setTo] = useState("");
  const [day, setDay] = useState(until);
  const [problem, setProblem] = useState<string | null>(null);
  const work = usePageWork(n).find("message");
  const [note, setNote] = useDraft(`mention-${n}`, work?.status);
  const busy = isRunning(work);
  const person = people.find((entry) => entry.name === to);
  const draft = async () => {
    setProblem(await askAgent("message", n, `${company}: draft a message`, { purpose, channel, note, received, until: day, person: person ? { name: person.name, title: person.title, notes: person.notes } : to === TEAM ? false : null }));
  };
  const keys = useCommand(main && !busy && { id: "prepare", title: "Write it for me", main: true, run: draft });
  const Where = <Field label="Where"><Select value={channel} onChange={(e) => setChannel(e.target.value)}>{CHANNELS.map((name) => <option key={name}>{name}</option>)}</Select></Field>;
  const To = <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">{first?.name ? `${first.name}, ${KNOWN[first.how]}` : first || purpose === "reply" || purpose === "more_time" ? "Whoever wrote to you last" : "The hiring team"}</option>{first?.name && <option value={TEAM}>The hiring team</option>}{people.filter((entry) => entry.name !== first?.name).map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}</Select></Field>;
  const Mention = <Field label={purpose === "thank_you" ? "One thing you talked about" : "Anything to mention"} className="@sentence:col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={purpose === "thank_you" ? "How they test each release" : undefined} /></Field>;
  return (
    <form onSubmit={sends(draft)} className="max-w-reading space-y-4">
      {until ? <Field label="Ask for time until" className="max-w-field"><Input type="date" required min={today()} value={day} onChange={(e) => setDay(e.target.value)} /></Field> : purpose === "thank_you" && Mention}
      {(problem ?? (work?.status === "failed" ? work.error : null)) && <Note kind="problem" title={problem ?? work?.error ?? ""} />}
      <Button type="submit" variant={main ? "primary" : "secondary"} aria-keyshortcuts={keys} disabled={busy}>{busy ? "Writing it" : "Write it for me"}</Button>
      {busy && <p className="at-work text-sm text-quiet"><Takes seconds={30} /></p>}
      <details><summary className="text-sm font-medium">Change who it goes to</summary><div className="mt-3 grid gap-4 @sentence:grid-cols-2">{Where}{To}{purpose !== "thank_you" && !fixed && Mention}</div></details>
    </form>
  );
}

/** Who writes next, and when, in one sentence. */
export const waitFor = (day: string, company: string) => (day <= today() ? `Write to ${company} now.` : `Nothing to do for ${company} until ${onDay(day).replace(/^on /, "")}.`);
