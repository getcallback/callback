"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, refresh, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Application, Kit, Message, Person } from "@/lib/agent/types";
import { chosen, pasteAt, pasteName, toMove, toWhom } from "@/lib/applications.mjs";
import { onLeaving } from "@/lib/offers.mjs";
import { useCommand } from "@/lib/use-command";
import { atWords, Band, onDay, send, today } from "./band";
import { Done } from "./done";
import { lastToday, Send, SentToday, unsent, waitFor, Write } from "./message";
import { PasteReply } from "./paste-reply";
import { Meeting, Overlap } from "./reply-card";
import { NoTest, TestPart } from "./their-test";

const WRITE: Record<string, (company: string) => string> = {
  reply: (company) => `Reply to ${company}.`, follow_up: (company) => `Follow up with ${company}.`, thank_you: (company) => `Thank ${company} for the interview.`, new_time: (company) => `Ask ${company} for a new time.`, chase: (company) => `Ask ${company} for news.`, withdraw: (company) => `Tell ${company} you are no longer applying.`, sooner: (company) => `Ask ${company} to answer faster.`,
};

/** The box for what they wrote stands under Messages. It opens there, with the keyboard in it. */
function toPaste() {
  const box = document.getElementById("wrote")!;
  box.closest("details")!.open = true;
  box.querySelector("textarea")!.focus();
}

/** The day of an interview, as they were told it. */
function DayForm({ n, day, at, onSaved }: { n: string; day: string; at: string; onSaved: () => void }) {
  const router = useRouter();
  const [[date, time], setWhen] = useState([day, at]);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    const wrong = await send(`/api/applications/${n}`, "PATCH", { interview_on: date, interview_at: time });
    setProblem(wrong);
    if (wrong) return;
    onSaved();
    router.refresh();
  };
  return (
    <>
      <form onSubmit={sends(save)} className="flex max-w-field flex-wrap items-end gap-3">
        <Field label="Day" className="min-w-0 flex-1 basis-40"><Input type="date" required value={date} onChange={(e) => setWhen([e.target.value, time])} /></Field>
        <Field label="Your time" className="min-w-0 flex-1 basis-40"><Input type="time" value={time} onChange={(e) => setWhen([date, e.target.value])} /></Field>
        <Button type="submit" variant="secondary" className="min-h-11">Save the day</Button>
      </form>
      {problem && <Note kind="problem" title={problem} />}
    </>
  );
}

/** While the company still has to name a day: they may have heard it on the phone, or picked it on a page of theirs. */
function NextDay({ n }: { n: string }) {
  const [open, setOpen] = useState(false);
  return open ? <DayForm n={n} day="" at="" onSaved={() => setOpen(false)} /> : <button type="button" onClick={() => setOpen(true)} className="link block min-h-11 text-sm">We agreed on a day to talk</button>;
}

/** They signed somewhere else, and still have an interview here. */
function SayNo({ application: { n, company, out }, main }: { application: Application & { out: boolean }; main: boolean }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const say = async () => {
    const wrong = await send(`/api/applications/${n}`, "PATCH", { goodbye: !out }) ?? (out ? null : await askAgent("message", n, `${company}: draft a message`, { purpose: "withdraw", channel: "Email" }));
    setProblem(wrong);
    router.refresh();
  };
  return <>{problem && <Note kind="problem" title={problem} />}<Button variant={out ? "ghost" : main ? "primary" : "secondary"} onClick={say}>{out ? "I will still go" : "Tell them no"}</Button></>;
}

/** As long as I ask them to thank somebody for an interview, or to ask for news about it: nobody from the company came. */
function NoShow({ n }: { n: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const say = async () => {
    const wrong = await send(`/api/applications/${n}`, "PATCH", { no_show: true });
    setProblem(wrong);
    if (wrong) return;
    void refresh(); // I write the note now
    router.refresh();
  };
  return <>{problem && <Note kind="problem" title={problem} />}<Button variant="ghost" onClick={say}>They did not come</Button></>;
}

/** What they told the company they would send or do. Only they know when it is done, so it stays until they say so. */
function Promised({ application: { n, company, promised } }: { application: Application }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const done = async (what: string) => {
    const wrong = await send(`/api/applications/${n}`, "PATCH", { promised: what, done: true });
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return (
    <Band title={`What you promised ${company}`}>
      <ul role="list" className="rows">
        {promised.map(({ what, by }) => (
          <li key={what} className="flex items-baseline justify-between gap-6">
            <div className="min-w-0"><p className="break-words">{what}</p>{by && <p className="text-sm text-quiet">You said by {onDay(by).replace(/^on /, "")}.</p>}</div>
            <Button size="sm" variant="secondary" aria-label={`I did it: ${what}`} onClick={() => done(what)}>I did it</Button>
          </li>
        ))}
      </ul>
      {problem && <Note kind="problem" title={problem} />}
    </Band>
  );
}

/** An interview that is coming: when, who, and getting ready for it. */
function Coming({ application, kit, draft, people, practice, planned, main }: { application: Application; kit: Kit | null; draft: Message | null; people: Person[]; practice: string | null; planned: boolean; main: boolean }) {
  const { n, company, interview_on: day, clash } = application;
  const met = kit?.met;
  const call = kit?.interview?.on === day ? kit?.interview : null;
  const invited = toMove(application, kit);
  const [changing, setChanging] = useState(!day);
  // On the day itself they read, and no longer practise.
  const now = day === today();
  const read = now && planned;
  const [href, words] = read ? [`/interviews?application=${n}`, "Read this 15 minutes before"] : [practice ? `/interviews/${practice}` : `/interviews?application=${n}`, practice ? "Continue your practice" : "Practise for it"];
  const no = application.signed_with && !application.checking; // they took another job, so to say no is what most people do
  const green = main && !no && (read || !now);
  const router = useRouter();
  const keys = useCommand(green && { id: "open", title: words, main: true, run: () => router.push(href) });
  // From the day on they can tell me that it is over. Before it, this is only for a talk that came early.
  const tell = <Link href={`/interviews?open=real&job=${n}`} className={buttonVariants({ variant: now ? "secondary" : "ghost" })}>Tell me how it went</Link>;
  const practise = <Link href={href} aria-keyshortcuts={keys} className={buttonVariants({ variant: green ? "primary" : "secondary" })}>{words}</Link>;
  return (
    <Band title={day ? `You meet ${company} ${onDay(day)}${call?.at ? ` at ${atWords(call.at, call.there)}` : ""}.` : `You have an interview with ${company}.`} why={application.signed_with ? application.checking ? `${application.signed_with} still checks your background, so going keeps this one open.` : `${chosen({ company: application.signed_with, keeps: application.staying })}. If you do not go, tell them soon, so the time is free for someone else.` : day ? undefined : "Give me the day and I will remind you, and tell you when to thank them."}>
      {/* The reply that waits above says it already. */}
      {clash && !(application.owes && application.drafted) && <Overlap clash={clash} />}
      {invited && <Write n={n} company={company} purpose="reply" people={people} received={invited} main={false} />}
      {/* They had said yes already, so nothing above waits for it. */}
      {!application.owes && draft?.purpose === "reply" && <Send key={draft.at} application={application} replies={kit?.replies} message={draft} people={people} main={false} />}
      {call && <Meeting interview={call} />}
      {met && <p className="text-sm text-quiet">You met {new Intl.ListFormat("en").format(met.with) || "them"} {onDay(met.on)}.</p>}
      {changing && <DayForm n={n} day={day ?? ""} at={call?.at ?? ""} onSaved={() => setChanging(false)} />}
      <div className="flex flex-wrap items-center gap-2">
        {application.signed_with && no && <SayNo application={{ ...application, out: false }} main={main} />}
        {practise}
        {application.signed_with && !no && <SayNo application={{ ...application, out: false }} main={false} />}
        {now && tell}
        {call?.starts && !application.may_be_no_show && <a href={`/api/applications/${n}/calendar`} className={buttonVariants({ variant: "secondary" })}>Add it to my calendar</a>}
        {!changing && <Button variant="ghost" onClick={() => setChanging(true)}>Change the day</Button>}
        {!now && tell}
        {application.may_be_no_show && <NoShow n={n} />}
      </div>
    </Band>
  );
}

/** They will not do the test, and nothing else is on with this company. */
function Refused({ n, company, saving, onClose }: { n: string; company: string; saving: boolean; onClose: () => void }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    const wrong = await send(`/api/applications/${n}/test`, "PATCH", { declined: false });
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return (
    <Band title={`You will not do the test from ${company}.`} why="The application stays open. They may still be waiting for the test, so tell them in a line or two. If you no longer want this job, close it.">
      {problem && <Note kind="problem" title={problem} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={saving} onClick={onClose}>Close this application</Button>
        <Button variant="ghost" onClick={undo}>Undo</Button>
      </div>
    </Band>
  );
}

/** After applying: the one thing to do now. A test and an interview stand side by side, the nearest first, then the message whose day has come. */
export function NextPart({ application, kit, people, practice, planned, saving, onClose }: { application: Application; kit: Kit | null; people: Person[]; practice: string | null; planned: boolean; saving: boolean; onClose: () => void }) {
  const { n, company, status, message, person, interview_on: day } = application;
  const draft = unsent(kit, application);
  const waiting = message && "on" in message && message.on > today();
  const test = application.test && kit?.test ? kit.test : null;
  const now = message && "on" in message && !waiting && !(test && message.purpose === "chase") ? message : null; // they wait for the test
  // A note that asks them to decide sooner can go out while the interview, or the test, is still ahead.
  const early = message && "on" in message && message.purpose === "sooner";
  const coming = application.ahead;
  // On the day itself the interview comes first. Any other day, they are waiting for this.
  const meeting = coming && day === today();
  const later = coming && application.test?.later; // they meet before the test is due
  const thanks = test && now && /^(thank_you|new_time)$/.test(now.purpose) && !application.owes;
  // As on Today and in the list: a test can go before a note that can wait an hour.
  const testFirst = application.next === "Do their test";
  const main = !meeting && !testFirst;
  // Beside a test that comes before the offer they only talked about, the test has the main button.
  const replyMain = application.spoken ? main : !meeting;
  const words = now && (draft?.purpose === now.purpose && draft.by === now.by ? <Send key={draft.at} application={application} replies={kit?.replies} message={draft} people={people} main={main} /> : <Write key={now.purpose} n={n} company={company} purpose={now.purpose} first={toWhom(kit, now.purpose, application.sent.length)} people={people} fixed={now.purpose === "withdraw" && application.staying} main={main} />);
  const reading = useWorkItem("reply", n);
  // I write the reply right after I have read their message.
  const writing = /^(queued|running)$/.test(reading?.status ?? "");
  const answer = application.owes && (
    <Band title={application.ask_letter ? `Ask ${company} for the offer in writing.` : application.called ? `Confirm what you agreed with ${company}.` : WRITE.reply(company)} why={writing ? <p className="at-work">I am writing it now. <Takes seconds={30} /></p> : draft && application.clash ? `${application.clash.say}${application.clash.asked ? "" : " This reply does not, so change it before you send it."}` : undefined}>
      {application.drafted && draft ? <Send key={draft.at} application={application} replies={kit?.replies} message={draft} people={people} main={replyMain} name={application.called ? "Your note after the call" : undefined} />
        : !writing && <Write n={n} company={company} purpose="reply" people={people} received={kit?.replies?.find((reply) => reply.kept && reply.answer && !(application.spoken && reply.test))?.text} main={replyMain} />}
    </Band>
  );
  const ask = early && now && (coming || test) && <Band title={WRITE.sooner(company)} why={now.why}>{words}</Band>;
  const first = answer || (!testFirst && ask);
  const went = !coming && day && day <= today() ? day : application.met?.on;
  const named = status === "Interview" && !coming && <NextDay n={n} />;
  // Before the note to them, because what they promised goes into it. And after it, because the day they promised to write by is only asked there.
  const goOver = went && status !== "Offer" && now?.purpose !== "withdraw" && kit?.review?.on !== went && (kit?.interview?.told === went ? <p className="text-sm"><Link href="/interviews?view=past" className="link">You told me how it went.</Link> I go through it first{now?.purpose === "thank_you" && ", and then I write this note with what is worth saying"}.</p> : <p className="text-sm"><Link href={`/interviews?open=real&job=${n}`} className="link">Tell me how it went</Link> while you still remember it.{now?.purpose === "thank_you" && " What you promised them then goes into this note."}</p>);
  const absent = !coming && application.may_be_no_show && <div className="-ml-4"><NoShow n={n} /></div>;
  const note = now && (
    <Band title={status === "Hired" ? `Tell ${company} that you will not start there.` : WRITE[now.purpose](company)} why={now.why}>
      {status === "Hired" && kit?.offer && application.offer && onLeaving(kit.offer.clauses, application.offer.figures).map((quote) => <p key={quote} className="text-sm text-quiet">Their offer says &ldquo;{quote}&rdquo;</p>)}
      {goOver}
      {words}
      {now.purpose === "withdraw" && day && day >= today() && !application.staying && kit?.out_since && <div className="-ml-4"><SayNo application={{ ...application, out: true }} main={false} /></div>}
      {/^(thank_you|chase)$/.test(now.purpose) && absent}
      {/^(chase|new_time)$/.test(now.purpose) && named}
    </Band>
  );
  // Once they said no to the test, the application waits for the company, until they close it themselves.
  const refused = Boolean(kit?.no_test) && status === "Assessment" && !coming && !answer && !note;
  const owed = application.promised.length > 0 && <Promised application={application} />;
  const noteFirst = Boolean(answer || coming || test || (now && now.purpose !== "chase"));
  const comes = coming && <Coming application={application} kit={kit} draft={draft} people={people} practice={practice} planned={planned} main={meeting || (!first && (!test || Boolean(later)))} />;
  /** One way back at a time, because two green bars with Undo leave them guessing which is which. What went out is the last, and what they promised goes with it. */
  const did = [
    now?.purpose === "new_time" && <Done key="absent" title="You said that they did not come." path={`/api/applications/${n}`} method="PATCH" body={{ no_show: false }} />,
    kit?.test?.sent === today() && <Done key="test" title={kit.test.hand_in === "online" ? "You did the test." : "You sent the test in."} path={`/api/applications/${n}/test`} />,
    !refused && kit?.no_test === today() && <Done key="no-test" title="You said no to the test." path={`/api/applications/${n}/test`} method="PATCH" body={{ declined: false }} />,
    ...(kit?.promised ?? []).filter(({ done }) => done === today()).map(({ what }) => <Done key={what} title={`Done: ${what}`} path={`/api/applications/${n}`} method="PATCH" body={{ promised: what, done: false }} />),
    !now && !answer && lastToday(application) && <SentToday key="sent" application={application} />,
  ].filter(Boolean).at(-1);

  return (
    <div className="space-y-6">
      {!meeting && first}
      {later && comes}
      {!noteFirst && owed}
      {thanks && !application.test!.soon && note}
      {kit && test ? <TestPart application={application} kit={kit} test={test} main={!first && !later && !(thanks && !application.test!.soon)} beside={(!first && ask && <>{ask}{comes}</>) || (!later && comes) || (thanks && application.test!.soon && note)} />
        : coming ? comes
        : pasteAt(application, kit, today()) === "top" ? <Band title={application.test ? `${company} sent you a test.` : `${company} wrote back.`} why={application.test ? "Paste what they sent. I find the deadline and plan it with you." : "Paste it here. I tell you what it means and write your reply."}><PasteReply n={n} company={company} main />{application.test && <NoTest n={n} />}</Band>
        : answer ? null
        : note ? note
        : refused ? <Refused n={n} company={company} saving={saving} onClose={onClose} />
        : message && "stop" in message ? <Band title={message.out ? `You are done with ${company}.` : `${company} has not answered.`} why={message.stop}>{goOver}{named}{!message.out && <Link href="/jobs" className={buttonVariants({ variant: "secondary" })}>See your best jobs</Link>}</Band>
        : person ? <Band title={`Now ${company} has to answer.`} why={`Only ${person.written ? "the" : "a"} message to ${person.name} is left for you.`}><a href="#note" className={buttonVariants()}>{person.written ? "Read your message and send it" : "See who it is"}</a></Band>
        : <Band title={owed ? `After that, ${company} has to answer.` : waiting && !goOver ? waitFor(message.on, company) : `Now ${company} has to answer.`} why={waiting ? (kit?.hear_by ? message.why : `If they do not answer by ${goOver ? onDay(message.on).replace(/^on /, "") : "then"}, I will help you write a short note.`) : "I will tell you when it is time to write."}>{goOver}{absent}{named}{!application.spoken && <a href="#wrote" onClick={toPaste} className={buttonVariants({ variant: "secondary" })}>{pasteName(company)}</a>}</Band>}
      {meeting && first}
      {noteFirst && owed}
      {did}
    </div>
  );
}
