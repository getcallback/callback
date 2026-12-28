import { NextResponse } from "next/server";
import { agent, readJobs, work } from "@/lib/agent/server";
import type { AgentJob, KnownCompany, NewCompany } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { listBusy, readPortals } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Watching = { newCompanies(jobs: AgentJob[], root: string): Promise<NewCompany[]>; knownCompanies(root: string): Promise<KnownCompany[]>; watchCompanies(companies: (NewCompany | KnownCompany)[], root: string): Promise<void> };
async function find(watching: Watching) {
  const root = callbackRoot();
  const [companies, known] = await Promise.all([readJobs().then((jobs) => watching.newCompanies(jobs, root)), watching.knownCompanies(root)]);
  return { companies, known: known.filter(({ name }) => !companies.some((company) => company.name === name)) };
}

/** Companies I would add to the ones I check. */
export async function GET() {
  return NextResponse.json(await find(await agent<Watching>("watching")));
}

/** Add some of them. Their pages are looked up again here, so nothing but my own proposal gets onto the list. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ names?: unknown }>(req);
  const watching = await agent<Watching>("watching");
  const { companies, known } = await find(watching);
  const names: unknown[] = Array.isArray(body?.names) ? body.names : [];
  const chosen = [...companies, ...known.filter(({ entries }) => entries)].filter(({ name }) => names.includes(name));
  if (!chosen.length) return NextResponse.json({ error: "Choose at least one company." }, { status: 400 });
  try {
    await watching.watchCompanies(chosen, callbackRoot());
  } catch (err) {
    return NextResponse.json({ error: listBusy(err) ?? (await work()).reasonFor(err) }, { status: 409 });
  }
  return NextResponse.json(await readPortals());
}
