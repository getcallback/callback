import fs from "node:fs/promises";
import path from "node:path";
import { callbackRoot } from "@/lib/callback";
import { agent, kits } from "@/lib/agent/server";
import { readApplyProfile } from "@/lib/apply/blank-unknown.mjs";
import { cvUploadName, letterUploadName } from "@/lib/apply/upload-name.mjs";
import { mayLeave } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The CV made for one application, with `?picture` its first page as a picture, or with `?letter` its letter, made fresh from the text. The name it is saved under is the one an employer sees. */
export async function GET(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const query = new URL(req.url).searchParams;
  const root = callbackRoot();
  const kit = /^\d{1,6}$/.test(n) ? (await kits()).loadKit(n, root) : null;
  const letter = query.has("letter");
  if (kit?.cv && !letter) await mayLeave(n); // with their details as they are now
  let made;
  try {
    made = letter ? kit && await (await agent<{ letterPdf(n: string, root: string): Promise<string | null> }>("letter")).letterPdf(n, root) : kit?.cv?.pdf;
  } catch (err) {
    if (!(err as { tooLong?: boolean }).tooLong) throw err;
    return new Response((err as Error).message, { status: 422 });
  }
  if (!made || !kit) return new Response(`There is no ${letter ? "letter" : "CV"} for this job yet.`, { status: 404 });
  const fullName = (readApplyProfile(root) as { candidate?: { full_name?: string } }).candidate?.full_name;
  const name = letter ? letterUploadName({ fullName, company: kit.company }) : cvUploadName({ fullName, role: kit.title });
  const full = path.resolve(/* turbopackIgnore: true */ root, made);
  if (!full.startsWith(path.join(/* turbopackIgnore: true */ root, "output") + path.sep)) return new Response("Not a CV.", { status: 403 });
  try {
    if (query.has("picture")) {
      const { pagePicture } = await agent<{ pagePicture(pdf: string, root: string): Promise<Uint8Array<ArrayBuffer>> }>("page-picture");
      return new Response(await pagePicture(full, root), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
    }
    return new Response(new Uint8Array(await fs.readFile(full)), {
      headers: {
        "Content-Type": "application/pdf", "Cache-Control": "no-store",
        "Content-Disposition": `${query.has("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
      },
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Response("The CV file is missing. Make it again.", { status: 404 });
    throw err;
  }
}
