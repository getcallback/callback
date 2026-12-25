"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { ArrowUpRight } from "lucide-react";
import { askAgent, refresh } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Head } from "@/components/ui/head";
import { ClientNote, Note } from "@/components/ui/note";
import { ToPart } from "@/components/ui/to-part";
import type { Application, Correction, Fact, Kit, Message, MoreTime, PayTalk, Person, Question, Settling, Reason } from "@/lib/agent/types";
import { WORTH_APPLYING } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { STATUSES, statusName } from "@/lib/statuses.mjs";
import { whyNotSaved } from "@/lib/stopped";
import { Busy } from "./band";
import { BeforePart } from "./before-part";
import { AnswersPart, Copy, LetterPart } from "./words";
import { CvPart } from "./cv-part";
import { JobPart } from "./job-part";
import { LookUp, Named, type Part } from "./look-up";
import { PayPart } from "./pay-talk";
import { Settle } from "./settle";
import { PutRight, SomethingWrong, takeBack, tell, type Wrong } from "@/components/corrections/wrong";
import { SwitchAccount } from "@/components/settings/claude";
import { OfferPart } from "./offer-part";
import { InterviewPart } from "./interview-part";
import { Signed } from "./moment";
import { Questions } from "@/components/today/questions";
import { KnownPeople } from "@/components/you/known-people";
import { unsent, Write, Written } from "./message";
import { Closed, type Ending } from "./closed";
import { NextPart } from "./next-part";
import { PasteReply } from "./paste-reply";
import { OnHold, ReplyCard } from "./reply-card";
import { SentPart } from "./sent-part";
import { isRunning, usePageWork } from "./use-page-work";

/** What the user asks for, takes and refuses, for the offer. Only this page shows it. */
export type PayNotes = { goal: string; happy: string; floor: string };

/** `client`: a client of the user's employer, where I never suggest writing to anyone before they apply. */
export function ApplicationScreen({ application, kit, people, client, pay, ask, post, sources, study, known, upNext, ending, named, backing, short, time, reason, beside, talk, settling, took, practice, justApplied }: { application: Application; kit: Kit | null; people: Person[]; client: boolean | "maybe"; pay: PayNotes | null; ask: Question | null; post: string | null; sources: Fact[]; /** What I wrote about the job before studies had parts. */ study: string | null; /** Who they know there and have not written to. */ known: string[]; /** The application to go on with, once this one is sent. */ upNext: { n: string; company: string } | null; ending: Ending | null; named: string | null; backing: string[]; short: string | null; time: MoreTime | null; reason: Reason | null; beside: boolean; /** A practice for this job they stopped partway. */ practice: string | null; talk: PayTalk; settling: Settling | null; /** What the search took, once they have signed. */ took: { applications: number; conversations: number } | null; justApplied: boolean }) {
  const { n, company, title, stage, status, job_id: jobId } = application;
  const url = /^https?:/.test(application.url) ? application.url : null; // a job they pasted has no page
  const router = useRouter();
  const { find, waiting: stopped } = usePageWork(jobId, n);
  const [prepare, redoCv, redoLetter] = [find("prepare"), find("cv"), find("letter")];
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The status just picked, for as long as it can be taken back. */
  const [moved, setMoved] = useState<string | null>(justApplied ? "Applied" : null);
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
    setSaving(false);
    if (!res?.ok) setProblem(await whyNotSaved(res));
    if (res?.ok || res?.status === 409) router.refresh(); // 409: it moved in another tab, so show where it stands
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
      if (!saved.rests) setProblem("I could not stop what I am doing. You can stop it under Activity.");
      void askAgent("outcome", n, `${company}: save how it ended`);
    }
    // They may ask what you want to earn on the first call, so the figure is there before it.
    if (/^(Responded|Interview)$/.test(next) && !talk.on) void askAgent("pay", n, `${company}: what the job pays`);
    setMoved(next);
    return true;
  };
  const undoStatus = async () => {
    if (!(await save("/api/status", "POST", { ...row, undo: true }))) return;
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
    if (!wrong) setRight(null);
    router.refresh();
  };

  const { unanswered } = application;
  const ready = Boolean(kit?.cv && kit?.letter && !untrue.length);
  // Before applying, this page is read through. After, it is for what comes next, and the rest is there to look up.
  const before = stage === "ready" || stage === "looked";
  // The best moment there is stands alone. What is still to settle comes when they ask for it, or the next time they are here.
  const signed = moved === "Hired" && status === "Hired";
  /** They sent it a moment ago. */
  const sent = moved === "Applied" && status === "Applied";
  const job: Part = { id: "job", name: "The job", about: before && ready && application.score !== null ? `${application.score.toFixed(1)}, ${application.words?.toLowerCase()}` : null, body: <JobPart application={application} kit={kit} people={people} post={post} study={study} pay={before ? <PayPart n={n} company={company} talk={talk} named={null} /> : null} /> };
  const papers: Part[] = [
    ...(kit?.cv ? [{ id: "cv", name: "Your CV", body: <CvPart n={n} kit={kit} cv={kit.cv} jobId={jobId} company={company} open={before} /> }] : []),
    ...(kit?.letter ? [{ id: "letter", name: "Letter", body: <LetterPart n={n} kit={kit} letter={kit.letter} jobId={jobId} company={company} locked={rewriting} sources={before ? sources : []} /> }] : []),
    ...(kit?.answers?.length ? [{ id: "answers", name: "Answers", state: unanswered ? `${unanswered} for you` : undefined, open: sent && unanswered > 0, body: <AnswersPart n={n} answers={kit.answers} real={Boolean(kit.real_questions)} inPost={Boolean(kit.evaluation?.to_answer?.length)} read={Boolean(kit.form_read)} locked={rewriting} /> }] : []),
  ];
  const plan = kit?.evaluation?.interview;
  const messages = (kit?.messages ?? []).filter((message) => message !== unsent(kit, application));
  const received = kit?.replies?.filter((reply) => reply.kept) ?? [];
  // What they wrote comes before anything else on the page, wherever the application stands.
  const newest = kit?.replies?.[0];
  const reply = find("reply");
  const reading = isRunning(reply) && reply!.step !== "Writing your answer";
  const unread = newest && !newest.kept ? <ReplyCard key={newest.at} n={n} company={company} reply={newest} clash={application.clash} status={status} onStatus={setStatus} onDone={() => router.refresh()} /> : null;
  const suspect = application.scam && !unread ? received.find((entry) => entry.scam && !entry.posed) : null;
  const theirs = unread ?? (suspect ? <OnHold n={n} company={company} reply={suspect} why={application.scam!} saving={saving} onLetGo={() => setStatus(before ? "SKIP" : "Discarded")} onDone={() => router.refresh()} /> : null);
  const wrote = <LookUp part={{ id: "wrote", name: `${company} wrote to me`, open: reply?.status === "failed" && !theirs, body: <div className="max-w-reading"><PasteReply n={n} company={company} asked /></div> }} />;
  const purpose = application.message && "purpose" in application.message ? application.message.purpose : null;
  /** They took another job, so an offer here gets a polite no. */
  const out = purpose === "withdraw";
  const thread = (mine: Message[]): Part[] => (mine.length + received.length ? [{ id: "messages", name: "Messages", body: (
    <ul className="max-w-reading divide-y divide-line">
      {[...mine.map((message) => ({ at: message.at, body: <><Written message={message} /><Copy text={message.body} what="what you wrote" /></> })), ...received.map((entry) => ({ at: entry.at, body: <><p className="text-sm text-quiet">{entry.posed ? `Somebody else wrote this in the name of ${company}` : "They wrote"}</p><p className="mt-2 whitespace-pre-line break-words">{entry.text}</p></> }))].sort((a, b) => b.at.localeCompare(a.at)).map(({ at, body }) => <li key={at} className="py-6 first:pt-0">{body}</li>)}
    </ul>
  ) }] : []);
  const lookUp: Part[] = before ? thread([]) : [
    ...(plan && /^(applied|interview)$/.test(stage) ? [{ id: "interview", name: "What they will ask", open: status === "Interview" && (!application.message || purpose === "sooner"), body: <InterviewPart n={n} kit={kit} practise={status !== "Interview"} /> }] : []),
    ...(/^(applied|interview)$/.test(stage) ? [{ id: "pay", name: "What to ask for", open: Boolean(talk.on) && /^(Responded|Interview)$/.test(status), body: <PayPart n={n} company={company} talk={talk} named={named} /> }] : []),
    job, ...(sent ? [] : papers), ...thread(messages),
  ];
  // What they wrote comes first, and then nothing else calls.
  const panel = before && !reading && !theirs;
  // One answer of theirs can turn a job I would leave into one worth sending, so it comes before my advice to leave it.
  const questions = before && !application.scam && <Questions questions={ask ? [ask] : []} className="mb-10" />;
  const askFirst = application.doubt || (application.score !== null && application.score < WORTH_APPLYING);
  const away = [prepare, redoCv, redoLetter].find((item) => item?.status === "waiting");
  const failed = [untrue.length ? redoCv : prepare].find((item) => item?.status === "failed");

  const notes = (
    <div className="mb-6 space-y-4 empty:hidden">
      {problem && !panel && <Note kind="problem" title={problem} />}
      {!before && client && stage !== "closed" && <ClientNote client={client} />}
      {moved === status && !sent && <Note kind="good" title={`Saved. This now says “${statusName(status)}”.`} action={<Button size="sm" variant="secondary" disabled={saving} onClick={undoStatus}>Undo</Button>} />}
      {stopped && !(panel && away) && !(stage === "offer" && stopped.kind === "offer" && !kit?.offer) && <Note title={stopped.error ?? "Your Claude account is used up."} action={<SwitchAccount />}>I will continue with this when it is back.</Note>}
    </div>
  );

  const wrong = right ? <div className="mt-10"><PutRight key={right.id} about={{ job: jobId! }} kind={right.kind as Wrong} entry={right} title={before && kit?.evaluation ? "Saved. I wrote the study below before you told me." : "Saved."} onLine={(entry) => { setRight(entry); router.refresh(); }} onUndo={unsay} /></div>
    : jobId && stage !== "offer" ? <div className="-ml-4 mt-6"><SomethingWrong onSay={say} /></div> : null;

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
      <Head back={{ href: "/applications", label: "Applications" }} tile={company} title={title} titleRef={top} under={company} {...(before && !ready ? { score: application.score, words: application.words } : {})} facts={<>
        <label className={before || stage === "closed" ? "-ml-3" : undefined}>
          <span className="sr-only">Where this stands</span>
          <Filter on={!before && stage !== "closed"} value={status} disabled={saving} onChange={(e) => setStatus(e.target.value)}>
            {!STATUSES.some(([id]) => id === status) && <option value={status}>{status}</option>}
            {STATUSES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Filter>
        </label>
        {url && <a href={url} target="_blank" rel="noreferrer" className="press inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink max-md:min-h-11">See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
        {application.waits && <span>{application.waits.line}</span>}
        {application.closing && <span className="font-medium text-careful">{application.closing}</span>}
      </>} />
      <div className="page-edge pb-24 pt-6"><div className="max-w-page">
        {notes}
        {askFirst && questions}
        <section id="next" aria-label="What comes next">
          {reading && <Busy title="I am reading what they wrote." takes="about 15 seconds" />}
          {/* What they typed there stays, in case I cannot read it. */}
          <div hidden={reading}>{theirs ? theirs
            : before ? <BeforePart application={application} kit={kit} ready={ready} known={known} client={client} step={busy ? busy.step ?? "" : null} weighing={weighing} asks={askFirst && Boolean(ask)} away={away ? away.error ?? "Your Claude account is used up." : null} failed={failed ? failed.error ?? "Something went wrong." : null} problem={problem} saving={saving} onPrepare={getReady} onSkip={() => setStatus("SKIP")} />
            : sent ? <SentPart company={company} until={application.message && "on" in application.message ? application.message.on : null} blank={unanswered} next={upNext} saving={saving} onUndo={undoStatus} />
            : stage === "offer" && !out ? settling ? <Settle n={n} settling={settling} /> : <OfferPart application={application} kit={kit} work={find("offer")} pay={pay} named={named} backing={backing} short={short} time={time} reason={reason} reasoning={find("reason")} beside={beside} people={people} saving={saving} onStatus={setStatus} />
            : stage === "closed" ? <Closed application={application} kit={kit} ending={ending} />
            : <NextPart application={application} kit={kit} people={people} practice={practice} />}</div>
        </section>
        {before ? (
          <>
            {!askFirst && questions && <div className="mt-10 empty:hidden">{questions}</div>}
            {[...papers, ...(ready ? [] : [job])].map((part, at) => (
              <section key={part.id} id={part.id} aria-label={part.name} className={cn("mt-10", at > 0 && "border-t border-line pt-10")}>
                <h2 className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 text-lg font-semibold"><Named part={part} /></h2>
                {part.body}
              </section>
            ))}
          </>
        ) : sent && papers.length > 0 && (
          <section aria-labelledby="sent" className="mt-10">
            <h2 id="sent" className="mb-3 text-lg font-semibold">What you sent</h2>
            {papers.map((part) => <LookUp key={part.id} part={part} />)}
          </section>
        )}
        {sent && <div className="mt-10"><KnownPeople company={company} n={n} /></div>}
        <div className="mt-10">
          {before && ready && <LookUp part={job} />}
          {before && !client && <LookUp part={{ id: "follow-up", name: "Message someone there first", body: <div className="space-y-6"><KnownPeople company={company} n={n}><Write n={n} company={company} people={people} /></KnownPeople>{kit?.messages?.map((message) => <div key={message.at} className="max-w-reading border-t border-line pt-6"><Written message={message} /><Copy text={message.body} what="what you wrote" /></div>)}</div> }} />}
          {lookUp.map((part) => <LookUp key={part.id} part={part} />)}
          {(before || sent || theirs || stage === "closed" || (stage === "offer" && !out)) && wrote}
        </div>
        {wrong}
      </div></div>
    </article>
  );
}
