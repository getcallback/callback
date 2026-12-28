import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Change = (n: string, root: string) => unknown;
type TestModule = { sentTest: Change; unsentTest: Change; declineTest: Change; takeTest: Change };
type Params = { params: Promise<{ n: string }> };

async function change(what: keyof TestModule, params: Params["params"]) {
  const { n } = await params;
  if (!/^\d{1,6}$/.test(n)) return NextResponse.json({ error: "Which application?" }, { status: 400 });
  try {
    await (await agent<TestModule>("test-task"))[what](n, callbackRoot());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not save. Try again." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}

/** They sent the test in. */
export const POST = (_: Request, { params }: Params) => change("sentTest", params);

/** That was a slip. */
export const DELETE = (_: Request, { params }: Params) => change("unsentTest", params);

/** They will not do it. `declined: false`: they will after all. */
export async function PATCH(req: Request, { params }: Params) {
  const body = await readJsonObject<{ declined?: unknown }>(req);
  return change(body?.declined === false ? "takeTest" : "declineTest", params);
}
