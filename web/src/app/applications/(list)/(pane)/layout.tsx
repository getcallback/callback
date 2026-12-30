import { redirect } from "next/navigation";
import { ApplicationsScreen, type SentList } from "@/components/applications/applications-screen";
import { agent, readApplications, work } from "@/lib/agent/server";
import type { Application, Weighed } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { preparesFirst, readUser } from "@/lib/you/server";

/** The list stays where it is while they go from one application to the next. */
export default async function ApplicationsLayout({ children }: { children: React.ReactNode }) {
  // Someone new starts with the first meeting. There is nothing to show them here before it.
  if (readUser() === null && !preparesFirst()) redirect("/start");
  const root = callbackRoot();
  const applications = await readApplications();
  const { weighed } = await agent<{ weighed(applications: Application[], root: string): Weighed | null }>("weigh");
  const { sentList } = await agent<{ sentList(applications: Application[], root: string): SentList | null }>("stuck");
  const { byToday } = await agent<{ byToday(applications: Application[], root: string): Application[] }>("today");
  const preparing = (await work()).listWork(root).filter(({ kind, status, stopped }) => kind === "prepare" && status !== "done" && !stopped);
  return <ApplicationsScreen applications={byToday(applications, root)} weighed={typeset(weighed(applications, root))?.said ?? null} office={sentList(applications, root)} preparing={preparing.map(({ subject, status, label, error }) => ({ job: subject, status, error, company: label.replace(/: application$/, "") }))}>{children}</ApplicationsScreen>;
}
