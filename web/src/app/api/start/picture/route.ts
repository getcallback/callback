import { agent } from "@/lib/agent/server";
import { MAX_CV_UPLOAD_BYTES } from "@/lib/cv/upload.mjs";
import { readBytesUpTo } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The first page of the CV they just gave, as a picture. Neither the file nor the picture is kept. */
export async function POST(req: Request) {
  const pdf = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES);
  if (!pdf) return new Response("That file is too large.", { status: 413 });
  try {
    const { drawPage } = await agent<{ drawPage(pdf: Uint8Array): Promise<Uint8Array<ArrayBuffer>> }>("page-picture");
    return new Response(await drawPage(pdf), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  } catch {
    return new Response("That is not a PDF I can draw.", { status: 422 });
  }
}
