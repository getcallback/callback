import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LONGEST = 120;

/** An application with a company I knew nothing of, from its name and the title of the job. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ company?: unknown; title?: unknown }>(req);
  const [company, title] = [body?.company, body?.title].map((words) => (typeof words === "string" ? words.replace(/\s+/g, " ").trim().slice(0, LONGEST) : ""));
  if (!/[\p{L}\p{N}]/u.test(company) || !/[\p{L}\p{N}]/u.test(title)) return NextResponse.json({ error: "Give the name of the company and the title of the job." }, { status: 400 });
  const { recordTalk } = await agent<{ recordTalk(talk: { company: string; title: string }, root: string): Promise<string> }>("evaluate");
  return NextResponse.json({ n: await recordTalk({ company, title }, callbackRoot()) });
}
