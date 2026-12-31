import { NextResponse } from "next/server";
import { agent, lookNow } from "@/lib/agent/server";
import type { Gmail } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GmailModule = { connection(root: string): Promise<"on" | "asleep" | "off">; turnOn(root: string): void; turnOff(root: string): void; placeLetter(id: string, n: string | null, root: string): boolean; gmail(root: string): Gmail };

/** Whether Claude has their Gmail by now. Asked every few seconds while they connect it, and it uses nothing of their plan. */
export async function GET() {
  return NextResponse.json({ connection: await (await agent<GmailModule>("gmail")).connection(callbackRoot()) });
}

/** Look in their Gmail from now on, or no longer (`on`). `letter`: one that waits is about the application `n`, or about none of them. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ on?: unknown; letter?: unknown; n?: unknown }>(req);
  const [root, gmail] = [callbackRoot(), await agent<GmailModule>("gmail")];
  if (typeof body?.letter === "string") {
    if (!gmail.placeLetter(body.letter, typeof body.n === "string" ? body.n : null, root)) return NextResponse.json({ error: "That email does not wait any more. Reload the page." }, { status: 404 });
  } else if (typeof body?.on === "boolean") (body.on ? gmail.turnOn : gmail.turnOff)(root);
  else return NextResponse.json({ error: "On or off?" }, { status: 400 });
  await lookNow();
  return NextResponse.json(gmail.gmail(root));
}
