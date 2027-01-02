import fs from "node:fs/promises";
import path from "node:path";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";

export const runtime = "nodejs";

/** Barlow: as it is printed, so that a CV on screen wraps exactly like its PDF, and cut for a screen, for the app itself. */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!/^barlow-(?:screen-)?\d{3}\.woff2$/.test(name)) return new Response("No such font.", { status: 404 });
  const file = await fs.readFile(path.join(/* turbopackIgnore: true */ resolveCodeRoot(process.cwd(), process.env), "templates", "fonts", name));
  return new Response(new Uint8Array(file), { headers: { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable" } });
}
