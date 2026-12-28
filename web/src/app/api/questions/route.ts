import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { kits, questions, work } from "@/lib/agent/server";
import { movedOn, same } from "@/lib/kept-words.mjs";
import { typeset } from "@/lib/typeset.mjs";
import { readJsonObject } from "@/lib/json-body";
import { talk } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const wrong = (err: unknown) => NextResponse.json({ error: err instanceof Error && err.name === "Error" ? err.message : "That did not save. Try again." }, { status: 400 });

/** An answer can set work going, such as a CV written again without a line they said is not true. */
async function goOn() {
  const { listWork, startWorker } = await work();
  if (listWork(callbackRoot()).some((item) => item.status === "queued")) startWorker(callbackRoot());
}

/** Answer a question, or change an earlier answer. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ id?: unknown; value?: unknown; words?: unknown }>(req);
  if (typeof body?.id !== "string") return NextResponse.json({ error: "Say which question." }, { status: 400 });
  try {
    const answered = await (await questions()).answerQuestion(body.id, { value: String(body.value ?? ""), words: String(body.words ?? "") }, callbackRoot());
    await goOn();
    return NextResponse.json(typeset(answered));
  } catch (err) {
    return wrong(err);
  }
}

/** Something they have done that a CV does not show, told beside the gap. `from`: what they had said there when their window was opened. */
export async function PUT(req: Request) {
  const body = await readJsonObject<{ n?: unknown; need?: unknown; doubt?: unknown; words?: unknown; from?: unknown }>(req);
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  if (!text(body?.n) || (!text(body?.need) && !text(body?.doubt))) return NextResponse.json({ error: "Say what this is about." }, { status: 400 });
  try {
    const about = text(body!.need) ?? text(body!.doubt);
    const other = movedOn(body!.from, (await kits()).loadKit(body!.n as string, callbackRoot())?.cv?.told?.find((said) => same(said.about, about) && !said.gone)?.words, body!.words);
    if (other) return NextResponse.json(other, { status: 409 });
    const answered = await (await questions()).tellOnCv({ n: body!.n as string, need: text(body!.need), doubt: text(body!.doubt), words: text(body!.words) ?? "" }, callbackRoot());
    (await talk()).finishTalk(callbackRoot()); // it can make a line of the CV that every other one starts from
    await goOn();
    return NextResponse.json(typeset(answered));
  } catch (err) {
    return wrong(err);
  }
}

/** Take an answer back, with what it changed. */
export async function DELETE(req: Request) {
  const body = await readJsonObject<{ id?: unknown }>(req);
  if (typeof body?.id !== "string") return NextResponse.json({ error: "Say which question." }, { status: 400 });
  try {
    if (!(await (await questions()).takeBack(body.id, callbackRoot()))) return NextResponse.json({ error: "There is no answer to take back." }, { status: 404 });
    await goOn();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return wrong(err);
  }
}
