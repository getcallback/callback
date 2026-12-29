"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { landed, useRouter } from "@/lib/use-router";
import { ArrowUpRight } from "lucide-react";
import { askAgent, refresh } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Filter, noLetters } from "@/components/ui/field";
import { Head } from "@/components/ui/head";
import { ClientNote, Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { ToPart } from "@/components/ui/to-part";
import type { Application, Correction, Fact, Kit, Message, MoreTime, PayTalk, Person, Question, JobDates, Settling, Reason } from "@/lib/agent/types";
import type { Known } from "@/lib/you/types";
import { whereToWrite } from "@/lib/apply/where-to-write.mjs";
import { doubtsOnce, pasteAt, pasteName, stillNew, unnamed, WORTH_APPLYING } from "@/lib/applications.mjs";
import { STATUSES, statusName } from "@/lib/statuses.mjs";
import { whyNotSaved } from "@/lib/stopped";
import { whenBack } from "@/lib/when-back.mjs";
import { Band, Busy, today } from "./band";
import { BeforePart } from "./before-part";
import { AnswersPart, Copy, LetterPart } from "./words";
import { CvPart } from "./cv-part";
import { Done } from "./done";
import { JobPart } from "./job-part";
import { LookUp, type Part } from "./look-up";
import { PayPart } from "./pay-talk";
import { Settle } from "./settle";
import { PutRight, SomethingWrong, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { SwitchAccount } from "@/components/settings/claude";
import { OfferPart } from "./offer-part";
import { InterviewPart } from "./interview-part";
import { DatesPart } from "./job-dates";
import { Signed } from "./moment";
import { Questions } from "@/components/today/questions";
import { KnownPeople } from "@/components/you/known-people";
import { unsent, Written } from "./message";
import { PeoplePart } from "./people-part";
import { Closed, type Ending } from "./closed";
import { NextPart } from "./next-part";
import { PasteReply } from "./paste-reply";
import { OnHold, ReplyCard } from "./reply-card";
import { SentPart } from "./sent-part";
import { NotOnPage } from "./tell-me";
import { TestPart, TestReply } from "./their-test";
import { isRunning, usePageWork } from "./use-page-work";

const toCheck = (list: unknown[] | undefined, one: string) => (list?.length ? `${list.length} ${one}${list.length === 1 ? "" : "s"} to check` : undefined);

/** What the user asks for, takes and refuses, for the offer. Only this page shows it. */
export type PayNotes = { goal: string; happy: string; floor: string };

/** What they pressed can be far below this note, and then nothing would seem to happen. */
const intoView = (note: HTMLElement | null) => note?.scrollIntoView({ block: "center" });

/** `client`: a client of the user's employer, where I never suggest writing to anyone before they apply. */
export function ApplicationScreen({ application, kit, past, connected, people, client, pay, ask, post, sources, study, known, upNext, ending, named, backing, short, time, reason, beside, talk, settling, dates, took, practice, references, planned, justApplied }: { application: Application; kit: Kit | null; /** Their schools and past employers. */ past: string[]; /** They gave me their LinkedIn connections. */ connected: boolean; people: Person[]; client: boolean | "maybe"; pay: PayNotes | null; ask: Question | null; post: string | null; sources: Fact[]; /** What I wrote about the job before studies had parts. */ study: string | null; known: Known[]; /** The application to go on with, once this one is sent. */ upNext: { n: string; company: string; title: string } | null; ending: Ending | null; named: string | null; backing: string[]; short: string | null; time: MoreTime | null; reason: Reason | null; beside: boolean; /** A practice for this job they stopped partway. */ practice: string | null; /** There is something to read right before their interview. */ planned: boolean; talk: PayTalk; settling: Settling | null; dates: JobDates | null; /** What the search took, once they have signed. */ took: { applications: number; conversations: number } | null; /** What to send each person they name, once the company asked for some. */ references: string | null; justApplied: boolean | "seen" }) {
  const { n, company, title, stage, status, job_id: jobId, keeps } = application;
  const url = /^https?:/.test(application.url) ? application.url : null; // a job they pasted has no page
  const router = useRouter();
  const { find, waiting: stopped } = usePageWork(jobId, n);
  const [since] = useState(today);
  const [prepare, redoCv, redoLetter] = [find("prepare"), find("cv"), find("letter")];
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The status just picked, for as long as it can be taken back. */
  const [moved, setMoved] = useState<string | null>(justApplied ? "Applied" : null);
  /** The message they just saved, for as long. */
  const [kept, setKept] = useState<string | null>(null);
  // The page says it once, so an address they come back to, or keep, does not say it again.
  useEffect(() => { if (justApplied) window.history.replaceState(null, "", `/applications/${n}`); }, [justApplied, n]);
  const busy = [prepare, redoCv, redoLetter].find(isRunning);
  /** They told me something about themselves, and I weigh the job again with it. */
  const weighing = isRunning(find("evaluate"));
  // What the user types now would be lost under the new version. The CV is another matter: while it is written, nobody touches the letter or the answers.
  const rewriting = !isRunning(redoLetter) ? null : redoLetter?.status === "queued" && (isRunning(prepare) || isRunning(redoCv)) ? "behind" : "now";

  const untrue = kit?.cv?.untrue ?? [];
  const getReady = async () => setProblem(jobId ? await (untrue.length ? askAgent("cv", jobId, `${company}: CV`, { untrue: true }) : askAgent("prepare", jobId, `${company}: application`)) : "I do not have a link to this post, so I cannot read it again.");
  const save = async (path: string, method: string, body: object) => {
    setSaving(true);
    setProblem(null);
    const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) setProblem(await whyNotSaved(res));
    if (res?.ok || res?.status === 409) router.refresh(); // 409: it moved in another tab, so show where it stands
    void landed().then(() => setSaving(false)); // what they pressed looks pressed until the page shows what came of it
    return res?.ok ? ((await res.json().catch(() => ({}))) as { rests?: boolean | null }) : null;
  };
  const row = { n: application.row, expectStatus: status, expectReport: application.report_link };
  /** Whether my search rests, as the answer to signing said. */
  const [rests, setRests] = useState(false);
  const setStatus = async (next: string) => {
    const saved = await save("/api/status", "POST", { ...row, status: next });
    if (!saved) return false;
    if (next === "Hired") {
      setRests(saved.rests === true);
      if (!saved.rests) setProblem("I could not stop what I am doing. To stop it, press the line about it in the menu.");
      if (!keeps) void askAgent("outcome", n, `${company}: save how it ended`);
    }
    // They may ask what you want to earn on the first call, so the figure is there before it.
    if (/^(Responded|Interview)$/.test(next) && !talk.on) void askAgent("pay", n, `${company}: what the job pays`);
    setMoved(next);
    setKept(null);
    return true;
  };
  const undoStatus = async () => {
    if (moved === status && !(await save("/api/status", "POST", { ...row, undo: true }))) return;
    if (kept && !(await save(`/api/applications/${n}/reply`, "POST", { at: kept, undo: true }))) return;
    setKept(null);
    void refresh(); // what rested because they signed goes on again
    if (!signed) setMoved(null); // the signed panel stays until the page knows where it stands again
  };
  const top = useRef<HTMLHeadingElement>(null);
  const goOn = () => {
    if (!kit?.settle?.plan) void askAgent("settle", n, `${company}: your first 90 days`);
    setMoved(null);
    requestAnimationFrame(() => top.current?.focus());
  };

  const [right, setRight] = useState<Correction | null>(null);
  const say = async (kind: Wrong) => {
    const { data, error } = await tell({ job: jobId! }, kind);
    if (!data) return error;
    setRight(data);
    router.refresh();
    return null;
  };
  const unsay = async () => {
    const wrong = await takeBack(right!.id);
    setProblem(wrong);
    if (wrong) return;
    setRight(null);
    router.refresh();
  };

  const { unanswered } = application;
  const ready = Boolean(kit?.cv && kit.letter != null && !untrue.length);
  // Every part is one line under what comes next, with what is left for them in it at the far end.
  const before = stage === "ready" || stage === "looked";
  // The best moment there is stands alone. What is still to settle comes when they ask for it, or the next time they are here. To stay is a quieter one.
  const signed = moved === "Hired" && status === "Hired" && !keeps;
  /** They sent it a moment ago. */
  const sent = moved === "Applied" && status === "Applied";
  const job: Part = { id: "job", name: "The job", about: before && ready && application.score !== null ? `${application.score.toFixed(1)}, ${application.words?.toLowerCase()}` : null, body: <JobPart application={application} kit={kit} people={people} post={post} study={study} pay={before ? <PayPart n={n} company={company} talk={talk} named={null} /> : null} /> };
  const papers: Part[] = [
    ...(kit?.cv ? [{ id: "cv", name: "Your CV", state: before ? toCheck(doubtsOnce(kit.cv.new_wording ?? []), "claim") : undefined, body: <CvPart n={n} kit={kit} cv={kit.cv} jobId={jobId} company={company} open={before} /> }] : []),
    ...(kit?.letter || (before && kit?.letter === "") ? [{ id: "letter", name: !before && kit.letter_unasked ? "Letter, which their form had no place for" : "Letter", state: kit.letter ? toCheck(doubtsOnce(kit.letter_doubts ?? []), "claim") : kit.letter_unasked ? "Not asked for" : "Empty", body: <LetterPart n={n} kit={kit} letter={kit.letter} jobId={before ? jobId : null} company={company} locked={rewriting} sent={!before} sources={before ? sources : []} /> }] : []),
    ...(kit?.answers?.length ? [{ id: "answers", name: "Answers", state: [unanswered && `${unanswered} for you`, toCheck(kit.answers.flatMap((answer) => doubtsOnce(answer.doubts ?? [])), "claim")].filter(Boolean).join(", ") || undefined, body: <AnswersPart n={n} answers={kit.answers} intro={!before ? null : kit.real_questions ? "These are the questions on their form." : kit.form_read ? "I have read their form. What it asks is here, with what I had written before that." : `Their form is not public, so these are the ones ${kit.evaluation?.to_answer?.length ? "in the post, and the ones " : ""}most companies ask. I will read the real ones when we fill it in.`} locked={rewriting} sent={!before} /> }] : []),
  ];
  const plan = kit?.evaluation?.interview;
  const messages = (kit?.messages ?? []).filter((message) => message !== unsent(kit, application) && message.at !== application.test_reply);
  const received = kit?.replies?.filter((reply) => reply.kept) ?? [];
  // What they wrote comes before anything else on the page, wherever the application stands.
  const newest = kit?.replies?.[0];
  const reply = find("reply");
  // It lasts until their message is on the page, or the page would say for a moment that nobody wrote.
  const reading = isRunning(reply) && (reply!.step !== "Writing your reply" || newest?.text !== String(reply!.input?.text ?? "").trim());
  const unread = newest && !newest.kept ? <ReplyCard key={newest.at} n={n} company={company} keeps={keeps} reply={newest} clash={application.clash} times={application.times} status={status} first={settling?.start_on ?? null} onStatus={setStatus} onKept={(changed) => { setKept(newest.at); if (!changed) setMoved(null); }} onDone={() => router.refresh()} /> : null;
  const suspect = application.scam && !unread ? received.find((entry) => entry.scam && !entry.posed) : null;
  const theirs = unread ?? (suspect ? <OnHold n={n} company={company} reply={suspect} why={application.scam!} saving={saving} sent={!before} onLetGo={() => setStatus(before ? "SKIP" : "Discarded")} onDone={() => router.refresh()} /> : null);
  const purpose = application.message && "purpose" in application.message ? application.message.purpose : null;
  /** They took another job, or stay in theirs, so an offer here gets a polite no. */
  const out = purpose === "withdraw";
  // A test that came after the offer stands beside it, what is due first comes first.
  const test = application.test && kit?.test ? kit.test : null;
  const testFirst = Boolean(test) && !application.test!.later;
  const offers = [
    <section key="offer" id={test ? "offer" : undefined} className="scroll-mt-24"><OfferPart application={application} kit={kit} work={find("offer")} pay={pay} named={named} backing={backing} short={short} time={time} reason={reason} reasoning={find("reason")} beside={beside} people={people} saving={saving} onStatus={setStatus} main={!testFirst} /></section>,
    test && <section key="test" id="test" className="scroll-mt-24"><TestPart application={application} kit={kit!} test={test} main={testFirst} beside={<TestReply application={application} kit={kit!} people={people} writing={isRunning(reply) && Boolean(newest?.test)} />} /></section>,
  ];
  const thread = (mine: Message[]): Part[] => (mine.length + received.length ? [{ id: "messages", name: "Messages", body: (
    <ul className="max-w-reading divide-y divide-line">
      {[...mine.map((message) => ({ at: message.at, body: <><Written message={message} /><Copy text={message.body} what="what you wrote" /></> })), ...received.map((entry) => ({ at: entry.at, body: <><p className="text-sm text-quiet">{entry.posed ? unnamed(`Somebody else ${entry.call ? "called" : "wrote this"} in the name of ${company}`) : entry.call ? "Your notes of the call" : "They wrote"}</p><p className="mt-2 whitespace-pre-line break-words">{entry.text}</p></> }))].sort((a, b) => b.at.localeCompare(a.at)).map(({ at, body }) => <li key={at} className="py-6 first:pt-0">{body}</li>)}
    </ul>
  ) }] : []);
  // In their own order it never moves: the first line once it is sent, and the last one before.
  const folded = theirs || sent || before || stage === "closed" || (stage === "offer" && !out);
  const paste = folded ? "folded" : pasteAt(application, kit, today());
  // On a new day it can fold up. Half a message can be in it, so what was open on the day they opened this page stays open.
  const stays = !folded && pasteAt(application, kit, since) === "open";
  const wrote: Part[] = paste === "top" ? [] : [{ id: "wrote", name: pasteName(company), open: paste === "open" || stays || (reply?.status === "failed" && !theirs), body: <div className="max-w-reading space-y-4"><PasteReply n={n} company={company} asked /><p className="text-sm"><Link href={`/applications/call?n=${n}`} className="link">They called me</Link></p></div> }];
  const toWrite = kit?.people?.found.find((person) => person.message && !person.message.sent);
  // After they applied it opens for as long as I speak of a note, and for the day they sent one. Then it is theirs to open.
  const writing = Boolean(application.person) || (known.length > 0 && stillNew(application.applied, since)) || kit?.people?.found.some(({ message }) => message?.sent === today());
  const someone: Part = { id: "follow-up", name: "Who to write to", about: toWrite && (before || application.person) ? `The message to ${toWrite.name} is ready` : null, open: !before && writing, body: <div className="max-w-reading"><KnownPeople company={company} n={n} known={known} open={Boolean(kit?.people?.found.length)}><PeoplePart application={application} kit={kit} people={people} past={past} connected={connected} known={known} says={whereToWrite(post)} /></KnownPeople></div> };
  const lookUp: Part[] = before ? [
    ...papers, ...(ready ? [job] : []),
    ...(client ? [] : [someone]), ...thread(kit?.messages ?? []), ...wrote,
  ] : [
    ...wrote,
    ...(references && !out ? [{ id: "references", name: "For the people you name", about: unnamed(`${company} asked for references`), body: <div className="max-w-reading"><p className="text-quiet">{unnamed(`Send this to each of them before you give ${company} their names.`)} Put their own name where the brackets are.</p><p className="my-4 whitespace-pre-line break-words">{references}</p><Copy text={references} what="the note to the people you name" /></div> }] : []),
    ...(dates && !out ? [{ id: "dates", name: "Your dates, before they check them", about: dates.jobs.some(({ ask }) => ask.length) ? "Something to look at" : null, body: <DatesPart company={company} dates={dates} /> }] : []),
    ...(status === "Applied" && !out && (!client || known.length > 0) ? [someone] : []),
    ...(plan && /^(applied|interview)$/.test(stage) ? [{ id: "interview", name: "What they will ask", open: application.ahead, body: <InterviewPart n={n} kit={kit} practise={status !== "Interview"} /> }] : []),
    ...(/^(applied|interview)$/.test(stage) ? [{ id: "pay", name: "What pay to ask for", open: Boolean(talk.on) && /^(Responded|Interview)$/.test(status), body: <PayPart n={n} company={company} talk={talk} named={named} /> }] : []),
    ...(papers.length ? [{ id: "sent", name: /^(Evaluated|SKIP)$/.test(status) || application.unsent ? "What I wrote" : "What you sent", state: unanswered ? `${unanswered} left blank` : undefined, open: sent && unanswered > 0, body: <div className="space-y-10">{papers.map(({ id, name, body }) => <section key={id} id={id} aria-label={name} className="scroll-mt-24"><h3 className="mb-3 font-semibold">{name}</h3>{body}</section>)}</div> }] : []),
    job, ...thread(messages),
  ];
  // Once they wrote, nothing else calls.
  const panel = before && !reading && !theirs;
  // One answer of theirs can turn a job I would leave into one worth sending, so it comes before my advice to leave it.
  const questions = before && !application.scam && <Questions questions={ask ? [ask] : []} className="mb-10" />;
  const askFirst = application.doubt || (application.score !== null && application.score < WORTH_APPLYING);
  const away = [prepare, redoCv, redoLetter].find((item) => item?.status === "waiting");
  const failed = [untrue.length ? redoCv : prepare].find((item) => item?.status === "failed");

  const notes = (
    <div className="mb-6 space-y-4 empty:hidden">
      {problem && !panel && <div ref={intoView}><Note kind="problem" title={problem} /></div>}
      {!before && client && stage !== "closed" && <ClientNote client={client} />}
      {(moved === status || kept) && !sent && !unread && <Note kind="good" title={moved === status ? `Saved. This now says “${statusName(status, keeps)}”.` : "Saved."} action={<Button size="sm" variant="secondary" disabled={saving} onClick={undoStatus}>Undo</Button>} />}
      {moved === null && status === "Rejected" && newest?.by_itself && !kit?.outcome && <Done title={`Saved. This now says “${statusName(status)}”.`} path={`/api/applications/${n}/reply`} method="POST" body={{ at: newest.at, undo: true }}>If I read it wrong, undo it and tell me.</Done>}
      {before && jobId && kit?.cv && <NotOnPage told={kit.cv.told} letter={Boolean(kit.letter)} jobId={jobId} company={company} />}
      {stopped && !(panel && away) && !(stage === "offer" && stopped.kind === "offer" && !kit?.offer) && <Note title={stopped.error ?? "Your Claude account is used up."} action={<SwitchAccount />}>{before && ready ? `I go on with it ${whenBack(stopped.error)}. You can wait, or send this one now.` : `I will continue with this ${whenBack(stopped.error)}.`}</Note>}
    </div>
  );

  const wrong = right ? <div className="mt-10"><PutRight key={right.id} about={{ job: jobId! }} kind={right.kind as Wrong} entry={right} title={before && kit?.evaluation ? "Saved. I wrote what is below before you told me." : "Saved."} onLine={(entry) => { setRight(entry); router.refresh(); }} onUndo={unsay} /></div>
    : jobId && stage !== "offer" && !unread ? <div className="-ml-4 mt-6"><SomethingWrong onSay={say} /></div> : null;

  if (signed) {
    return (
      <article className="page-edge page-top pb-24"><div className="max-w-page space-y-4">
        <Signed company={company} took={took} rests={rests} saving={saving} onUndo={undoStatus} onNext={goOn} />
        {problem && <Note kind="problem" title={problem} />}
      </div></article>
    );
  }

  return (
    <article>
      <ToPart />
      <Head back={{ href: "/applications", label: "Applications" }} tile={company} title={title} titleRef={top} under={unnamed(company)} {...(before && !ready ? { score: application.score, words: application.words } : {})} facts={<>
        <label className={before || stage === "closed" ? "-ml-3 min-w-0" : "min-w-0"}>
          <span className="sr-only">Where this stands</span>
          <Filter on={!before && stage !== "closed"} value={status} disabled={saving} onKeyDown={noLetters} onChange={(e) => setStatus(e.target.value)}>
            {!STATUSES.some(([id]) => id === status) && <option value={status}>{status}</option>}
            {STATUSES.map(([id]) => <option key={id} value={id}>{id === status && application.no_answer ? "No answer" : statusName(id, keeps)}</option>)}
          </Filter>
        </label>
        {url && <a href={url} target="_blank" rel="noreferrer" className="press inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink finger:min-h-11">See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
        {application.waits?.on && !sent && stage !== "offer" && <span>{application.waits.since}</span>}
        {application.closing && <span className="font-medium text-careful">{application.closing}</span>}
      </>} />
      <div className="page-edge pb-24 pt-6"><div className="max-w-page">
        {notes}
        {askFirst && questions}
        <section id="next" aria-label="What comes next">
          {reading && <Busy title={reply!.input?.call ? "I am reading your notes." : "I am reading what they wrote."} seconds={15} />}
          {/* What they typed there stays, in case I cannot read it. */}
          <div hidden={reading}>{theirs ? theirs
            : before ? <BeforePart application={application} kit={kit} ready={ready} known={known.some(({ draft }) => draft?.sent || draft?.last) ? [] : known.map(({ name }) => name)} client={client} step={busy ? busy.step ?? "" : null} weighing={weighing} asks={askFirst && Boolean(ask)} away={away ? away.error ?? "Your Claude account is used up." : null} failed={failed ? failed.error ?? "Something went wrong." : null} final={Boolean(failed?.final)} problem={problem} saving={saving} onPrepare={getReady} onSkip={() => setStatus("SKIP")} />
            : sent ? <SentPart company={company} seen={justApplied === "seen"} person={application.person} until={application.message && "on" in application.message ? application.message.on : null} blank={unanswered} next={upNext} saving={saving} onUndo={undoStatus} />
            : stage === "offer" && !out && application.signed_with && keeps ? <Band title={`You are leaving ${company}, so its offer can rest.`} why={unnamed(`You signed with ${application.signed_with}. ${company} hears that with your resignation, and this offer needs no other answer.`)} />
            : stage === "offer" && !out ? settling ? <Settle n={n} settling={settling} dates={dates !== null} /> : (
              <div className="space-y-10">
                {kit?.test?.sent === today() && <Done title="You sent the test in." path={`/api/applications/${n}/test`} />}
                {kit?.no_test === today() && <Done title="You said no to the test." path={`/api/applications/${n}/test`} method="PATCH" body={{ declined: false }} />}
                {test && <p className="mb-4 text-sm"><a href={testFirst ? "#offer" : "#test"} className="link">{testFirst ? "Their offer" : "The test they sent"}</a> is further down.</p>}
                {testFirst ? offers.toReversed() : offers}
              </div>
            )
            : stage === "closed" ? <Closed application={application} kit={kit} people={people} ending={ending} />
            : <NextPart application={application} kit={kit} people={people} practice={practice} planned={planned} saving={saving} onClose={() => setStatus("Discarded")} />}
            {out && !theirs && stage === "offer" && <p className="mt-3 text-sm"><Press type="button" className="link min-h-11" disabled={saving} onClick={() => setStatus("Discarded")}>I have told them already</Press></p>}</div>
        </section>
        {before && !askFirst && questions && <div className="mt-10 empty:hidden">{questions}</div>}
        {before && !ready && <section id="job" aria-labelledby="the-job" className="mt-10"><h2 id="the-job" className="mb-3 text-lg font-semibold">{job.name}</h2>{job.body}</section>}
        <div className="mt-10">{lookUp.map((part) => <LookUp key={part.id} part={part} />)}</div>
        {wrong}
      </div></div>
    </article>
  );
}
