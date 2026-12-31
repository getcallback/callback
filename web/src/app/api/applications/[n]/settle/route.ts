import { NextResponse } from "next/server";
import { agent, readApplications } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { isDay } from "@/lib/you/start.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAYS = ["resigned_on", "last_day", "start_on", "checked_on", "check_asked_on"] as const;

/** The days of moving from one job to the next, what is ticked off, and whether they are looking again. */
export async function PATCH(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const body = await readJsonObject<{ resigned_on?: unknown; last_day?: unknown; start_on?: unknown; checked_on?: unknown; check_asked_on?: unknown; looking?: unknown; done?: { id?: unknown; on?: unknown } }>(req);
  const application = (await readApplications()).find((entry) => entry.n === n);
  if (!application) return NextResponse.json({ error: "This application is no longer in your list." }, { status: 404 });
  const change: Record<string, unknown> = {};
  for (const key of DAYS) {
    const day = body?.[key];
    if (day === undefined) continue;
    if (day !== null && (typeof day !== "string" || !isDay(day))) return NextResponse.json({ error: "Give the day as a date." }, { status: 400 });
    change[key] = day;
  }
  if (typeof body?.looking === "boolean") change.looking = body.looking;
  if (typeof body?.done?.id === "string") change.done = { id: body.done.id, on: body.done.on === true };
  if (!Object.keys(change).length) return NextResponse.json({ error: "There is nothing to save." }, { status: 400 });
  const { saveSettle, followSigning, notOnCv } = await agent<{ saveSettle(n: string, change: object, root: string): unknown; followSigning(root: string): Promise<boolean | null>; notOnCv(job: { n: string; company: string }, root: string): string | null }>("settle");
  saveSettle(n, change, callbackRoot());
  if ("looking" in change && await followSigning(callbackRoot()) === null) return NextResponse.json({ error: "I could not stop what I am doing. To stop it, press the line about it in the menu." }, { status: 500 });
  // Before I write a new CV there is something to ask them, and Today asks it.
  return NextResponse.json({ ok: true, asks: change.looking === true && notOnCv(application, callbackRoot()) !== null });
}
