import { NextResponse } from "next/server";
import { agent, lookNow } from "@/lib/agent/server";
import type { MailFolder } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MailModule = { chooseFolder(given: string, root: string): void; makeFolder(root: string): void; leaveFolder(root: string): void; readEarlier(root: string): void; settleSaved(id: string, root: string): void; mailFolder(root: string): MailFolder; savedFile(id: string, root: string): { name: string; bytes: Uint8Array<ArrayBuffer> } | null };

/** One file of the folder, for the box where they say what it is. Never as a page: what is written in it must not run here. */
export async function GET(req: Request) {
  const file = (await agent<MailModule>("saved-mail")).savedFile(new URL(req.url).searchParams.get("id") ?? "", callbackRoot());
  return file ? new Response(file.bytes, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment", "Cache-Control": "no-store" } }) : NextResponse.json({ error: "That file is no longer in the folder." }, { status: 404 });
}

/** Look in a `folder` from now on, in one that I make for them (`make`), or with null in none. `earlier`: read what was in it before they chose it too. `done`: they said what this one is, or that I shall leave it. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ folder?: unknown; make?: unknown; earlier?: unknown; done?: unknown }>(req);
  const [root, mail] = [callbackRoot(), await agent<MailModule>("saved-mail")];
  try {
    if (body?.earlier === true) mail.readEarlier(root);
    else if (typeof body?.done === "string") mail.settleSaved(body.done, root);
    else if (body?.make === true) mail.makeFolder(root);
    else if (body?.folder === null) mail.leaveFolder(root);
    else if (typeof body?.folder === "string") mail.chooseFolder(body.folder, root);
    else return NextResponse.json({ error: "Which folder?" }, { status: 400 });
    await lookNow();
    return NextResponse.json(mail.mailFolder(root));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not save. Try again." }, { status: 400 });
  }
}
