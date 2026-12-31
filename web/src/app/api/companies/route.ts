import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { applicationIn, type CompanyDetailData } from "@/components/companies/company-row";
import { network, readLocation, readPortals, sponsor } from "@/lib/you/server";
import { agent, didOf, kits } from "@/lib/agent/server";
import type { DidFirst, Kit, Person } from "@/lib/agent/types";
import { readJsonObject } from "@/lib/json-body";
import { companiesModule, findCompany, readDesk, readPitch, readResearch } from "./load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Jobs worth listing under a company: everything still open, and the ones already applied to. */
const SHOWN = new Set(["best", "stretch", "applied", "weak", "unread"]);

/** Whether every scan checks the board of this company, the site that keeps me from it when it is on their list for nothing, and its own jobs page when I know that I do not check it. Only that page when portals.yml is missing or cannot be read. */
async function onTheirList(isIt: (entry: { name: string }) => boolean): Promise<Pick<CompanyDetailData, "watched" | "closed" | "unchecked">> {
  const [search, { loadUnchecked }] = await Promise.all([readPortals(), agent<{ loadUnchecked(): (NonNullable<CompanyDetailData["unchecked"]> & { name: string })[] }>("employers")]);
  const unchecked = loadUnchecked().find(isIt) ?? null;
  if (!search || "error" in search) return { watched: false, closed: null, unchecked };
  const watched = search.companies.some((entry) => entry.enabled && isIt(entry));
  return { watched, closed: (!watched && search.closed.find(isIt)?.site) || null, unchecked };
}

export async function GET(req: Request) {
  const name = (new URL(req.url).searchParams.get("company") ?? "").trim().slice(0, 200);
  const { companyKey } = await companiesModule();
  if (!companyKey(name)) return NextResponse.json({ error: "Say which company to open." }, { status: 400 });
  const { companies, jobs } = await readDesk();
  const company = await findCompany(companies, name);
  const ids = new Set(company.jobs);
  const here = jobs.filter((job) => ids.has(job.id));
  const application = applicationIn(here);
  const [{ knownAt, othersAt }, { visaFor }, { loadKit }, { asTheyWrote }, { invitations }] = await Promise.all([network(), sponsor(), kits(), agent<{ asTheyWrote(people: Person[], kit: Kit | null): Person[] }>("reply"), agent<{ invitations(kit: Kit | null): object[] }>("timeline")]);
  const kit = application ? loadKit(application, callbackRoot()) : null;
  return NextResponse.json({
    company,
    jobs: here.filter((job) => SHOWN.has(job.view)).map(({ id, title, place, score, words, view }) => ({ id, title, place, score, words, view })),
    people: asTheyWrote(company.avoid ? company.people : othersAt(company, callbackRoot()), kit),
    known: knownAt(company, callbackRoot()),
    visa: visaFor(here, readLocation()),
    passed: here.some((job) => job.view === "passed"),
    // Jobs I would not send them to, so the page can say why.
    fake: here.filter((job) => job.view === "fake").map(({ id, title }) => ({ id, title })),
    research: await readResearch(company.name),
    pitch: await readPitch(company.name),
    ...(await onTheirList((entry) => companyKey(entry.name) === company.key)),
    application, invited: invitations(kit).length > 0,
  } satisfies CompanyDetailData);
}

/** What they did before they send the note that proposes a job, or null to take it back. */
export async function PATCH(req: Request) {
  const body = await readJsonObject<{ company?: unknown; did_first?: unknown }>(req);
  const pitch = typeof body?.company === "string" ? await readPitch(body.company) : null;
  if (!pitch || body?.did_first === undefined) return NextResponse.json({ error: "There is no note to this company any more." }, { status: 404 });
  const { did, error } = await didOf(body.did_first, pitch.try_first?.what);
  if (error) return NextResponse.json({ error }, { status: 400 });
  (await agent<{ didBefore(company: string, did: DidFirst | null, root: string): unknown }>("pitch")).didBefore(body.company as string, did ?? null, callbackRoot());
  return NextResponse.json({ ok: true });
}
