import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { applicationIn, type CompanyDetailData } from "@/components/companies/company-row";
import { network, readLocation, readPortals, sponsor } from "@/lib/you/server";
import { companiesModule, findCompany, readDesk, readPitch, readResearch } from "./load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Jobs worth listing under a company: everything still open, and the ones already applied to. */
const SHOWN = new Set(["best", "stretch", "applied", "weak", "unread"]);

/** Whether every scan checks the board of this company, and the site that keeps me from it when it is on their list for nothing. Neither when portals.yml is missing or cannot be read. */
async function onTheirList(isIt: (entry: { name: string }) => boolean): Promise<Pick<CompanyDetailData, "watched" | "closed">> {
  const search = await readPortals();
  if (!search || "error" in search) return { watched: false, closed: null };
  const watched = search.companies.some((entry) => entry.enabled && isIt(entry));
  return { watched, closed: (!watched && search.closed.find(isIt)?.site) || null };
}

export async function GET(req: Request) {
  const name = (new URL(req.url).searchParams.get("company") ?? "").trim().slice(0, 200);
  const { companyKey } = await companiesModule();
  if (!companyKey(name)) return NextResponse.json({ error: "Say which company to open." }, { status: 400 });
  const { companies, jobs } = await readDesk();
  const company = await findCompany(companies, name);
  const ids = new Set(company.jobs);
  const here = jobs.filter((job) => ids.has(job.id));
  const [{ knownAt, othersAt }, { visaFor }] = await Promise.all([network(), sponsor()]);
  return NextResponse.json({
    company,
    jobs: here.filter((job) => SHOWN.has(job.view)).map(({ id, title, place, score, words, view }) => ({ id, title, place, score, words, view })),
    people: company.avoid ? company.people : othersAt(company, callbackRoot()),
    known: knownAt(company, callbackRoot()),
    visa: visaFor(here, readLocation()),
    passed: here.some((job) => job.view === "passed"),
    // Jobs I would not send them to, so the page can say why.
    fake: here.filter((job) => job.view === "fake").map(({ id, title }) => ({ id, title })),
    research: await readResearch(company.name),
    pitch: await readPitch(company.name),
    ...(await onTheirList((entry) => companyKey(entry.name) === company.key)),
    application: applicationIn(here),
  } satisfies CompanyDetailData);
}
