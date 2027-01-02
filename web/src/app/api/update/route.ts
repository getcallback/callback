import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { openForms } from "@/lib/apply/run";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** With `look`, ask whether there is a newer version. Otherwise get the newest, or with `back` the one from before it: this app stops meanwhile, so the answer is the page of another program, which says how far it is and leads back. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ back?: unknown; look?: unknown }>(req);
  if (body?.look === true) {
    const { askNewest, newerVersion } = await agent<{ askNewest(root: string, how: { again: true }): Promise<boolean>; newerVersion(root: string): string | null }>("newest");
    return (await askNewest(callbackRoot(), { again: true })) ? NextResponse.json({ newer: newerVersion(callbackRoot()) }) : NextResponse.json({ error: "I got no answer. Check your internet connection, then try again." }, { status: 502 });
  }
  const host = req.headers.get("host");
  try {
    const { canUpdate, startUpdate } = await agent<{ canUpdate(host: string | null): boolean; startUpdate(app: string, back: boolean): Promise<string> }>("update");
    if (!canUpdate(host)) return NextResponse.json({ error: "I cannot do that from here. The command under this does it." }, { status: 409 });
    // The browser that holds a form ends with the app, and what is filled in there is nowhere else.
    if (openForms()) return NextResponse.json({ error: "The form of an application is still open. Send it or close it first, then press this again." }, { status: 409 });
    return NextResponse.json({ page: await startUpdate(`http://${host}`, body?.back === true) });
  } catch (err) {
    console.error("update:", err);
    return NextResponse.json({ error: "The update did not start, and nothing has changed. Try again, or use the command under this." }, { status: 500 });
  }
}
