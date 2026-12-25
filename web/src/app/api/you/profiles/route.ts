import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** They copied one text, so I can say later when it needs pasting again. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ copied?: unknown }>(req);
  const { markCopied } = await agent<{ markCopied(key: string, root: string): boolean }>("profiles");
  return markCopied(String(body?.copied ?? ""), callbackRoot()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "I do not have a text like that." }, { status: 404 });
}
