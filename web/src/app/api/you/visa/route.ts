import { NextResponse } from "next/server";
import { findCompany, readDesk } from "@/app/api/companies/load";
import { readJobs } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { readLocation, readPortals, readVisas, savePermitEnd, saveVisa, sponsor } from "@/lib/you/server";
import { isDay, RIGHTS } from "@/lib/you/start.mjs";
import type { Sponsor, Visa } from "@/lib/you/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function visaAt(name: string): Promise<Visa | null> {
  const [{ visaFor, checkSponsor, legalNames }, { companies, jobs }] = await Promise.all([sponsor(), readDesk()]);
  const company = await findCompany(companies, name);
  const ids = new Set(company.jobs);
  const here = jobs.filter((job) => ids.has(job.id));
  const visa = visaFor(here, readLocation());
  return visa && { ...visa, answer: visa.needs ? await checkSponsor(company.name, visa.country, legalNames(company.name, here.map(({ read }) => read), callbackRoot()), callbackRoot()) : null };
}

const nameIn = (req: Request) => (new URL(req.url).searchParams.get("company") ?? "").trim().slice(0, 200);

/** What the public list says about the employer of one job. */
async function knownFor(id: string): Promise<Sponsor> {
  const [{ sponsorOf }, jobs] = await Promise.all([sponsor(), readJobs()]);
  const job = jobs.find((entry) => entry.ids.includes(id));
  return job ? sponsorOf(job, readLocation(), callbackRoot()) : null;
}

/** Whether a job at this company is in a country they may need a visa for, and what the public list says about the company. With `job`, only what it says about that job's employer. */
export async function GET(req: Request) {
  const [name, job] = [nameIn(req), new URL(req.url).searchParams.get("job")];
  if (job) return NextResponse.json({ sponsor: await knownFor(job) });
  return name ? NextResponse.json({ visa: await visaAt(name) }) : no("Say which company.");
}

/** Keep how they may work in one country: the one a company's job is in, or one already on the You page. Or, with `ends`, the last day of their permit where they live. */
export async function PUT(req: Request) {
  const [body, company] = [await readJsonObject<{ country?: unknown; right?: unknown; ends?: unknown }>(req), nameIn(req)];
  const search = await readPortals(); // the forms follow what is saved here, and with a search I cannot read that would stop halfway
  if (search && "error" in search) return no(search.error, 409);
  if (typeof body?.ends === "string") return body.ends && !isDay(body.ends) ? no("I need the whole day: day, month and year.") : NextResponse.json({ visas: await savePermitEnd(body.ends) });
  const known = [...(await readVisas()).map((row) => row.name), company && (await visaAt(company))?.name];
  if (!RIGHTS.some(({ id }) => id === body?.right) || typeof body?.country !== "string" || !known.includes(body.country)) return no("There is nothing to answer here.");
  const visas = await saveVisa(body.country, body.right as string);
  return NextResponse.json({ visas, visa: company ? await visaAt(company) : null });
}
