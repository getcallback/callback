import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TestModule = { sentTest(n: string, root: string): unknown; unsentTest(n: string, root: string): unknown };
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
