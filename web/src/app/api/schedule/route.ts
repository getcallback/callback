import { NextResponse } from "next/server";
import { agent } from "@/lib/agent/server";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Morning = {
  schedule(): { can: boolean; installed: boolean; time: string; next: string | null; last: { at: string; found: number; good: number; closed: number; problems: string[] } | null };
  install(): Promise<void>;
  uninstall(): Promise<void>;
};

export async function GET() {
  return NextResponse.json((await agent<Morning>("morning")).schedule());
}

/** Turn the 7am run on or off. */
export async function POST(req: Request) {
  const { on } = (await readJsonObject(req)) ?? {};
  if (typeof on !== "boolean") return NextResponse.json({ error: "Say whether it should be on." }, { status: 400 });
  const morning = await agent<Morning>("morning");
  try {
    await (on ? morning.install() : morning.uninstall());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "That did not work." }, { status: 500 });
  }
  return NextResponse.json(morning.schedule());
}
