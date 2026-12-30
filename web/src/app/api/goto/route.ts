import { NextResponse } from "next/server";
import { readJobs, agent, readApplications } from "@/lib/agent/server";
import type { AgentJob, Application } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, MAX_CV_UPLOAD_BYTES, TOO_LARGE, TOO_LONG } from "@/lib/cv/upload.mjs";
import { readBytesUpTo } from "@/lib/json-body";
import { readGiven } from "@/lib/you/document";
import { readItems } from "./load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Everything of theirs that has a name and a place, for "Go to". The page looks through it by itself, so no letter they type leaves it. */
export async function GET() {
  return NextResponse.json({ items: await readItems() });
}

type Mail = { html: string; text: string };
type Given = { text: string; html?: string; email?: boolean };
type EmailModule = { inLetters(bytes: Uint8Array): string; emailText(bytes: Uint8Array): string; mailsIn(bytes: Uint8Array): Mail[]; mailWords(mail: Partial<Mail>): { text: string } };

/** The words in a file, or in what they pasted. */
async function wordsIn(req: Request, bytes: Uint8Array): Promise<Given | { error: string }> {
  const again = () => new Request(req.url, { method: "POST", headers: { "content-type": req.headers.get("content-type") ?? "" }, body: bytes as BodyInit });
  const form = await again().formData().catch(() => null);
  if (!form) return { error: "Only part of it arrived. Try again." };
  const file = form.get("file");
  if (!(file instanceof File)) return { text: String(form.get("text") ?? ""), html: String(form.get("html") ?? "") };
  if (/\.(?:eml|ics|html?|txt)$/i.test(file.name)) {
    const [raw, { inLetters, emailText, mailsIn, mailWords }] = [new Uint8Array(await file.arrayBuffer()), await agent<EmailModule>("email")];
    if (/\.eml$/i.test(file.name)) return { text: emailText(raw), html: mailsIn(raw)[0]?.html, email: true };
    const text = inLetters(raw);
    return !/\.html?$/i.test(file.name) ? { text } : { text: mailWords({ html: text }).text.replace(/\[link \d+\] /g, ""), html: text };
  }
  if (!/\.(?:pdf|docx|txt|md)$/i.test(file.name)) return { error: "I cannot read that kind of file. Save it as a PDF, or paste its words." };
  const read = await readGiven(again());
  return "error" in read ? read : { text: read.given };
}

/** What they pasted or dropped, and the box of the app that is for it. Only this computer looks at it, and nothing is kept. */
export async function POST(req: Request) {
  const bytes = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES + 64 * 1024);
  if (!bytes) return no(TOO_LARGE, 413);
  const given = await wordsIn(req, bytes);
  if ("error" in given) return no(given.error);
  const text = given.text.replace(/\r\n/g, "\n").trim(); // a form sends every line end so, and the box they go into does not keep it
  if (!text || text.includes("\0")) return no("There are no words in it that I can read. Paste them instead.");
  if (text.length > MAX_CV_SOURCE_CHARS) return no(TOO_LONG);
  const [{ whatIsIt }, applications, jobs] = await Promise.all([agent<{ whatIsIt(given: Given, mine: { applications: Application[]; jobs: AgentJob[]; root: string }): object }>("goto"), readApplications(), readJobs()]);
  return NextResponse.json({ ...whatIsIt({ ...given, text }, { applications, jobs, root: callbackRoot() }), text });
}
