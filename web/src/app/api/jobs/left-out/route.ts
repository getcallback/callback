import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import type { LeftOut } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The newest jobs I left out by their title, with every word of `q`. */
export async function GET(req: Request) {
  const { leftOut } = await agent<{ leftOut(root: string, query: string): LeftOut }>("left-out");
  return NextResponse.json(typeset(leftOut(callbackRoot(), new URL(req.url).searchParams.get("q") ?? "")));
}
