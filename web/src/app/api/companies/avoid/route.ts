import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { companiesModule, findCompany, readDesk } from "../load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Put a company on the list the engine skips (data/blacklist.md), or take it off. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ company?: unknown; avoid?: unknown }>(req);
  const name = typeof body?.company === "string" ? body.company.trim().slice(0, 200) : "";
  const { avoidCompany, companyKey, stopAvoiding } = await companiesModule();
  if (!companyKey(name) || typeof body?.avoid !== "boolean") return NextResponse.json({ error: "Say which company, and whether to avoid it." }, { status: 400 });
  await (body.avoid ? avoidCompany : stopAvoiding)(name, callbackRoot());
  const { avoid } = await findCompany((await readDesk()).companies, name);
  if (!body.avoid && avoid) return NextResponse.json({ error: `I still avoid it, because you asked me to avoid "${avoid.company}". Open that one in Companies and stop avoiding it.` }, { status: 409 });
  return NextResponse.json({ avoid });
}
