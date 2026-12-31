import "server-only";
import { cache as oncePerPage } from "react";
import { callbackRoot } from "@/lib/callback";
import { agent, engine, readJobs } from "@/lib/agent/server";
import type { AgentJob, Person } from "@/lib/agent/types";
import type { Known } from "@/lib/you/types";
import type { CompanyRecord, Pitch, Research } from "@/components/companies/company-row";

type CompaniesModule = {
  loadCompanies(jobs: AgentJob[], root: string): CompanyRecord[];
  companyKey(name: string): string;
  companyNamed(companies: CompanyRecord[], name: string): CompanyRecord | undefined;
  emptyCompany(name: string): CompanyRecord;
  markAvoided(companies: CompanyRecord[], root: string): Promise<CompanyRecord[]>;
  avoidCompany(name: string, root: string): Promise<boolean>;
  stopAvoiding(name: string, root: string): Promise<boolean>;
  boardHint(url: string): { slug?: string; workday?: string };
};

export const companiesModule = () => agent<CompaniesModule>("companies");

/** The name of the site when its rules keep software out, or false. */
export const refusesSoftware = async (url: string) => (await engine<{ refusesSoftware(url: string): string | false }>("lib/refused")).refusesSoftware(url);
/** The hiring systems I may look for a company's board on. */
export const openSystems = async () => (await agent<{ openSystems(): string }>("watching")).openSystems();

// A page with several employers on it, such as the follow-ups, asks for each of them.
export const readDesk = oncePerPage(async (): Promise<{ companies: CompanyRecord[]; jobs: AgentJob[] }> => {
  const jobs = await readJobs();
  const { loadCompanies, markAvoided } = await companiesModule();
  return { jobs, companies: await markAvoided(loadCompanies(jobs, callbackRoot()), callbackRoot()) };
});

/** The company of that name, or an empty one, so any employer can be looked up. */
export async function findCompany(companies: CompanyRecord[], name: string): Promise<CompanyRecord> {
  const { companyNamed, emptyCompany } = await companiesModule();
  return companyNamed(companies, name) ?? emptyCompany(name);
}

/** The people at an employer, those the user knows there, and whether it is a client of the one they work for now. */
export async function readEmployer(name: string): Promise<{ client: CompanyRecord["client"]; people: Person[]; known: Known[] }> {
  const [company, { knownAt }] = await Promise.all([readDesk().then(({ companies }) => findCompany(companies, name)), agent<{ knownAt(company: CompanyRecord, root: string): Known[] }>("network")]);
  return { client: company.client, people: company.people, known: knownAt(company, callbackRoot()) };
}

export async function readResearch(company: string): Promise<Research | null> {
  return (await agent<{ loadResearch(company: string, root: string): Research | null }>("research")).loadResearch(company, callbackRoot());
}

export async function readPitch(company: string): Promise<Pitch | null> {
  return (await agent<{ loadPitch(company: string, root: string): Pitch | null }>("pitch")).loadPitch(company, callbackRoot());
}
