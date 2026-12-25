import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import type { ReadySearches } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { readySearches } = await agent<{ readySearches(root: string): ReadySearches }>("searches");
  return NextResponse.json({ sites: readySearches(callbackRoot()) });
}
