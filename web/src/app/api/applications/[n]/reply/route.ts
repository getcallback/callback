import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { isDay } from "@/lib/you/start.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ReplyModule = { keepReply(n: string, at: string, when: { date: string | null; time: string | null; none: boolean; start: boolean }, root: string): Promise<unknown>; undoReply(n: string, at: string, root: string): Promise<unknown>; dropReply(n: string, at: string, root: string): unknown; markScam(n: string, at: string, said: { posed: true }, root: string): unknown };
type Params = { params: Promise<{ n: string }> };

/** Save what a company's message set, with the day as the user left it. `undo`: a no that I saved by myself was read wrong. The status goes through /api/status. */
export async function POST(req: Request, { params }: Params) {
  const { n } = await params;
  const body = await readJsonObject<{ at?: unknown; date?: unknown; time?: unknown; none?: unknown; start?: unknown; undo?: unknown }>(req);
  const { date, time } = { date: body?.date || null, time: body?.time || null };
  if (!/^\d{1,6}$/.test(n) || typeof body?.at !== "string" || (date !== null && (typeof date !== "string" || !isDay(date))) || (time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time)))) return NextResponse.json({ error: "Give a real day and time." }, { status: 400 });
  try {
    const { keepReply, undoReply } = await agent<ReplyModule>("reply");
    await (body.undo === true ? undoReply(n, body.at, callbackRoot()) : keepReply(n, body.at, { date: date as string | null, time: time as string | null, none: body.none === true, start: body.start === true }, callbackRoot()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not save. Try again." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}

/** Somebody else wrote it in the company's name, so it says nothing about the job. */
export async function PATCH(req: Request, { params }: Params) {
  const { n } = await params;
  const body = await readJsonObject<{ at?: unknown }>(req);
  if (!/^\d{1,6}$/.test(n) || typeof body?.at !== "string") return NextResponse.json({ error: "Which message?" }, { status: 400 });
  (await agent<ReplyModule>("reply")).markScam(n, body.at, { posed: true }, callbackRoot());
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: Params) {
  const { n } = await params;
  const body = await readJsonObject<{ at?: unknown }>(req);
  if (!/^\d{1,6}$/.test(n) || typeof body?.at !== "string") return NextResponse.json({ error: "Which message?" }, { status: 400 });
  (await agent<ReplyModule>("reply")).dropReply(n, body.at, callbackRoot());
  return NextResponse.json({ ok: true });
}
