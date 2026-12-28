import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { findCompany, readDesk } from "@/app/api/companies/load";
import { wherePerson } from "@/lib/agent/server";
import { readUser } from "@/lib/you/server";
import { CompaniesScreen } from "@/components/companies/companies-screen";
import { toRow } from "@/components/companies/company-row";
import { placeName } from "@/lib/you/start.mjs";

type Props = { searchParams: Promise<{ company?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { company } = await searchParams;
  return { title: company?.trim() ? `${company.trim()}, Companies` : "Companies" };
}

export default async function CompaniesPage({ searchParams }: Props) {
  if (readUser() === null) redirect("/start");
  const [{ companies, jobs }, { company: name }] = await Promise.all([readDesk(), searchParams]);
  const open = name?.trim() ? await findCompany(companies, name.trim()) : null;
  const byId = new Map(jobs.map((job) => [job.id, job]));
  const all = open && !companies.includes(open) ? [...companies, open] : companies;
  return <CompaniesScreen country={placeName((await wherePerson()).country)} rows={all.map((company) => toRow(company, byId))} open={open && name ? { name: name.trim(), id: open.key } : null} />;
}
