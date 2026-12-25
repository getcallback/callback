import { NextResponse } from "next/server";
import { backup } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** How many files only this copy has, and how many are not the same in both. Saving and bringing back are work in the queue. */
export async function GET(req: Request) {
  const { copies, compareCopy } = await backup();
  const copy = copies().find(({ folder }) => folder === new URL(req.url).searchParams.get("from"));
  if (!copy) return NextResponse.json({ error: "I could not find that copy. Check that its folder is still there, then try again." }, { status: 404 });
  const { missing, changed } = compareCopy(copy.folder);
  return NextResponse.json({ missing: missing.length, changed: changed.length });
}
