import fs from "node:fs/promises";
import path from "node:path";
import { callbackRoot } from "@/lib/callback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon" };

/** A company's logo, saved on this computer by agent/logos.mjs. A drawn one comes from a stranger, so it may never run anything. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const kind = file.match(/^[\p{L}\p{N}]+\.(png|jpg|webp|svg|ico)$/u)?.[1];
  const bytes = kind && await fs.readFile(path.join(/* turbopackIgnore: true */ callbackRoot(), "data", "logos", file)).catch(() => null);
  if (!bytes) return new Response("No logo.", { status: 404 });
  // The tile is white in the dark too, and a drawn logo that turns white there would be gone.
  const seen = kind === "svg" ? bytes.toString("utf8").replace(/prefers-color-scheme\s*:\s*dark/gi, "max-width: 0") : new Uint8Array(bytes);
  return new Response(seen, { headers: { "Content-Type": TYPES[kind], "Cache-Control": "private, max-age=604800", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
}
