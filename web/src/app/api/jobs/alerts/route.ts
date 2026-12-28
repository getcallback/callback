import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, MAX_CV_UPLOAD_BYTES, TOO_LARGE, TOO_LONG } from "@/lib/cv/upload.mjs";
import { readBytesUpTo, readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Mail = { text: string; links: string[] };
type AlertModule = { keepAlert(mails: Mail[], root: string): string; looksLikeAlert(mail: Mail): boolean; isKept(mail: Mail, root: string): boolean; lookAnyway(id: string, key: string, root: string): boolean };
type EmailModule = { mailsIn(bytes: Uint8Array): { html: string; text: string }[]; mailWords(mail: { html?: string; text?: string }): Mail };

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Keep the job alerts they gave me, as files or pasted, and say which alert it is now. Pasted words that are no alert come back as `alert: null`: they are the post of one job. */
export async function POST(req: Request) {
  const bytes = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES + 64 * 1024);
  if (!bytes) return no(TOO_LARGE, 413);
  const form = await new Response(bytes as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData().catch(() => null);
  if (!form) return no("Only part of it arrived. Try again.");
  const [{ keepAlert, looksLikeAlert, isKept }, { mailsIn, mailWords }] = await Promise.all([agent<AlertModule>("alert"), agent<EmailModule>("email")]);
  const files = form.getAll("file").filter((file) => file instanceof File);
  const mails: Mail[] = [];
  for (const file of files) {
    const raw = new Uint8Array(await file.arrayBuffer());
    if (/\.eml$/i.test(file.name)) mails.push(...mailsIn(raw).map(mailWords));
    else if (/\.html?$/i.test(file.name)) mails.push(mailWords({ html: new TextDecoder().decode(raw) }));
    else if (/\.(txt|md)$/i.test(file.name)) mails.push(mailWords({ text: new TextDecoder().decode(raw) }));
    else return no(`I cannot read ${file.name}. Save the email as an .eml file, or paste its words.`);
  }
  if (!files.length) {
    const text = String(form.get("text") ?? "");
    const pasted = mailWords({ html: String(form.get("html") ?? ""), text });
    // One that did not look like an alert was kept by its words alone, once whoever read it saw what it is.
    const before = [pasted, mailWords({ text })].find((mail) => isKept(mail, callbackRoot()));
    if (!before && !looksLikeAlert(pasted)) return NextResponse.json({ alert: null });
    mails.push(before ?? pasted);
  }
  const given = mails.filter(({ text }) => text);
  if (!given.length) return no("There are no words in it that I can read. Paste them instead.");
  if (given.some(({ text }) => text.length > MAX_CV_SOURCE_CHARS)) return no(TOO_LONG);
  return NextResponse.json({ alert: keepAlert(given, callbackRoot()) });
}

/** They want one that I left out. */
export async function PATCH(req: Request) {
  const body = await readJsonObject<{ alert?: unknown; key?: unknown }>(req);
  const { lookAnyway } = await agent<AlertModule>("alert");
  return lookAnyway(String(body?.alert ?? ""), String(body?.key ?? ""), callbackRoot()) ? NextResponse.json({ ok: true }) : no("This job is no longer on your list.", 404);
}
