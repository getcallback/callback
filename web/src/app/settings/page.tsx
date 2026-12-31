import type { Metadata } from "next";
import { connection } from "next/server";
import { SettingsScreen } from "@/components/settings/settings-screen";
import type { Schedule } from "@/components/settings/morning";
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
  const [{ schedule }, { newerVersion, HERE: here }, { loadBoardCheck }, { mailFolder }, { gmail }, signed, { copies, nextFolder, shortPath }, { installLine, TERMINAL }] = await Promise.all([
    agent<{ schedule(root: string): Schedule }>("morning"),
    agent<{ HERE: string; newerVersion(root: string): string | null }>("newest"),
    agent<{ loadBoardCheck(root: string): { broken: BrokenBoard[] } | null }>("watching"),
    agent<{ mailFolder(root: string): MailFolder }>("saved-mail"),
    agent<{ gmail(root: string): Gmail }>("gmail"),
    readSigned(),
    backup(),
    engine<{ installLine(...flags: string[]): string; TERMINAL: string }>("lib/computer"),
  ]);
  const [root, folder] = [callbackRoot(), nextFolder()];
  return (
    // Callback's own window has the name of the part in its title.
    <div className="in-data-[window=mac]:[&_header]:sr-only"><Page title="Settings">
      <SettingsScreen at={at} mail={mailFolder(root)} gmail={gmail(root)} search={await readPortals()} schedule={schedule(root)} signed={signed && chosen(signed)} broken={(loadBoardCheck(root)?.broken ?? []).map(({ name, kind, owner }) => ({ name, kind, owner }))}
        lines={{ update: installLine("--update"), back: installLine("--back"), remove: installLine("--uninstall"), place: TERMINAL }} version={here} newer={newerVersion(root)}
        copy={<Backup at={at} folder={folder} shown={shortPath(folder)} mine={shortPath(root)} copies={copies()} />} />
    </Page></div>
  );
}
