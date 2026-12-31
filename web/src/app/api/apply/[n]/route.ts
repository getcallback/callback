import { answerApply, ApplyProblem, fillApply, leaveApply, leaveSent, nextApply, openApply, readAhead, readApply, renewApply, showApply } from "@/lib/apply/run";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ n: string }> };

/** Where filling in the form for one application stands. */
export async function GET(_req: Request, { params }: Params) {
  const { n } = await params;
  await renewApply(n);
  return Response.json({ state: readApply(n) });
}

/** Read the form ahead of them, open it, save an answer, fill it in, page after page, or show it, and say that it is sent or that the page went away. There is no way to submit it from here. */
export async function POST(req: Request, { params }: Params) {
  const { n } = await params;
  const body = await readJsonObject<{ do?: string; id?: unknown; value?: unknown }>(req);
  if (!body || !/^\d{1,6}$/.test(n)) return Response.json({ error: "I could not read that. Reload the page." }, { status: 400 });
  try {
    if (body.do === "open") openApply(n);
    else if (body.do === "ahead") await readAhead(n);
    else if (body.do === "answer" && typeof body.id === "string" && typeof body.value === "string") await answerApply(n, body.id, body.value);
    else if (body.do === "fill") await fillApply(n);
    else if (body.do === "next") nextApply(n);
    else if (body.do === "show") await showApply(n);
    else if (body.do === "sent") leaveSent(n);
    else if (body.do === "leave") leaveApply(n);
    else return Response.json({ error: "I could not read that. Reload the page." }, { status: 400 });
  } catch (err) {
    if (err instanceof ApplyProblem) return Response.json({ error: err.message }, { status: 409 });
    throw err;
  }
  return body.do === "leave" ? new Response(null, { status: 204 }) : Response.json({ state: readApply(n) });
}
