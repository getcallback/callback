import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { readTalk, talk } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const show = async () => NextResponse.json(await readTalk());

export const GET = show;

/** One move in the talk about their work. What they said is on disk before I read it. */
export async function POST(req: Request) {
  const root = callbackRoot();
  const body = await readJsonObject<{ do?: unknown; id?: unknown; words?: unknown }>(req);
  const t = await talk();
  try {
    switch (body?.do) {
      case "answer": // with no words it is "skip"
        await t.answerTalk(String(body.id), { words: typeof body.words === "string" ? body.words.slice(0, 4000) : "" }, root);
        t.finishTalk(root);
        break;
      case "later":
        t.notNow(root);
        t.startLines(root);
        break;
      case "stop":
        t.startLines(root);
        break;
      case "again":
        t.startTalk(root, { again: true });
        break;
      case "retry":
        t.startTalk(root);
        t.startLines(root);
        break;
      case "none":
        t.settleLines(root);
        break;
      default:
        return NextResponse.json({ error: "I cannot do that right now." }, { status: 400 });
    }
    return show();
  } catch (err) {
    console.error("/api/you/talk:", err);
    return NextResponse.json({ error: (await work()).reasonFor(err) }, { status: 409 });
  }
}
