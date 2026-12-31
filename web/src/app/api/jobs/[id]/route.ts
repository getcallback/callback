import path from "node:path";
import { NextResponse } from "next/server";
import { findCompany, readDesk, readResearch } from "@/app/api/companies/load";
import { agent, kits, questions, readApplications, readJobs, readPost, type ReasonsModule, work } from "@/lib/agent/server";
import type { AgentJob, Missed, ScoreParts } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { setInboxSkip } from "@/lib/core/inbox-skip.mjs";
import { readJsonObject } from "@/lib/json-body";
import { newThere, sizeOf } from "@/lib/new-there.mjs";
import { typeset } from "@/lib/typeset.mjs";
import { grow, network } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The post of the copy on show, or else of any other copy of the same opening. */
async function readAnyPost(job: AgentJob) {
  for (const id of job.ids) {
    const post = await readPost(id);
    if (post) return post;
  }
  return null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = (await readJobs()).find((entry) => entry.ids.includes(id));
  if (!job) return NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
  const [post, company, { knownAt, othersAt }, application, { studyQuestion }, { scoreParts }, { yearsOfExperience }, { reasonsOf }, { beforeThere }, { likelyReasons }, { whyMissed }, research] = await Promise.all([readAnyPost(job), readDesk().then(({ companies }) => findCompany(companies, job.company)), network(), job.tracked?.report ? readApplications().then((all) => all.find((entry) => entry.n === job.tracked!.report)) : undefined, questions(), agent<{ scoreParts(job: AgentJob, about: { years: number | null; missing?: string[] }): ScoreParts | null }>("score"), agent<{ yearsOfExperience(root: string): number | null }>("person"), agent<ReasonsModule>("why-here"), agent<{ beforeThere(company: string, root: string, not: { n?: string; ids: string[] }): { n: string; says: string } | null }>("before"), agent<{ likelyReasons(job: AgentJob): string[] }>("habits"), agent<{ whyMissed(job: AgentJob, root: string): Promise<Missed | null> }>("missed"), readResearch(job.company)]);
  // They can have told me of a skill after I read the post.
  const { skillNamed, stillMissing, tooManyYears } = await grow();
  const beyond = tooManyYears(post ?? "", stillMissing(job.read?.missing ?? [], callbackRoot()), callbackRoot());
  const read = job.read && { ...job.read, missing: beyond.missing };
  const years = yearsOfExperience(callbackRoot());
  const lift = job.would_lift?.what;
  return NextResponse.json({ job: { ...job, read, new_there: newThere(research), size: sizeOf(research) ?? sizeOf({ stage: [{ fact: company.stage || "" }] }) }, post, says: job.read && reasonsOf(job), how: scoreParts(job, { years, missing: read?.missing }), lifted: lift !== undefined && !stillMissing([lift], callbackRoot()).length, ask: application ? typeset(studyQuestion(application, callbackRoot())) : null, client: company.client, known: knownAt(company, callbackRoot()), people: othersAt(company, callbackRoot()), before: typeset(beforeThere(job.company, callbackRoot(), { n: application?.n, ids: job.ids })), whyNot: likelyReasons(job), unnamed: [...(read?.missing ?? []), ...(lift ? [lift] : [])].filter((line) => !skillNamed(line)), missed: await whyMissed(job, callbackRoot()), tooMany: beyond.says, years });
}

/** Put a job the user applied to without the agent among the applications. Its status is set through /api/status, as everywhere. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = (await readJobs()).find((entry) => entry.ids.includes(id));
  if (!job) return NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
  const { recordJob } = await agent<{ recordJob(input: { job: AgentJob; post: string | null }, root: string): Promise<string> }>("evaluate");
  const post = await readAnyPost(job);
  let n = job.tracked?.report;
  try {
    n ??= String(Number(await recordJob({ job, post }, callbackRoot())));
  } catch (err) {
    return NextResponse.json({ error: (await work()).reasonFor(err) }, { status: 409 });
  }
  const application = (await readApplications()).find((entry) => entry.n === n);
  if (!application) return NextResponse.json({ error: "That did not save. Try again." }, { status: 500 });
  // They will be asked about it, so I study it now, and not when they press for it.
  if (post && !(await kits()).loadKit(n, callbackRoot())?.evaluation) {
    const { addWork, startWorker } = await work();
    addWork({ kind: "evaluate", subject: id, label: `${job.company}: study the job`, input: { auto: true, pressed: true } }, callbackRoot());
    startWorker(callbackRoot());
  }
  const { row, status, report_link } = application;
  return NextResponse.json({ n, row, status, report_link });
}

/** "Not for me" or "Keep for later", or back from there. A job I have studied has a status to say it with. Any other is ticked off the list of links. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const said = await readJsonObject<{ passed?: unknown; later?: unknown }>(req);
  const passed = said?.passed === true;
  const job = (await readJobs()).find((entry) => entry.ids.includes(id));
  if (!job) return NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
  const root = callbackRoot();
  if (typeof said?.later === "boolean") {
    (await agent<{ keepForLater(ids: string[], on: boolean, root: string): void }>("later")).keepForLater(job.ids, said.later, root);
    return NextResponse.json({ ok: true });
  }
  if (job.tracked?.report) {
    const { bringBack, setStatus } = await agent<{ bringBack(root: string, report: string): Promise<unknown>; setStatus(root: string, ...args: string[]): Promise<unknown> }>("status");
    await (passed ? setStatus(root, "--report", job.tracked.report, "SKIP") : bringBack(root, job.tracked.report));
    return NextResponse.json({ ok: true });
  }
  const { ok } = await setInboxSkip(path.join(root, "data", "pipeline.md"), job.listings, passed);
  return ok ? NextResponse.json({ ok }) : NextResponse.json({ error: "That did not save. Try again." }, { status: 409 });
}
