import type { Metadata } from "next";
import { connection } from "next/server";
import { SettingsScreen } from "@/components/settings/settings-screen";
import type { Schedule } from "@/components/settings/morning";
import { Page } from "@/components/ui/page";
import { agent, readSigned } from "@/lib/agent/server";
import type { BrokenBoard } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readPortals } from "@/lib/you/server";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await connection();
  const [{ schedule }, { loadBoardCheck }, signed] = await Promise.all([
    agent<{ schedule(root: string): Schedule }>("morning"),
    agent<{ loadBoardCheck(root: string): { broken: BrokenBoard[] } | null }>("watching"),
    readSigned(),
  ]);
  const root = callbackRoot();
  return (
    <Page title="Settings">
      <SettingsScreen search={await readPortals()} schedule={schedule(root)} signed={signed?.company ?? null} broken={(loadBoardCheck(root)?.broken ?? []).map(({ name, kind, owner }) => ({ name, kind, owner }))} />
    </Page>
  );
}
