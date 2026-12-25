import { agent, kits } from "@/lib/agent/server";
import { fileWords } from "@/lib/apply/upload-name.mjs";
import { callbackRoot } from "@/lib/callback";
import type { Kit } from "@/lib/agent/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The interview as a file any calendar opens. */
export async function GET(_: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const kit = /^\d{1,6}$/.test(n) ? (await kits()).loadKit(n, callbackRoot()) : null;
  const file = (await agent<{ interviewCalendar(kit: Kit | null): string | null }>("reply")).interviewCalendar(kit);
  if (!file) return new Response("Give the interview a day and a time first.", { status: 404 });
  return new Response(file, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${fileWords(`Interview ${kit!.company}`)}.ics`)}` } });
}
