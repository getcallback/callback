import { NextResponse } from "next/server";
import { agent, readJobs, work } from "@/lib/agent/server";
import type { AgentJob, Missed } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { listBusy } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Change my search so that the next job like this one gets through. `fix` names the change they pressed. What it is I work out again here, so nothing else can be asked for. With `undo` the change that has this name goes back. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJsonObject<{ fix?: unknown; undo?: unknown }>(req);
  const job = (await readJobs()).find((entry) => entry.ids.includes(id));
  if (!job) return NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
  try {
    const { fixMissed, undoFix } = await agent<{ fixMissed(job: AgentJob, kind: unknown, root: string): Promise<{ id: string; done: string; next: Missed | null } | null>; undoFix(id: string, root: string): Promise<void> }>("missed");
    if (typeof body?.undo === "string") return NextResponse.json(await undoFix(body.undo, callbackRoot()).then(() => ({ ok: true })));
    const made = await fixMissed(job, body?.fix, callbackRoot());
    return made ? NextResponse.json(made) : NextResponse.json({ error: "Your search has changed since. Open this job again." }, { status: 409 });
  } catch (err) {
    return NextResponse.json({ error: listBusy(err) ?? (await work()).reasonFor(err) }, { status: 409 });
  }
}
