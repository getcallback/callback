import { toRow } from "@/components/job-list/job-row";
import { readApplications, readJobs } from "@/lib/agent/server";

/** The list of jobs, as the Jobs page shows it. */
export async function readRows() {
  const [jobs, applications] = await Promise.all([readJobs(), readApplications()]);
  const unsent = new Map(applications.filter((entry) => /^(ready|looked)$/.test(entry.stage)).map((entry) => [entry.n, entry]));
  return jobs.map((entry) => toRow(entry, unsent));
}
