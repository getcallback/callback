import { isUtf8 } from "node:buffer";
import { NextResponse } from "next/server";
import { findCompany, readDesk } from "@/app/api/companies/load";
import { callbackRoot } from "@/lib/callback";
import { readZipEntry } from "@/lib/jd-extract.mjs";
import { readBytesUpTo, readJsonObject } from "@/lib/json-body";
import { asks, network } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** LinkedIn allows 30,000 connections, which is about 6 MB. A full archive can be larger, and is read only for that one file. */
const MAX_FILE_BYTES = 60 * 1024 * 1024;
const MAX_CSV_BYTES = 12 * 1024 * 1024;
const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Who the user knows at a company. */
export async function GET(req: Request) {
  const name = (new URL(req.url).searchParams.get("company") ?? "").trim().slice(0, 200);
  if (!name) return no("Say which company.");
  const [{ knownAt }, { companies }] = await Promise.all([network(), readDesk()]);
  return NextResponse.json({ people: knownAt(await findCompany(companies, name), callbackRoot()) });
}

/** Take the file LinkedIn sent, as it came (a ZIP) or the CSV inside it. */
export async function POST(req: Request) {
  const bytes = await readBytesUpTo(req, MAX_FILE_BYTES);
  if (!bytes) return no("That file is too large. Give me only Connections.csv from inside it.");
  let csv = bytes;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const found = readZipEntry(bytes, "Connections.csv", { maxBytes: MAX_CSV_BYTES }) as { ok: true; data: Buffer } | { ok: false };
    if (!found.ok) return no("There is no Connections.csv in that file. On LinkedIn, tick Connections before you ask for the archive.");
    csv = found.data;
  }
  try {
    return NextResponse.json({ people: (await network()).saveConnections(new TextDecoder(isUtf8(csv) ? "utf-8" : "latin1").decode(csv), callbackRoot()) });
  } catch (err) {
    return no((err as Error).message);
  }
}

/** The user sent the message themselves. */
export async function PUT(req: Request) {
  const body = await readJsonObject<{ company?: unknown; name?: unknown }>(req);
  if (typeof body?.company !== "string" || typeof body.name !== "string") return no("Say who you wrote to.");
  try {
    return NextResponse.json({ sent: await (await asks()).markSent({ company: body.company, name: body.name }, callbackRoot()) });
  } catch (err) {
    return no((err as Error).message, 409);
  }
}

export async function DELETE() {
  (await network()).forgetConnections(callbackRoot());
  return NextResponse.json({ ok: true });
}
