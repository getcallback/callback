import path from "node:path";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { callbackRoot } from "@/lib/callback";
import { agent, work } from "@/lib/agent/server";
import { ActivityScreen, type Morning } from "@/components/activity/activity-screen";
import { daysDone } from "@/components/activity/run-days.mjs";
import { preparesFirst, readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "Activity" };

export default async function ActivityPage() {
  if (readUser() === null && !preparesFirst()) redirect("/start");
  const root = callbackRoot();
  const { finishedByDay } = await agent<{ finishedByDay(root: string): Parameters<typeof daysDone>[0] }>("finished");
  const { readJson } = await agent<{ readJson(file: string): Morning | null }>("kits");
  const { listWork, pastWork, cannotSave } = await work();
  return <ActivityScreen loaded={listWork(root)} past={pastWork(root)} full={cannotSave(root)} runs={daysDone(finishedByDay(root))} morning={readJson(path.join(/* turbopackIgnore: true */ root, "data", "morning.json"))} loadedAt={Date.now()} />;
}
