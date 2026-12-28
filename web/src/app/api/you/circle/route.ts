import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { friends } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const text = (value: unknown) => (typeof value === "string" ? value : "");
/** The work of one request: what the person reads when it is refused is what the list says. */
async function doing(act: (list: Awaited<ReturnType<typeof friends>>) => unknown, status = 400) {
  try {
    await act(await friends());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}

/** Name someone, or with `was` change what they said about them. */
export async function POST(req: Request) {
  const body = await readJsonObject(req);
  return doing(({ savePerson }) => savePerson({ was: text(body?.was), name: text(body?.name), how: text(body?.how), company: text(body?.company) }, callbackRoot()));
}

/** The user sent the note themselves. */
export async function PUT(req: Request) {
  const body = await readJsonObject(req);
  return doing(({ markNoteSent }) => markNoteSent(text(body?.name), callbackRoot()), 409);
}

/** They would rather not send this one. */
export async function PATCH(req: Request) {
  const body = await readJsonObject(req);
  return doing(({ leaveNote }) => leaveNote(text(body?.name), callbackRoot()), 409);
}

export async function DELETE(req: Request) {
  const body = await readJsonObject(req);
  return doing(({ removePerson }) => removePerson(text(body?.name), callbackRoot()));
}
