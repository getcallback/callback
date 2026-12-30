import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CallScreen, type OnTheCall } from "@/components/applications/call-screen";
import { agent, readApplications } from "@/lib/agent/server";
import type { Application } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { preparesFirst, readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "A recruiter is calling" };

/** What to say while a recruiter is on the phone. `?n=` is the application it is about, when they come from its page. */
export default async function CallPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  if (readUser() === null && !preparesFirst()) redirect("/start");
  const [applications, { n }, { onTheCall }] = await Promise.all([readApplications(), searchParams, agent<{ onTheCall(applications: Application[], root: string): OnTheCall }>("call")]);
  return <CallScreen key={n} {...typeset(onTheCall(applications, callbackRoot()))} about={n ?? null} />;
}
