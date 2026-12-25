import "server-only";
import { execFile } from "node:child_process";
import { callbackRoot } from "@/lib/callback";
import { findBin } from "@/lib/clis";
import { agent } from "./server";

type Accounts = { active: string | null; accounts: { dir: string; email: string }[]; shown_as?: string };
type AccountModule = { INSTALL_CLAUDE: [string, string[]]; claudeFolders(): string[]; readAccounts(root: string): Accounts; switchAccount(dir: string, root: string): boolean; wasRefused(root: string): boolean; notRefused(root: string): void; signedInAgain(root: string): Promise<boolean>; claudeEnv(env: NodeJS.ProcessEnv, root: string): NodeJS.ProcessEnv };
export const accountModule = () => agent<AccountModule>("account");

/** The user's `claude` program, wherever the agent would find it too, or null. */
export const findClaude = async () => findBin("claude", (await accountModule()).claudeFolders());

/** The email Claude Code is signed in with, or null. */
export function signedInAs(bin: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(bin, ["auth", "status", "--json"], { env, timeout: 15_000, windowsHide: true }, (_err, stdout) => {
      try {
        const status = JSON.parse(stdout) as { loggedIn?: boolean; email?: string };
        resolve(status.loggedIn ? status.email ?? "Signed in" : null);
      } catch {
        resolve(null);
      }
    });
  });
}

/** What still has to be done before Claude can be asked anything. */
export async function claudeReady(): Promise<{ installed: boolean; signedIn: boolean }> {
  const bin = await findClaude();
  if (!bin) return { installed: false, signedIn: false };
  const { claudeEnv, wasRefused } = await accountModule();
  return { installed: true, signedIn: !wasRefused(callbackRoot()) && (await signedInAs(bin, claudeEnv(process.env, callbackRoot()))) !== null };
}
