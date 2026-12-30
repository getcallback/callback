import { NextResponse } from "next/server";
import { agent, visited } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Somebody is at the app. A page cannot tell: it is also loaded ahead of time, again by itself, or to see whether the app runs. */
export async function POST(req: Request) {
  await visited((await readJsonObject<{ today?: unknown }>(req))?.today === true);
  (await agent<{ lookForMail(root: string): boolean }>("saved-mail")).lookForMail(callbackRoot());
  return NextResponse.json({ ok: true });
}
