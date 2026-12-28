import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { openCv, pdfOf, saveCv } from "@/lib/cv-page/server";
import type { Cv } from "@/lib/cv-page/types";
import { inlineDisposition } from "@/lib/content-disposition.mjs";
import { readJsonObject } from "@/lib/json-body";
import { mayLeave } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The PDF of the CV made for application `?n=`, or of the approved CV without it. */
export async function GET(req: Request) {
  const n = new URL(req.url).searchParams.get("n");
  if (n !== null) await mayLeave(n); // with their details as they are now
  const [file, open] = await Promise.all([pdfOf(n), openCv(n)]);
  try {
    if (!file || !open) return new Response("There is no CV here yet.", { status: 404 });
    return new Response(new Uint8Array(await fs.readFile(file)), {
      headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store", "Content-Disposition": inlineDisposition(`${open.cv.candidate.name} CV.pdf`) },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Response("There is no PDF yet. Save the CV first.", { status: 404 });
    throw err;
  }
}

export async function POST(req: Request) {
  const body = await readJsonObject<{ n?: unknown; version?: unknown; cv?: unknown; vouch?: unknown }>(req);
  const cv = body?.cv as Cv | undefined;
  if (typeof body?.version !== "string" || (body.n !== null && typeof body.n !== "string") || !cv || typeof cv !== "object" || !cv.candidate || !Array.isArray(cv.experience)) {
    return NextResponse.json({ error: "Only part of that CV arrived. Save it again." }, { status: 400 });
  }
  const saved = await saveCv(body.n as string | null, body.version, cv, Array.isArray(body.vouch) ? body.vouch.filter((line): line is string => typeof line === "string").slice(0, 40) : []).catch((err) => {
    if (err?.theirs) return { status: 503, error: err.message as string }; // what draws the page is missing, and only they can put it back
    throw err;
  });
  return "error" in saved ? NextResponse.json(saved, { status: saved.status }) : NextResponse.json(saved);
}
