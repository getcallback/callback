import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { TalkScreen } from "@/components/you/talk";
import { callbackRoot } from "@/lib/callback";
import { readTalk, readUser, talk } from "@/lib/you/server";

export const metadata: Metadata = { title: "A talk about your work" };

export default async function TalkPage() {
  await connection();
  if (!readUser()) redirect("/start");
  (await talk()).startTalk(callbackRoot());
  return <TalkScreen initial={await readTalk()} />;
}
