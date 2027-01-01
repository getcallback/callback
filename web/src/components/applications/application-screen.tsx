"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { landed, useRouter } from "@/lib/use-router";
import { ArrowUpRight } from "lucide-react";
import { askAgent, refresh } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Verdict } from "@/components/ui/facts";
import { Filter, noLetters } from "@/components/ui/field";
import { Head } from "@/components/ui/head";
import { ClientNote, Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { ToPart } from "@/components/ui/to-part";
import type { Application, Correction, Fact, Kit, MoreTime, PayTalk, Person, Question, JobDates, Settling, Reason } from "@/lib/agent/types";
import type { Known } from "@/lib/you/types";
import { whereToWrite } from "@/lib/apply/where-to-write.mjs";
import { doubtsOnce, namesOf, pasteAt, pasteName, postNews, stillNew, unnamed, unsaved, WORTH_APPLYING } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { longDay } from "@/lib/interviews/words.mjs";
import { STATUSES, statusName } from "@/lib/statuses.mjs";
import { whyNotSaved } from "@/lib/stopped";
import { useCommand } from "@/lib/use-command";
import { whenBack } from "@/lib/when-back.mjs";
import { Band, Busy, today } from "./band";
import { BeforePart } from "./before-part";
import { AnswersPart, Copy, LetterPart } from "./words";
import { CvPart, EditsLeft } from "./cv-part";
import { Done } from "./done";
import { JobPart } from "./job-part";
import { LookUp, type Part } from "./look-up";
import { Sheets, type Sheet } from "./sheets";
import { PayPart } from "./pay-talk";
import { Settle } from "./settle";
import { PutRight, reasonNow, SomethingWrong, takeBack, tell, WhyNot, type Wrong } from "@/components/corrections/wrong";
import { SwitchAccount } from "@/components/settings/claude";
import { Fold } from "@/components/ui/fold";
import { OfferPart } from "./offer-part";
import { InterviewPart } from "./interview-part";
import { DatesPart } from "./job-dates";
import { Signed } from "./moment";
import { Questions } from "@/components/today/questions";
import { KnownPeople } from "@/components/you/known-people";
import { unsent, Written } from "./message";
import { PANE } from "./pane-shape";
import { PeoplePart } from "./people-part";
import { Closed, type Ending } from "./closed";
import { NextPart } from "./next-part";
import { PasteReply } from "./paste-reply";
import { OnHold, ReplyCard } from "./reply-card";
import { SentPart } from "./sent-part";
import { NotOnPage } from "./tell-me";
import { TestPart, TestReply } from "./their-test";
import { isRunning, usePageWork } from "./use-page-work";

const toCheck = (list: unknown[]) => (list.length ? `${list.length} to check` : undefined);

/** What the user asks for, takes and refuses, for the offer. Only this page shows it. */
export type PayNotes = { goal: string; happy: string; floor: string; /** What they earn now, or earned in the job they have left. */ now?: string; left?: boolean };

/** What they pressed can be far below this note, and then nothing would seem to happen. */
const intoView = (note: HTMLElement | null) => note?.scrollIntoView({ block: "center" });

/** How much they have done here: messages that went out, promises they kept, and the test. */
const doneHere = ({ sent }: Application, kit: Kit | null) => sent.length + (kit?.promised ?? []).filter(({ done }) => done).length + Number(Boolean(kit?.test?.sent)) + Number(Boolean(kit?.no_test));

/** One place it can go to, for "Change Stage" in the menu bar of the Mac window. */
function Stage({ id, name, onPick }: { id: string; name: string; onPick: (id: string) => unknown }) {
  useCommand({ id: `stage:${id}`, title: name, run: () => onPick(id) });
  return null;
}

/** `client`: a client of the user's employer, where I never suggest writing to anyone before they apply. */
export function ApplicationScreen({ application, kit, past, connected, people, small, client, pay, ask, post, sources, study, known, upNext, ending, named, backing, short, standing, time, reason, beside, talk, settling, dates, took, practice, references, me, planned, justApplied, mine, fits, whyNot }: { application: Application; kit: Kit | null; /** Their schools and past employers. */ past: string[]; /** They gave me their LinkedIn connections. */ connected: boolean; people: Person[]; /** Few people work there. */ small: boolean; client: boolean | "maybe"; pay: PayNotes | null; ask: Question | null; post: string | null; sources: Fact[]; /** What I wrote about the job before studies had parts. */ study: string | null; known: Known[]; /** The application to go on with, once this one is sent. */ upNext: { n: string; company: string; title: string } | null; ending: Ending | null; named: string | null; backing: string[]; short: string | null; standing: string | null; time: MoreTime | null; reason: Reason | null; beside: boolean; /** A practice for this job they stopped partway. */ practice: string | null; /** There is something to read right before their interview. */ planned: boolean; talk: PayTalk; settling: Settling | null; dates: JobDates | null; /** What the search took, once they have signed. */ took: { applications: number; conversations: number } | null; /** What to send each person they name, once the company asked for some. */ references: string | null; /** Their own name. */ me?: string; justApplied: boolean | "seen"; /** I got this ready without being asked. */ mine: boolean; /** Why this job, and why perhaps not. */ fits: { good: string; worry: string } | null; /** Why they may not want it, as they would say it. */ whyNot: string[] }) {
  const { n, company, stage, status, job_id: jobId, keeps } = application;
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
  // The bar with Undo is about the last thing they did, so an older one goes once they did more.
  const did = doneHere(application, kit);
  const [doneThen, setDoneThen] = useState(did);
  if (doneThen !== did) {
    setDoneThen(did);
    if (did > doneThen) [setMoved, setKept].forEach((set) => set(null));
  }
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
    void landed().then(() => { setSaving(false); setPicked(null); }); // what they pressed looks pressed until the page shows what came of it
    return res?.ok ? ((await res.json().catch(() => ({}))) as { rests?: boolean | null }) : null;
  };
  const row = { n: application.row, expectStatus: status, expectReport: application.report_link };
  /** Whether my search rests, as the answer to signing said. */
  const [rests, setRests] = useState(false);
  /** The stage they picked, while it saves. */
  const [picked, setPicked] = useState<string | null>(null);
  const setStatus = async (next: string) => {
    setPicked(next);
    const saved = await save("/api/status", "POST", { ...row, status: next });
    if (!saved) return false;
    if (next === "Hired") {
      setRests(saved.rests === true);
      if (!saved.rests) setProblem("I could not stop what I am doing. To stop it, press the line about it in the menu.");
    }
    setMoved(next);
    setKept(null);
    return true;
  };
  /** Why it is not for them, when they said. */
  const [because, setBecause] = useState<Correction | null>(null);
  const undoStatus = async () => {
    const reason = await reasonNow(jobId ?? "", because);
    const wrong = reason && (await takeBack(reason.id));
    if (wrong) return setProblem(wrong);
    setBecause(null);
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
  const seePost = useCommand(url && { id: "post", title: "See the post", key: "mod+o", run: () => window.open(url, "_blank", "noreferrer") });
  const ready = Boolean(kit?.cv && kit.letter != null && !untrue.length);
  // Every part is one line under what comes next, with what is left for them in it at the far end.
  const before = stage === "ready" || stage === "looked";
  // The best moment there is stands alone. What is still to settle comes when they ask for it, or the next time they are here. To stay is a quieter one.
  const signed = moved === "Hired" && status === "Hired" && !keeps;
  /** They sent it a moment ago. */
  const sent = moved === "Applied" && status === "Applied";
  // What pay to ask for belongs to the talks. Until there are any, it stands with the job.
  const talks = /^interview$/.test(stage) || status === "Responded";
  const payPart = <PayPart n={n} company={company} talk={talk} named={before ? null : named} />;
  const job = <JobPart application={application} kit={kit} people={people} post={post} study={study} pay={before || status === "Applied" ? payPart : null} />;
  const sheets: Sheet[] = [
    ...(kit?.cv ? [{ id: "cv", name: "CV", state: before ? toCheck(doubtsOnce(kit.cv.new_wording ?? [])) : undefined, body: <CvPart n={n} kit={kit} cv={kit.cv} jobId={jobId} company={company} open={before} /> }] : []),
    ...(kit?.letter || (before && kit?.letter === "") ? [{ id: "letter", name: "Letter", state: kit.letter ? (kit.letter_unasked ? (before ? "not on their form" : "not sent") : toCheck(doubtsOnce(kit.letter_doubts ?? []))) : kit.letter_unasked ? "not asked for" : "empty", body: <LetterPart n={n} kit={kit} letter={kit.letter} jobId={before ? jobId : null} company={company} locked={rewriting} sent={!before} sources={before ? sources : []} /> }] : []),
    ...(kit?.answers?.length ? [{ id: "answers", name: "Answers", state: [unanswered && (before ? `${unanswered} for you` : `${unanswered} left blank`), toCheck(kit.answers.flatMap((answer) => doubtsOnce(answer.doubts ?? [])))].filter(Boolean).join(", ") || undefined, body: <AnswersPart n={n} answers={kit.answers} intro={!before ? null : kit.real_questions ? "These are the questions on their form." : kit.form_read ? "This is what their form asks, with what I had written before." : `Their form is not public, so these are the ones ${kit.evaluation?.to_answer?.length ? "in the post, and the ones " : ""}most companies ask. I will read the real ones when we fill it in.`} locked={rewriting} sent={!before} /> }] : []),
  ];
  const papers = <Sheets sheets={sheets} />;
  const plan = kit?.evaluation?.interview;
  const messages = before ? kit?.messages ?? [] : (kit?.messages ?? []).filter((message) => message !== unsent(kit, application) && message.at !== application.test_reply);
  const received = kit?.replies?.filter((reply) => reply.kept) ?? [];
  // What they wrote comes before anything else on the page, wherever the application stands.
  const newest = kit?.replies?.[0];
  const reply = find("reply");
  // It lasts until their message is on the page, or the page would say for a moment that nobody wrote.
  const reading = isRunning(reply) && (reply!.step !== "Writing your reply" || newest?.text !== String(reply!.input?.text ?? "").trim());
  const asks = unsaved(kit?.replies);
  const unread = asks ? <ReplyCard key={asks.at} n={n} company={company} keeps={keeps} reply={asks} passed={application.passed} clash={application.clash} times={application.times} status={status} first={settling?.start_on ?? null} letterDay={kit?.offer?.package?.answer_by} onStatus={setStatus} onKept={(changed) => { setKept(asks.at); if (!changed) setMoved(null); }} onDone={() => router.refresh()} /> : null;
  const suspect = application.scam && !unread ? received.find((entry) => entry.scam && !entry.posed) : null;
  // They signed somewhere else, so the goodbye goes first, and what this company wrote is there to look up.
  const theirs = (application.aside ? null : unread) ?? (suspect ? <OnHold n={n} company={company} reply={suspect} why={application.scam!} saving={saving} sent={!before} onLetGo={() => setStatus(before ? "SKIP" : "Discarded")} onDone={() => router.refresh()} /> : null);
  /** They said no a moment ago, so what comes next is their reason. */
  const passed = moved === "SKIP" && status === "SKIP" && !theirs && !reading;
  const purpose = application.message && "purpose" in application.message ? application.message.purpose : null;
  /** They took another job, or stay in theirs, so an offer here gets a polite no. */
  const out = purpose === "withdraw";
  const deciding = stage === "offer" && !out;
  // A test that came after the offer stands beside it, what is due first comes first.
  const test = application.test && kit?.test ? kit.test : null;
  const testFirst = Boolean(test) && !application.test!.later;
  const offer = <OfferPart application={application} kit={kit} work={find("offer")} pay={pay} named={named} backing={backing} short={short} standing={standing} time={time} reason={reason} reasoning={find("reason")} beside={beside} people={people} me={me} saving={saving} onStatus={setStatus} main={deciding && !testFirst && !application.spoken} />;
  const offers = [
    <section key="offer" id={test ? "offer" : undefined} className="scroll-mt-6">{offer}</section>,
    test && <section key="test" id="test" className="scroll-mt-6"><TestPart application={application} kit={kit!} test={test} main={testFirst} beside={<TestReply application={application} kit={kit!} people={people} writing={isRunning(reply) && Boolean(newest?.test)} />} /></section>,
  ];
  // In their own order it never moves: the first line once it is sent, and the last one before.
  const folded = theirs || sent || before || stage === "closed" || deciding;
  const paste = folded ? "folded" : pasteAt(application, kit, today());
  const notRead = reply?.status === "failed" && !theirs;
  const count = messages.length + received.length;
  const wrote: Part = { id: "messages", name: "Messages", about: pasteName(company), open: notRead, body: (
    <div className="max-w-reading space-y-6">
      {paste !== "top" && <div id="wrote" role="group" aria-label={pasteName(company)} className="scroll-mt-6 space-y-4"><PasteReply n={n} company={company} asked /><p className="text-sm"><Link href={`/applications/call?n=${n}`} className="link-alone">They called me</Link></p></div>}
      {count > 0 && <ul role="list" className="divide-y divide-line">
        {[...messages.map((message) => ({ at: message.at, body: <><Written message={message} /><Copy text={message.body} what="what you wrote" /></> })), ...received.map((entry) => ({ at: entry.at, body: <><p className="text-sm text-quiet">{entry.posed ? unnamed(`Somebody else ${entry.call ? "called" : "wrote this"} in the name of ${company}`) : entry.call ? "Your notes of the call" : "They wrote"}</p><p className="mt-2 whitespace-pre-line break-words">{entry.text}</p></> }))].sort((a, b) => b.at.localeCompare(a.at)).map(({ at, body }) => <li key={at} className="py-6">{body}</li>)}
      </ul>}
    </div>
  ) };
  const toWrite = kit?.people?.found.find((person) => person.message && !person.message.sent);
  // After they applied it opens for as long as I speak of a note, and for the day they sent one. Then it is theirs to open.
  const writing = Boolean(application.person) || (known.length > 0 && stillNew(application.applied, since)) || kit?.people?.found.some(({ message }) => message?.sent === today());
  const someone: Part = { id: "follow-up", name: "People", about: toWrite && (before || application.person) ? `The message to ${toWrite.name} is ready` : "Who to write to", open: !before && writing, body: <div className="max-w-reading"><KnownPeople company={company} n={n} known={known} open={Boolean(kit?.people?.found.length)}><PeoplePart application={application} kit={kit} people={people} past={past} connected={connected} known={known} says={whereToWrite(post)} small={small} /></KnownPeople></div> };
  const naming = references && !out ? <div id="references" className="max-w-reading scroll-mt-6"><p className="text-quiet">{unnamed(`Send this to each of them before you give ${company} their names.`)} Put their own name where the brackets are.</p><p className="my-4 whitespace-pre-line break-words">{references}</p><Copy text={references} what="the note to the people you name" /></div> : null;
  const paperLine: Part = { id: "sent", name: "Papers", about: sheets.map(({ name }, i) => (i ? name.toLowerCase() : name)).join(", "), state: unanswered && status === "Applied" ? `${unanswered} left blank` : undefined, open: sent && unanswered > 0, body: papers };
  const jobLine: Part = { id: "job", name: "The job", about: before && application.score !== null ? `${application.score.toFixed(1)}, ${application.words?.toLowerCase()}` : null, body: job };
  /** What nobody needs any more, or not on the day they decide. */
  const all: Part = { id: "all", name: "Everything about this application", about: [sheets.length && "Papers", dates && !out && "your dates", "the job"].filter(Boolean).join(", ").replace(/^./, (first) => first.toUpperCase()), body: (
    <div className="space-y-10">
      {sheets.length > 0 && <section id="sent" className="scroll-mt-6"><h3 className="mb-3 text-lg font-semibold">{/^(Evaluated|SKIP)$/.test(status) || application.unsent ? "What I wrote" : "What you sent"}</h3>{papers}</section>}
      {dates && !out && <section id="dates" className="scroll-mt-6"><h3 className="mb-3 text-lg font-semibold">Your dates, before they check them</h3><DatesPart company={company} dates={dates} /></section>}
      <section id="job" className="scroll-mt-6"><h3 className="mb-3 text-lg font-semibold">The job</h3>{job}</section>
    </div>
  ) };
  /** They want to meet, so a first note to somebody else there would only cross their own. */
  const invited = Boolean(kit?.replies?.some(({ interview, scam, unsure }) => interview && !scam && !unsure));
  // Only what this stage needs, under the same few names wherever it stands.
  const lines: Part[] = before ? [...(client ? [] : [someone]), ...(count ? [wrote] : []), ...(ready ? [jobLine] : [])]
    : deciding || stage === "closed" ? [...(naming ? [{ id: "people", name: "People", about: unnamed(`${company} asked for references`), body: naming }] : []), wrote, all]
    : [
      ...(talks ? [{ id: "interview", name: "What they will ask", open: application.ahead || Boolean(talk.on && status === "Responded"), body: <div className="space-y-10">{plan && <InterviewPart n={n} kit={kit} practise={status !== "Interview"} />}<section id="pay" className="scroll-mt-6"><h3 className="mb-3 text-lg font-semibold">What pay to ask for</h3>{payPart}</section></div> }] : []),
      ...(naming ? [{ id: "people", name: "People", about: unnamed(`${company} asked for references`), body: naming }] : status === "Applied" && !out && !invited && (!client || known.length > 0) ? [someone] : []),
      // It can be the better one, so what it says stays here, and so does their yes.
      ...(status === "Offer" && !keeps ? [{ id: "offer", name: "Their offer", about: application.offer ? "What it pays, and what is in it" : null, body: offer }] : []),
      wrote,
      ...(sheets.length ? [paperLine] : []),
      jobLine,
    ];
  // Once they wrote, nothing else calls.
  const panel = before && !reading && !theirs;
  // One answer of theirs can turn a job I would leave into one worth sending, so it comes before my advice to leave it. So does a wrong date on the CV, before it goes out.
  const questions = before && !application.scam && <Questions questions={ask ? [ask] : []} className="mb-10" />;
  const [dated, setDated] = useState(false); // once answered it stays where it is, with its Undo
  if (ask?.kind === "left" && !dated) setDated(true);
  const askFirst = dated || application.doubt || (application.score !== null && application.score < WORTH_APPLYING);
  const away = [prepare, redoCv, redoLetter].find((item) => item?.status === "waiting");
  const failed = [untrue.length ? redoCv : prepare].find((item) => item?.status === "failed");

  const undoKeys = useCommand((moved === status || kept) && (sent || signed || kept || !unread) && !saving && { id: "undo", title: "Undo", key: "mod+z", run: undoStatus });
  const news = postNews(application.post_now);
  const notes = (
    <div className="mb-6 space-y-4 empty:hidden">
      {problem && !panel && <div ref={intoView}><Note kind="problem" title={problem} /></div>}
      {!before && client && stage !== "closed" && <ClientNote client={client} />}
      {news && <Note inText title={news.title}>{news.lines.map((line) => <p key={line}>{line}</p>)}<p>I looked on {longDay(application.post_now!.on)}.{post && " The post as I saved it is still here, under “The job”."}</p></Note>}
      {(moved === status || kept) && !sent && (kept || !unread) && !passed && <Note kind="good" title={moved === status ? `Saved. This now says “${statusName(status, keeps)}”.` : "Saved."} action={<Button size="sm" variant="secondary" disabled={saving} onClick={undoStatus}>Undo</Button>} />}
      {moved === null && status === "Rejected" && newest?.by_itself && !kit?.outcome && <Done title={`Saved. This now says “${statusName(status)}”.`} path={`/api/applications/${n}/reply`} method="POST" body={{ at: newest.at, undo: true }}>If I read it wrong, undo it and tell me.</Done>}
      {before && kit?.cv && <EditsLeft n={n} />}
      {before && jobId && kit?.cv && <NotOnPage told={kit.cv.told} letter={Boolean(kit.letter)} jobId={jobId} company={company} />}
      {stopped && !(panel && away) && !(stage === "offer" && stopped.kind === "offer" && !kit?.offer) && <Note title={stopped.error ?? "Your Claude plan is used up."} action={<SwitchAccount />}>{before && ready ? `I continue ${whenBack(stopped.error)}. You can wait, or send this one now.` : `I continue ${whenBack(stopped.error)}.`}</Note>}
    </div>
  );

  const wrong = right ? <div className="mt-10"><PutRight key={right.id} about={{ job: jobId! }} kind={right.kind as Wrong} entry={right} title={before && kit?.evaluation ? "Saved. I wrote what is below before you told me." : "Saved."} onLine={(entry) => { setRight(entry); router.refresh(); }} onUndo={unsay} /></div>
    : jobId && stage !== "offer" && !unread ? <div className="-ml-4 mt-6"><SomethingWrong onSay={say} /></div> : null;

  if (signed) {
    return (
      <article className={PANE}><div className="page-edge pt-6 @two/page:pt-10"><div className="max-w-reading space-y-4">
        <Signed company={company} took={took} rests={rests} saving={saving} onUndo={undoStatus} onNext={goOn} />
        {problem && <Note kind="problem" title={problem} />}
      </div></div></article>
    );
  }

  const [name, under] = namesOf(application);
  /** What they read beside what they do. An offer has the whole width for its three answers, and what is closed has nothing to read beside it. */
  const columns = ready && sheets.length > 0 && !/^(offer|closed)$/.test(stage);
  return (
    <article className={PANE}>
      <ToPart />
      {STATUSES.map(([id]) => id !== status && !saving && <Stage key={id} id={id} name={statusName(id, keeps)} onPick={setStatus} />)}
      <Head level="h2" tile={company} title={name} titleRef={top} under={under} {...(before && !ready ? { score: application.score, words: application.words } : {})} facts={<>
        <label className="-ml-3 min-w-0">
          <span className="sr-only">Where this stands</span>
          <Filter value={picked ?? status} disabled={saving} onKeyDown={noLetters} onChange={(e) => setStatus(e.target.value)}>
            {!STATUSES.some(([id]) => id === status) && <option value={status}>{status}</option>}
            {STATUSES.map(([id]) => <option key={id} value={id}>{id === status && application.no_answer ? "No answer" : statusName(id, keeps)}</option>)}
          </Filter>
        </label>
        {url && <a href={url} target="_blank" rel="noreferrer" aria-keyshortcuts={seePost} className="dims inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink finger:min-h-11">See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
        {application.waits?.on && !sent && stage !== "offer" && <span>{application.waits.since}</span>}
        {application.closing && <span className="font-medium text-careful">{application.closing}</span>}
      </>} />
      <div className="page-edge pt-6 @two/page:pb-24"><div className={columns ? "max-w-reading gap-x-14 @three/page:grid @three/page:max-w-none @three/page:grid-cols-2 @three/page:grid-rows-[auto_1fr]" : "max-w-reading"}>
        <div className="min-w-0">
          {notes}
          {askFirst && questions}
          <section id="next" aria-label="What comes next">
            {reading && <Busy title={reply!.input?.call ? "I am reading your notes." : "I am reading what they wrote."} seconds={15} />}
            {/* What they typed there stays, in case I cannot read it. */}
            <div hidden={reading}>{theirs ? theirs
              : before ? <BeforePart application={application} kit={kit} ready={ready} mine={mine} known={known.some(({ draft }) => draft?.sent || draft?.last) ? [] : known.map(({ name }) => name)} client={client} step={busy ? busy.step ?? "" : null} weighing={weighing} asks={ask?.kind === "study"} away={away ? away.error ?? "Your Claude plan is used up." : null} failed={failed ? failed.error ?? "I could not finish this." : null} final={Boolean(failed?.final)} problem={problem} saving={saving} onPrepare={getReady} onSkip={() => setStatus("SKIP")} />
              : sent ? <SentPart company={company} seen={justApplied === "seen"} person={application.person} until={application.message && "on" in application.message ? application.message.on : null} stop={application.message && "stop" in application.message ? application.message.stop : null} blank={unanswered} next={upNext} saving={saving} onUndo={undoStatus} />
              : stage === "offer" && !out && application.signed_with && keeps ? <Band title={`You are leaving ${company}, so its offer can rest.`} why={unnamed(`You signed with ${application.signed_with}. ${company} hears that with your resignation, and this offer needs no other answer.`)} />
              : deciding ? settling ? <Settle n={n} settling={settling} dates={dates !== null} /> : (
                <div className="space-y-10">
                  {kit?.test?.sent === today() && <Done title="You sent the test in." path={`/api/applications/${n}/test`} />}
                  {kit?.no_test === today() && <Done title="You said no to the test." path={`/api/applications/${n}/test`} method="PATCH" body={{ declined: false }} />}
                  {test && <p className="mb-4 text-sm"><a href={testFirst ? "#offer" : "#test"} className="link">{testFirst ? "Their offer" : "The test they sent"}</a> is further down.</p>}
                  {/* The test beside it has its own place below. */}
                  {application.spoken && <NextPart application={{ ...application, test: null }} kit={kit} people={people} practice={practice} planned={planned} saving={saving} onClose={() => setStatus("Discarded")} />}
                  {testFirst ? offers.toReversed() : offers}
                </div>
              )
              : passed ? (
                <Band title={`${company} is in Not for me.`}>
                  {jobId && <WhyNot job={jobId} reasons={whyNot} entry={because} onLine={setBecause} />}
                  <Button variant="secondary" disabled={saving} aria-keyshortcuts={undoKeys} onClick={undoStatus}>Undo</Button>
                </Band>
              )
              : stage === "closed" ? (
                <div className="space-y-10">
                  <Closed application={application} kit={kit} people={people} ending={ending} saving={saving} onBack={() => setStatus("Evaluated")} />
                  {settling && <Settle n={n} settling={settling} dates={false} />}
                </div>
              )
              : <NextPart application={application} kit={kit} people={people} practice={practice} planned={planned} saving={saving} onClose={() => setStatus("Discarded")} />}
              {application.aside && unread && <div className="mt-6"><Fold id="theirs" title={`What ${company} wrote`}>{unread}</Fold></div>}
              {out && !theirs && stage === "offer" && <p className="mt-3 text-sm"><Press type="button" className="link min-h-11" disabled={saving} onClick={() => setStatus("Discarded")}>I have told them already</Press></p>}</div>
          </section>
          {before && fits && sheets.length > 0 && <div className="mt-6"><Verdict level="h2" good={["Why it fits", fits.good]} catch={["Why it may not fit", fits.worry]} /></div>}
          {before && !askFirst && questions && <div className="mt-10 empty:hidden">{questions}</div>}
        </div>
        {before && sheets.length > 0 && <section aria-labelledby="papers" className="mt-10 min-w-0 @three/page:col-start-2 @three/page:row-span-2 @three/page:row-start-1 @three/page:mt-0"><h2 id="papers" className="mb-3 text-lg font-semibold">Papers</h2>{papers}</section>}
        <div className="min-w-0">
          {before && !ready && <section id="job" aria-labelledby="the-job" className="mt-10 scroll-mt-6"><h2 id="the-job" className="mb-3 text-lg font-semibold">The job</h2>{job}</section>}
          <div className={cn("mt-10", columns && !before && "@three/page:mt-0")}>{lines.map((part) => <LookUp key={part.id} part={part} />)}</div>
          {wrong}
        </div>
      </div></div>
    </article>
  );
}
