import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Morning = {
  schedule(): { can: boolean; installed: boolean; time: string; next: string | null; last: { at: string; found: number; good: number; closed: number; problems: string[] } | null; pause: { until: string } | null };
  install(): Promise<void>;
  uninstall(): Promise<void>;
};

export async function GET() {
  return NextResponse.json((await agent<Morning>("morning")).schedule());
}

/** Turn the 7am run on or off, or with `pause` take a break until that day. Null ends the break. */
export async function POST(req: Request) {
  const { on, pause } = (await readJsonObject(req)) ?? {};
  const pauses = pause === null || typeof pause === "string";
  if (!pauses && typeof on !== "boolean") return NextResponse.json({ error: "Say whether it should be on." }, { status: 400 });
  const morning = await agent<Morning>("morning");
  try {
    await (pauses ? (await agent<{ setPause(until: string | null, root: string): void }>("today")).setPause(pause, callbackRoot()) : on ? morning.install() : morning.uninstall());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not work." }, { status: 500 });
  }
  return NextResponse.json(morning.schedule());
}
