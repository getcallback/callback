import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AlertsScreen } from "@/components/job-list/alerts-screen";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { agent, readJobs, work } from "@/lib/agent/server";
import type { AgentJob, JobAlert } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "Your job alerts, Jobs" };

export default async function AlertsPage() {
  await connection();
  if (readUser() === null) redirect("/start");
  const at = new Date().toISOString();
  const [{ alertsNow }, jobs] = await Promise.all([agent<{ alertsNow(root: string, mine: AgentJob[]): JobAlert[] }>("alert"), readJobs()]);
  const reading = (await work()).listWork(callbackRoot()).filter(({ kind }) => kind === "alert");
  const alerts = typeset(alertsNow(callbackRoot(), jobs));
  return (
    // With none yet, what is said in place of them says all of this.
    <Page back={{ href: "/jobs", label: "Jobs" }} title="Your job alerts" intro={alerts.length > 0 && "I look for each job in an alert at the company itself. I never open a site that keeps software out, so those links are for you."} action={<a href="#add-job" className={buttonVariants({ variant: "secondary", size: "sm" })}>Add an alert</a>}>
      <AlertsScreen at={at} alerts={alerts.map((alert) => ({ ...alert, work: reading.find(({ subject }) => subject === alert.id) }))} />
    </Page>
  );
}
