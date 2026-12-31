import { NextResponse } from "next/server";
import { agent, kits, lookNow, readApplications } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Why an application ended. The status it ended in is saved first, through /api/status. */
export async function POST(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const body = await readJsonObject<{ reason?: unknown; stage?: unknown; said?: unknown }>(req);
  const [application, { STAGES, reasonsFor }] = await Promise.all([readApplications().then((list) => list.find((entry) => entry.n === n)), agent<{ STAGES: string[]; reasonsFor(status: string): string[] }>("outcome")]);
  if (!application || typeof body?.reason !== "string" || !reasonsFor(application.status).includes(body.reason)) return NextResponse.json({ error: "Pick why it ended." }, { status: 400 });
  const stage = typeof body.stage === "string" && STAGES.includes(body.stage) ? body.stage : null;
  (await kits()).saveKit(n, { company: application.company, title: application.title, outcome: { reason: body.reason, stage, said: typeof body.said === "string" ? body.said.slice(0, 500) : null, at: new Date().toISOString() } }, callbackRoot());
  await lookNow();
  return NextResponse.json({ ok: true });
}
