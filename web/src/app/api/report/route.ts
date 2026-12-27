import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The details for a report of a problem, as they are copied. */
export async function GET(req: Request) {
  try {
    const { reportText } = await agent<{ reportText(browser: string, root: string): Promise<string> }>("report");
    return NextResponse.json({ text: await reportText(req.headers.get("user-agent") ?? "", callbackRoot()) });
  } catch (err) {
    console.error("details for a report:", err);
    return NextResponse.json({ error: "I could not put the details together. Try again." }, { status: 500 });
  }
}
