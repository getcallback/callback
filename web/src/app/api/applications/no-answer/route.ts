import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bring back applications that moved to "No answer" by themselves. */
export async function DELETE(req: Request) {
  const numbers = (await readJsonObject<{ numbers?: unknown }>(req))?.numbers;
  if (!Array.isArray(numbers) || !numbers.every((n) => typeof n === "string" && /^\d{1,6}$/.test(n))) return NextResponse.json({ error: "Which applications?" }, { status: 400 });
  try {
    await (await agent<{ waitOn(numbers: string[], root: string): Promise<void> }>("no-answer")).waitOn(numbers, callbackRoot());
  } catch (err) {
    console.error("no-answer", err);
    return NextResponse.json({ error: "That did not save. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
