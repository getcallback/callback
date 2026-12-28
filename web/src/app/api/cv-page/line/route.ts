import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { HOW, sayLine, type How } from "@/lib/cv-page/server";
import type { Cv, Row } from "@/lib/cv-page/types";
import { readJsonObject } from "@/lib/json-body";
import { typeset } from "@/lib/typeset.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Other ways to say one line of the CV on their screen. Nothing on the page changes until they pick one. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ n?: unknown; cv?: unknown; line?: unknown; how?: unknown; row?: unknown; told?: unknown }>(req);
  const [cv, row] = [body?.cv as Cv | undefined, body?.row as Row | undefined];
  if (!body || (body.n !== null && typeof body.n !== "string") || typeof body.line !== "string" || !body.line.trim() || !HOW.includes(body.how as How) || !cv?.candidate || !Array.isArray(cv.experience) || !(Number(row?.rows) > 0) || !(Number(row?.last) > 0)) {
    return NextResponse.json({ error: "Only part of that line arrived. Try again." }, { status: 400 });
  }
  try {
    const ways = await sayLine(body.n, cv, body.line, body.how as How, row!, typeof body.told === "string" ? body.told.trim() : "");
    return ways ? NextResponse.json({ ways: typeset(ways) }) : NextResponse.json({ error: "This CV is not here any more. Make it again from the application." }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: (await work()).reasonFor(err) }, { status: 502 });
  }
}
