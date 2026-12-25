import fs from "node:fs";
import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { paperHtml } from "@/lib/cv-page/paper.mjs";
import { openCv } from "@/lib/cv-page/server";
import { grow, inRoot, readOwn } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The approved CV as a page to look at, drawn as the CV page draws it. No script in it can run. */
export async function GET() {
  const file = await openCv(null);
  if (!file) return new Response("You have not approved a CV yet.", { status: 404 });
  const html = `<!doctype html><html lang="${file.cv.lang === "en" ? "en" : ""}"><meta charset="utf-8"><title>Your CV</title><style>${file.css}\nbody{padding:var(--page-margin)}</style><body>${paperHtml(file.cv)}</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src data:" } });
}

/** Lay cv.md out as the first approved CV. One that is already there is never replaced. */
export async function POST() {
  if (fs.existsSync(inRoot("data/cv-approved.json"))) return NextResponse.json({ ok: true });
  if (readOwn(inRoot("cv.md")) === null) return NextResponse.json({ error: "There is no CV to start from. Add yours on the start page." }, { status: 409 });
  try {
    await (await grow()).approveFirstCv(callbackRoot());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (await work()).reasonFor(err) }, { status: 502 });
  }
}
