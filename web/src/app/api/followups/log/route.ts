import { agent, lookNow } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { parseFollowupId } from "@/lib/followup-id.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS = ["Email", "LinkedIn", "Phone", "Other"];
type Sent = { noteSent(sent: { row: number; n: string | null; company: string; title: string; channel: string; name: string; message: string | null }, root: string): Promise<number>; takeBack(num: number, n: string | null, root: string): Promise<boolean> };

const no = (error: string, status = 400) => Response.json({ error }, { status });
const words = (value: unknown) => (typeof value === "string" ? value : "");
const reportOf = (n: unknown) => (typeof n === "string" && /^\d{1,6}$/.test(n) ? n : null);

/** The list is busy only for a moment, so that is no failure. */
async function failed(err: unknown) {
  const { whyUnsaved } = await agent<{ whyUnsaved(err: unknown): string | null }>("kits");
  const { busy, message } = err as Error & { busy?: boolean };
  return Response.json({ error: whyUnsaved(err) ?? message }, busy ? { status: 409, headers: { "Retry-After": "1" } } : { status: 500 });
}

/** They sent a message. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ appNum?: unknown; company?: unknown; role?: unknown; channel?: unknown; notes?: unknown; n?: unknown; message?: unknown }>(req);
  if (!body) return no("bad json");
  const row = parseFollowupId(body.appNum);
  if (row === null) return no("appNum (application #) required");
  const company = words(body.company).trim();
  if (!company) return no("company required");
  if (body.channel != null && typeof body.channel !== "string") return no("channel must be a string");
  const channel = CHANNELS.find((one) => one.toLowerCase() === words(body.channel ?? "Other").trim().toLowerCase());
  if (!channel) return no(`channel must be one of: ${CHANNELS.join(", ")}`);
  try {
    const { noteSent } = await agent<Sent>("sent");
    const num = await noteSent({ row, n: reportOf(body.n), company, title: words(body.role), channel, name: words(body.notes), message: words(body.message) || null }, callbackRoot());
    await lookNow();
    return Response.json({ ok: true, num });
  } catch (err) {
    return failed(err);
  }
}

/** They did not send it after all. */
export async function DELETE(req: Request) {
  const body = await readJsonObject<{ num?: unknown; n?: unknown }>(req);
  if (!body) return no("bad json");
  const num = parseFollowupId(body.num);
  if (num === null) return no("num required");
  try {
    if (!(await (await agent<Sent>("sent")).takeBack(num, reportOf(body.n), callbackRoot()))) return no("That one is already gone. Reload the page.", 404);
    await lookNow();
    return Response.json({ ok: true, num });
  } catch (err) {
    return failed(err);
  }
}
