import { NextResponse } from "next/server";
import { agent, readApplications, readJobs } from "@/lib/agent/server";
import type { Correction } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { tooLong } from "@/lib/cv/upload.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Job = { ids: string[]; url: string; title: string; own: boolean };
type CorrectionsModule = {
  JOB_KINDS: string[]; COMPANY_KINDS: string[]; LINE: number;
  saveCorrection(said: { kind: string; line: string; company: string; job: Job | null }, root: string): Correction;
  removeCorrection(id: string, root: string): boolean;
};

/** The job as the list has it, or as the application kept it once it has left the list. */
async function jobBy(id: string): Promise<(Job & { company: string }) | null> {
  const listed = (await readJobs()).find((job) => job.ids.includes(id));
  if (listed) return listed;
  const sent = (await readApplications()).find((entry) => entry.job_id === id);
  return sent ? { ids: [id], url: sent.url, title: sent.title, own: false, company: sent.company } : null;
}

/** They say something is wrong with a job, or with a company. Saying it again with a line changes the line. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ kind?: unknown; line?: unknown; job?: unknown; company?: unknown }>(req);
  const { JOB_KINDS, COMPANY_KINDS, LINE, saveCorrection } = await agent<CorrectionsModule>("corrections");
  const kind = String(body?.kind ?? "");
  const line = typeof body?.line === "string" ? body.line : "";
  const long = tooLong(line, LINE);
  if (long) return NextResponse.json({ error: long }, { status: 400 });
  if (typeof body?.job === "string" && JOB_KINDS.includes(kind)) {
    const job = await jobBy(body.job);
    if (!job) return NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
    const { ids, url, title, own, company } = job;
    return NextResponse.json(saveCorrection({ kind, line, company, job: { ids, url, title, own } }, callbackRoot()));
  }
  if (typeof body?.company === "string" && body.company.trim() && COMPANY_KINDS.includes(kind)) return NextResponse.json(saveCorrection({ kind, line, company: body.company.trim().slice(0, 200), job: null }, callbackRoot()));
  return NextResponse.json({ error: "Say what is wrong, and with which job or company." }, { status: 400 });
}

export async function DELETE(req: Request) {
  const body = await readJsonObject<{ id?: unknown }>(req);
  const removed = (await agent<CorrectionsModule>("corrections")).removeCorrection(String(body?.id ?? ""), callbackRoot());
  return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That one is already gone." }, { status: 404 });
}
