import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { isDay } from "@/lib/you/start.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Change = (n: string, root: string) => unknown;
type ReplyModule = { moveTest(n: string, due: { date: string; time: string | null }, root: string): Promise<unknown> };
type TestModule = { sentTest: Change; unsentTest: Change; declineTest: Change; takeTest: Change };
type Params = { params: Promise<{ n: string }> };

async function change(what: keyof TestModule | { date: string; time: string | null }, params: Params["params"]) {
  const { n } = await params;
  if (!/^\d{1,6}$/.test(n)) return NextResponse.json({ error: "Which application?" }, { status: 400 });
  try {
    if (typeof what === "string") await (await agent<TestModule>("test-task"))[what](n, callbackRoot());
    else await (await agent<ReplyModule>("reply")).moveTest(n, what, callbackRoot());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not save. Try again." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}

/** They sent the test in. */
export const POST = (_: Request, { params }: Params) => change("sentTest", params);

/** That was a slip. */
export const DELETE = (_: Request, { params }: Params) => change("unsentTest", params);

/** They will not do it. `declined: false`: they will after all. `date`, with or without a `time`: they have until another day. */
export async function PATCH(req: Request, { params }: Params) {
  const body = await readJsonObject<{ declined?: unknown; date?: unknown; time?: unknown }>(req);
  if (body?.date !== undefined) {
    const time = typeof body.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time) ? body.time : null;
    return typeof body.date === "string" && isDay(body.date) ? change({ date: body.date, time }, params) : NextResponse.json({ error: "I need the whole day: day, month and year." }, { status: 400 });
  }
  return change(body?.declined === false ? "takeTest" : "declineTest", params);
}
