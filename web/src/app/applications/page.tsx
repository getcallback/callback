import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApplicationsScreen, type SentList } from "@/components/applications/applications-screen";
import { agent, readApplications, work } from "@/lib/agent/server";
import type { Application, Weighed } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "Applications" };

export default async function ApplicationsPage({ searchParams }: { searchParams: Promise<{ wrote?: string }> }) {
  // Someone new starts with the first meeting. There is nothing to show them here before it.
  if (readUser() === null) redirect("/start");
  const [applications, { wrote }] = await Promise.all([readApplications(), searchParams]);
  const { weighed } = await agent<{ weighed(applications: Application[], root: string): Weighed | null }>("weigh");
  const { sentList } = await agent<{ sentList(applications: Application[], root: string): SentList | null }>("stuck");
  const { byToday } = await agent<{ byToday(applications: Application[], root: string): Application[] }>("today");
  const preparing = (await work()).listWork(callbackRoot()).filter(({ kind, status, stopped }) => kind === "prepare" && status !== "done" && !stopped);
  return <ApplicationsScreen applications={byToday(applications, callbackRoot())} weighed={typeset(weighed(applications, callbackRoot()))} wrote={wrote !== undefined} office={sentList(applications, callbackRoot())} preparing={preparing.map(({ subject, status, label }) => ({ job: subject, status, company: label.replace(/: application$/, "") }))} />;
}
