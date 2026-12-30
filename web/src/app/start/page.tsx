import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { FirstMeeting } from "@/components/start/first-meeting";
import { claudeReady } from "@/lib/agent/claude-account";
import { backup, inRoot, readOwn } from "@/lib/you/server";
import { interviews } from "@/lib/interviews/server";
import { readMeeting } from "./meeting";

export const metadata: Metadata = { title: "Start" };

const roundsOf = (all: Record<string, unknown>) => Object.entries(all as Record<string, { name: string }>).filter(([id]) => id !== "full").map(([id, { name }]) => ({ id, name }));

export default async function StartPage() {
  await connection();
  const view = await readMeeting();
  // I know them already, and what I know is under You. Today says what comes after the first application.
  if (view.moment === "settled" || ("questions" in view && view.first?.sent)) redirect("/");
  // On a new computer, with a copy from the old one: bring that back before I ask for anything.
  const copies = view.moment === "cv" && readOwn(inRoot("cv.md")) === null ? (await backup()).copies() : [];
  return <FirstMeeting initial={view} claude={view.moment === "cv" ? await claudeReady() : null} copies={copies} rounds={view.moment === "job" ? [] : roundsOf((await interviews()).ROUNDS)} />;
}
