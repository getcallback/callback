import { NextResponse } from "next/server";
import { agent, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { listBusy, readPortals } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Put right the pages the morning found broken. `names` are the ones they kept ticked. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ names?: unknown }>(req);
  if (!Array.isArray(body?.names)) return NextResponse.json({ error: "Choose which ones to fix." }, { status: 400 });
  const { fixBoards } = await agent<{ fixBoards(names: string[], root: string): Promise<void> }>("watching");
  try {
    await fixBoards(body.names.map(String), callbackRoot());
  } catch (err) {
    return NextResponse.json({ error: listBusy(err) ?? (await work()).reasonFor(err) }, { status: 409 });
  }
  return NextResponse.json(await readPortals());
}
