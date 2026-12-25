import { NextResponse } from "next/server";
import { agent, readApplications } from "@/lib/agent/server";
import { MAX_CV_UPLOAD_BYTES } from "@/lib/cv/upload.mjs";
import { readBytesUpTo } from "@/lib/json-body";
import { readGiven } from "@/lib/you/document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The words in what a company sent, pasted or as a file, and the applications it may be about. Nothing is kept. */
export async function POST(req: Request) {
  const bytes = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES + 64 * 1024);
  if (!bytes) return NextResponse.json({ error: "That file is too large. Use one under 10 MB." }, { status: 413 });
  const body = { method: "POST", headers: { "content-type": req.headers.get("content-type") ?? "" }, body: bytes as BodyInit };
  const file = await new Response(body.body, body).formData().then((form) => form.get("file"), () => null);
  let text: string;
  if (file instanceof File && /\.(eml|ics)$/i.test(file.name)) {
    const { emailText } = await agent<{ emailText(bytes: Uint8Array): string }>("email");
    const raw = new Uint8Array(await file.arrayBuffer());
    text = /\.ics$/i.test(file.name) ? new TextDecoder().decode(raw) : emailText(raw);
  } else if (file instanceof File && !/\.(pdf|docx|txt|md)$/i.test(file.name)) {
    return NextResponse.json({ error: "I cannot read that kind of file. Save it as a PDF, or paste the words." }, { status: 400 });
  } else {
    const read = await readGiven(new Request(req.url, body));
    if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });
    text = read.given;
  }
  if (!text.trim()) return NextResponse.json({ error: "There are no words in it that I can read. Paste them instead." }, { status: 400 });
  const [{ whoWrote }, applications] = await Promise.all([agent<{ whoWrote(text: string, applications: unknown[]): string[] }>("reply"), readApplications()]);
  return NextResponse.json({ text: text.trim(), whose: whoWrote(text, applications) });
}
