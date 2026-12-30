import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "Not for me", or back from there, for a job on a site that I may not read. */
export async function PUT(req: Request) {
  const body = await readJsonObject<{ id?: unknown; passed?: unknown }>(req);
  const { passLink } = await agent<{ passLink(id: string, passed: boolean, root: string): boolean }>("links");
  return passLink(String(body?.id ?? ""), body?.passed === true, callbackRoot()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This job is no longer on your list." }, { status: 404 });
}
