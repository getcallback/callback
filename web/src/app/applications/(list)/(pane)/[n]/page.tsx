import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApplicationScreen } from "@/components/applications/application-screen";
import { readEmployer } from "@/app/api/companies/load";
import { agent, kits, questions, readApplications, readJobs, theirFiles } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { referenceNote, unnamed } from "@/lib/applications.mjs";
import { forReading } from "@/lib/old-study.mjs";
import { typeset } from "@/lib/typeset.mjs";
import type { AgentJob, Application, Fact, Kit, MoreTime, OfferFigures, PayTalk, Reason, JobDates, Settling } from "@/lib/agent/types";
import { inRoot, readLocation, readOwn, readUser, sponsor } from "@/lib/you/server";

type OutcomeModule = { STAGES: string[]; reasonsFor(status: string, offered: boolean): string[]; whyEnded(kit: Kit | null, status: string): Kit["outcome"]; stageReached(kit: Kit | null, sessions: unknown[], before: string[]): string; statusesBefore(row: string, root: string): string[]; theirReason(kit: Kit | null): { reason: string } | null; afterNo(stage: string, applications: Application[]): string; leftToDo(before: string[]): string };
type Props = { params: Promise<{ n: string }>; searchParams: Promise<{ applied?: string }> };

const find = async (n: string) => (await readApplications()).find((entry) => entry.n === n) ?? null;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const application = await find((await params).n);
  return { title: application ? unnamed(`${application.company}, ${application.title}`) : "There is nothing here" };
}

export default async function ApplicationPage({ params, searchParams }: Props) {
  const { n } = await params;
  const application = await find(n);
  if (!application) notFound();
  const [{ loadKit }, { loadPost }, { client, people, known }, { applied }, { leansOn }, { STAGES, reasonsFor, whyEnded, stageReached, statusesBefore, theirReason, afterNo, leftToDo }, { listSessions, halfDone }, { namedPay, backing, howItStands, shortfall, moreTime, reasonToGive, hasHeard, withReason }, { payTalk, payAside }, { settling, leavesAnyway, itTook, datesToCheck }] = await Promise.all([kits(), agent<{ loadPost(id: string, root: string): string | null }>("job-reads"), readEmployer(application.company), searchParams, agent<{ leansOn(kit: Kit): Fact[] }>("letter"), agent<OutcomeModule>("outcome"), agent<{ listSessions(root: string): { kind: string; date?: string; plan?: unknown; job: { n: string | null } | null }[]; halfDone(sessions: unknown[], applications: Application[]): Map<string, string> }>("interview"), agent<{ namedPay(kit: Kit | null, row: string): string | null; backing(kit: Kit | null): string[]; shortfall(figures: OfferFigures, stated?: string | null): string | null; howItStands(figures: OfferFigures, against: { stated?: string | null; now?: string | null; left?: boolean }): string | null; moreTime(application: Application, applications: Application[]): MoreTime | null; reasonToGive(application: Application, applications: Application[]): Reason | null; hasHeard(offer: Kit["offer"], reason: Reason): boolean; withReason(offer: Kit["offer"], reason: Reason | null): (Reason & { reply: string }) | null }>("offer"), agent<{ payTalk(kit: Kit | null, root: string): PayTalk; payAside(kit: Kit | null, body: string, root: string): string | null }>("pay-range"), agent<{ settling(n: string, company: string, root: string): Settling; leavesAnyway(application: Application, root: string): Settling | null; datesToCheck(n: string, company: string, root: string): JobDates | null; itTook(applications: Application[], root: string): { applications: number; conversations: number } | null }>("settle")]);
  const { loadResearch, smallCompany } = await agent<{ loadResearch(company: string, root: string): object | null; smallCompany(research: object | null): boolean }>("research");
  const { approvedCv, earnsNow } = await agent<{ approvedCv(root: string): { candidate: { name?: string }; experience?: object[] } | null; earnsNow(root: string): string | null }>("person");
  const { pastPlaces, presentJobs, whereTheyKnowSomeone } = await agent<{ pastPlaces(root: string): string[]; presentJobs(root: string): object[]; whereTheyKnowSomeone(companies: unknown[], root: string): object | null }>("network");
  const cv = approvedCv(callbackRoot());
  const me = cv?.candidate.name;
  const applications = await readApplications();
  const offered = application.stage === "offer";
  // What they said on the phone counts from here on, and the letter follows.
  const figures = offered && application.offer ? (application.offer.phone ?? application.offer).figures : null;
  const notes = offered ? readUser() : null;
  const pay = notes && { ...notes, now: earnsNow(callbackRoot()) ?? undefined, left: Boolean(cv?.experience?.length) && !presentJobs(callbackRoot()).length };
  (await theirFiles()).followByHand(callbackRoot());
  const { withDrafts } = await agent<{ withDrafts(kit: Kit | null, root: string): Kit | null }>("gmail");
  const kit = withDrafts(loadKit(n, callbackRoot()), callbackRoot());
  // I choose jobs by myself too. One that they did not ask for is still a choice.
  const { askedFor } = await agent<{ askedFor(ids: string[], root: string): boolean }>("prepare-best");
  const { likelyReasons } = await agent<{ likelyReasons(job: AgentJob): string[] }>("habits");
  const job = (await readJobs()).find(({ ids }) => ids.includes(application.job_id ?? ""));
  const mine = /^(ready|looked)$/.test(application.stage) && Boolean(application.job_id) && !askedFor(job?.ids ?? [application.job_id!], callbackRoot());
  const reasons = reasonsFor(application.status, Boolean(kit?.offer));
  // A study from before a study had parts is one long text in a file.
  const report = !kit?.evaluation && !kit?.job_id && application.report_link.match(/\]\((?:\.\.\/)*(reports\/[A-Za-z0-9._-]+\.md)\)/)?.[1];
  const old = report ? forReading(readOwn(inRoot(report)) ?? "") : null;
  const sessions = listSessions(callbackRoot());
  const before = statusesBefore(application.row, callbackRoot());
  const stage = kit?.outcome?.stage ?? stageReached(kit, sessions, before);
  const upNext = applications.find((entry) => entry.n !== n && (entry.write_first ? entry.next === entry.write_first.say : entry.next === "Check it and apply")) ?? null;
  const other = offered && application.offer ? reasonToGive(application, applications) : null;
  const reason = other && !hasHeard(kit?.offer, other) ? other : null;
  // The letter, the answers and the messages are the user's to send, so they show exactly as saved.
  const ask = typeset((await questions()).applicationQuestion(application, callbackRoot()));
  const { permitWords, workAuth } = await sponsor();
  const permit = permitWords(kit?.evaluation?.where, readLocation());
  // By what they say about their permit now, not on the day of the study.
  const evaluation = kit?.evaluation && { ...typeset(kit.evaluation), work_auth: kit.evaluation.work_auth && workAuth(kit.evaluation.where, readLocation()) };
  // An offer is held against the post in its own place.
  const messages = kit?.messages?.map((message) => (message.at === application.draft && !offered ? { ...message, pay_aside: payAside(kit, message.body, callbackRoot()) } : message));
  const shown = kit && { ...kit, messages, outcome: whyEnded(kit, application.status), evaluation, cv: kit.cv && typeset({ ...kit.cv, permit_note: permit.note, permit_line: permit.line }), offer: kit.offer && { ...typeset(kit.offer), reply: kit.offer.reply, lever: withReason(kit.offer, reason) ?? undefined } };
  return <ApplicationScreen mine={mine} fits={mine && job?.read ? typeset({ good: job.read.top_reason, worry: job.read.top_worry }) : null} whyNot={job ? likelyReasons(job) : []} application={application} kit={shown} past={pastPlaces(callbackRoot())} connected={whereTheyKnowSomeone([], callbackRoot()) !== null} people={people} small={smallCompany(loadResearch(application.company, callbackRoot()))} client={client} ask={ask} post={kit?.job_id ? loadPost(kit.job_id, callbackRoot()) : old?.post ?? null} study={old?.study ?? null} known={known} upNext={upNext} pay={pay} named={namedPay(kit, application.row)} backing={offered ? backing(kit) : []} time={offered ? moreTime(application, applications) : null} reason={reason} beside={applications.some((entry) => entry.n !== n && entry.stage === "offer" && entry.offer)} practice={halfDone(sessions, applications).get(n) ?? null} planned={sessions.some((s) => s.kind === "plan" && s.job?.n === n && s.date === application.interview_on && Boolean(s.plan))} short={figures && shortfall(figures)} standing={figures && !application.keeps ? howItStands(figures, { stated: kit?.evaluation?.pay.stated, now: pay?.now, left: pay?.left }) : null} ending={reasons.length ? { reasons, stages: STAGES, stage, theirs: theirReason(kit)?.reason ?? null, after: afterNo(stage, applications), left: leftToDo(before) } : null} sources={kit ? leansOn(kit) : []} talk={payTalk(kit, callbackRoot())} settling={application.status === "Hired" && !application.signed_with ? settling(n, application.company, callbackRoot()) : leavesAnyway(application, callbackRoot())} dates={offered && !application.keeps ? datesToCheck(n, application.company, callbackRoot()) : null} took={application.status === "Hired" ? itTook(applications, callbackRoot()) : null} references={referenceNote(application, kit, me)} me={me} justApplied={applied === "seen" ? "seen" : applied === "1"} />;
}
