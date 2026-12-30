import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readRows } from "@/app/api/jobs/load";
import { agent, lastLook, placeFilters, readJobs, readSigned, wherePerson } from "@/lib/agent/server";
import type { JobLinks } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readUser } from "@/lib/you/server";
import { startOf } from "@/components/job-list/job-row";
import { JobsScreen } from "@/components/job-list/jobs-screen";

type Props = { searchParams: Promise<{ job?: string; view?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { job } = await searchParams;
  const open = job && (await readJobs()).find((entry) => entry.ids.includes(job));
  return { title: open ? [open.title, open.company, "Jobs"].filter(Boolean).join(", ") : "Jobs" };
}
export const dynamic = "force-dynamic";

export default async function JobsPage({ searchParams }: Props) {
  if (readUser() === null) redirect("/start");
  const [rows, cities, { country }, looked, signed, { loadAlerts }, { linksPage }, { job, view }] = await Promise.all([readRows(), placeFilters(), wherePerson(), lastLook(), readSigned(), agent<{ loadAlerts(root: string): unknown[] }>("alert"), agent<{ linksPage(root: string): JobLinks }>("links"), searchParams]);
  // One they applied to is among their applications.
  const applied = rows.find((row) => row.view === "applied" && row.ids.includes(job ?? ""))?.application;
  if (applied || (view === "applied" && !job)) redirect(applied ? `/applications/${applied}` : "/applications");
  const { links, passed } = linksPage(callbackRoot());
  return <JobsScreen cities={cities} country={country} start={startOf(rows, job)} looked={looked} signed={signed} alerts={loadAlerts(callbackRoot()).length > 0} links={links.length + passed.length > 0 ? links.length : null} />;
}
