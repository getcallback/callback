import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { SettingsScreen } from "@/components/settings/settings-screen";
import type { Schedule } from "@/components/settings/morning";
import type { Came } from "@/components/settings/update";
import { Page } from "@/components/ui/page";
import { Backup } from "@/components/you/backup";
import { agent, engine, readSigned } from "@/lib/agent/server";
import { chosen } from "@/lib/applications.mjs";
import type { BrokenBoard, Gmail, MailFolder } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { backup, readPortals } from "@/lib/you/server";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await connection();
  const at = new Date().toISOString();
  const [{ schedule }, { areRefused }, { newerVersion, HERE: here }, { loadBoardCheck }, { mailFolder }, { gmail }, signed, { copies, lastCopy, nextFolder, shortPath, weeklyCopies, weeklyFolder }, { installLine, TERMINAL }, { canUpdate, versionBefore, whatCame }] = await Promise.all([
    agent<{ schedule(root: string): Schedule }>("morning"),
    agent<{ areRefused(root: string): Promise<boolean> }>("alerts"),
    agent<{ HERE: string; newerVersion(root: string): string | null }>("newest"),
    agent<{ loadBoardCheck(root: string): { broken: BrokenBoard[] } | null }>("watching"),
    agent<{ mailFolder(root: string): MailFolder }>("saved-mail"),
    agent<{ gmail(root: string): Gmail }>("gmail"),
    readSigned(),
    backup(),
    engine<{ installLine(...flags: string[]): string; TERMINAL: string }>("lib/computer"),
    agent<{ canUpdate(host: string | null): boolean; versionBefore(): string | null; whatCame(): Came | null }>("update"),
  ]);
  const [root, folder, button] = [callbackRoot(), nextFolder(), canUpdate((await headers()).get("host"))];
  const { made: [week], failed } = weeklyCopies(root);
  return (
    // Callback's own window has the name of the part in its title.
    <div className="in-data-[window=mac]:[&_header]:sr-only"><Page title="Settings">
      <SettingsScreen at={at} mail={mailFolder(root)} gmail={gmail(root)} search={await readPortals()} schedule={schedule(root)} refused={await areRefused(root)} signed={signed && chosen(signed)} broken={(loadBoardCheck(root)?.broken ?? []).map(({ name, kind, owner }) => ({ name, kind, owner }))}
        lines={{ update: installLine("--update"), back: installLine("--back"), remove: installLine("--uninstall"), place: TERMINAL }} version={here} newer={newerVersion(root)} button={button} before={button ? versionBefore() : null} came={whatCame()}
        copy={<Backup at={at} folder={folder} shown={shortPath(folder)} mine={shortPath(root)} copies={copies()} weekly={{ shown: shortPath(weeklyFolder()), at: week?.at ?? null, failed: failed && failed.at > (lastCopy(root) ?? "") ? failed.why : null }} />} />
    </Page></div>
  );
}
