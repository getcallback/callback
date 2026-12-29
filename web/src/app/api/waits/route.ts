import { NextResponse } from "next/server";
import { readWaits } from "@/lib/agent/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Asked by the window on a Mac, once a minute, and when they went to another page or saved something. It only reads, so nothing on Today counts as seen by it. */
export const GET = async () => NextResponse.json(await readWaits());
