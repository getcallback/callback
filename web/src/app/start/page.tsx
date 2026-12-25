import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { FirstMeeting } from "@/components/start/first-meeting";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { claudeReady } from "@/lib/agent/claude-account";
import { backup, inRoot, readOwn } from "@/lib/you/server";
import { readMeeting } from "./meeting";

export const metadata: Metadata = { title: "Start" };

export default async function StartPage() {
  await connection();
  const view = await readMeeting();
  if (view.moment !== "settled") {
    // On a new computer, with a copy from the old one: bring that back before I ask for anything.
    const copies = view.moment === "cv" && readOwn(inRoot("cv.md")) === null ? (await backup()).copies() : [];
    return <FirstMeeting initial={view} claude={view.moment === "cv" ? await claudeReady() : null} copies={copies} />;
  }
  return (
    <Page title="You are already set up">
      <p className="max-w-reading">I have your CV and I know what you want. To change any of it, go to the You page.</p>
      <div className="mt-6"><Link href="/you" className={buttonVariants()}>Open You</Link></div>
    </Page>
  );
}
