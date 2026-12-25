import { toRow } from "@/components/job-list/job-row";
import { readApplications, readJobs } from "@/lib/agent/server";

/** The list of jobs, as the Jobs page shows it. */
export async function readRows() {
  const [jobs, applications] = await Promise.all([readJobs(), readApplications()]);
  const ready = new Set(applications.filter((entry) => entry.stage === "ready").map((entry) => entry.n));
  return jobs.map((entry) => toRow(entry, ready));
}
