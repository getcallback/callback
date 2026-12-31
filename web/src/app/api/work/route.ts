import { NextResponse } from "next/server";
import { goFor } from "@/app/start/meeting";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, tooLong } from "@/lib/cv/upload.mjs";
import { agent, work } from "@/lib/agent/server";
import { IN_FRONT } from "@/lib/in-front";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What they type for the work. What they paste for it is measured where it is read. On the page of a CV the wish brings that whole CV along. */
const TYPED = ["wish", "note", "wrong", "how", "said"];

export async function GET(req: Request) {
  const { cannotSave, listWork } = await work();
  if (req.headers.has(IN_FRONT)) (await agent<{ sees(root: string): void }>("alerts")).sees(callbackRoot());
  return NextResponse.json({ work: listWork(callbackRoot()), blocked: cannotSave(callbackRoot()) });
}

export async function POST(req: Request) {
  const body = await readJsonObject<{ kind?: unknown; subject?: unknown; label?: unknown; input?: unknown }>(req);
  const { KINDS, addWork, reasonFor, startWorker, WorkBusyError } = await work();
  if (typeof body?.kind !== "string" || !KINDS[body.kind] || typeof body.subject !== "string" || !body.subject.trim()) {
    return NextResponse.json({ error: "Say what to do and which job or company it is for." }, { status: 400 });
  }
  const long = TYPED.map((key) => tooLong((body.input as Record<string, unknown> | null | undefined)?.[key], key === "wish" ? MAX_CV_SOURCE_CHARS : undefined)).find(Boolean);
  if (long) return NextResponse.json({ error: long }, { status: 400 });
  const root = callbackRoot();
  try {
    if (body.kind === "prepare") await goFor(body.subject);
    const item = addWork({ kind: body.kind, subject: body.subject, label: typeof body.label === "string" ? body.label.slice(0, 200) : undefined, input: body.input }, root);
    startWorker(root);
    return NextResponse.json({ work: item }, { status: 202 });
  } catch (err) {
    if (err instanceof WorkBusyError) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error("/api/work:", err);
    return NextResponse.json({ error: reasonFor(err) }, { status: 500 });
  }
}

/** They have opened what came of it. */
export async function PATCH(req: Request) {
  const { seeWork } = await work();
  return seeWork(new URL(req.url).searchParams.get("id") ?? "", callbackRoot()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "It is already gone." }, { status: 409 });
}

/** Take work off the list, or with `stop`, end what is running. */
export async function DELETE(req: Request) {
  const asked = new URL(req.url).searchParams;
  const id = asked.get("id") ?? "";
  const { listWork, removeWork, stopWork } = await work();
  if (asked.has("stop")) return await stopWork(id, callbackRoot()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "It had already ended." }, { status: 409 });
  const gone = removeWork(id, callbackRoot()) || !listWork(callbackRoot()).some((item) => item.id === id);
  return gone ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "It has started." }, { status: 409 });
}
