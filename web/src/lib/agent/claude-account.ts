import "server-only";
import { execFile } from "node:child_process";
import { callbackRoot } from "@/lib/callback";
import { findBin } from "@/lib/clis";
import { agent } from "./server";

type Accounts = { active: string | null; accounts: { dir: string; email: string }[]; shown_as?: string };
type ByHand = { place: string; install: string; admin: boolean; update: string | null; signIn: string };
type AccountModule = { INSTALL_CLAUDE: [string, string[]]; updateClaude(bin: string): [string, string[]]; isOld(root: string): Promise<boolean>; byHand(bin: string | null, dir: string | null): ByHand; claudeFolders(): string[]; readAccounts(root: string): Accounts; switchAccount(dir: string, root: string): boolean; wasRefused(root: string): boolean; notRefused(root: string): void; signedInAgain(root: string): Promise<boolean>; planHasFable(root: string): Promise<boolean>; fableOn(root: string): boolean; setFable(on: boolean, root: string): void; claudeEnv(env: NodeJS.ProcessEnv, root: string): NodeJS.ProcessEnv };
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
export async function claudeReady(): Promise<{ installed: boolean; old?: boolean; signedIn: boolean; by_hand: ByHand }> {
  const [bin, { byHand, claudeEnv, isOld, readAccounts, wasRefused }] = [await findClaude(), await accountModule()];
  const by_hand = byHand(bin, readAccounts(callbackRoot()).active);
  if (!bin) return { installed: false, signedIn: false, by_hand };
  if (await isOld(callbackRoot())) return { installed: true, old: true, signedIn: false, by_hand };
  return { installed: true, by_hand, signedIn: !wasRefused(callbackRoot()) && (await signedInAs(bin, claudeEnv(process.env, callbackRoot()))) !== null };
}

export type Claude = { installed: boolean; old?: boolean; signedIn: boolean };
// A page and /api/account each get their own copy of this module, and what one of them found the other has to know.
const shared = globalThis as { callbackClaude?: Promise<Claude> };
export const keepClaude = (found: Claude) => { shared.callbackClaude = Promise.resolve(found); };

/** A page does not wait longer than this for Claude Code to say who is signed in. */
const WAIT_MS = 2_000;
/** What I know of their Claude while I make a page, so that a note about it stands there from the start. Only the first page asks. After that the menu does, through `/api/account`. */
export async function claudeNow(): Promise<Claude> {
  const look = async () => {
    const { installed, old, signedIn } = await (shared.callbackClaude ??= claudeReady());
    return { installed, old, signedIn: signedIn && !(await accountModule()).wasRefused(callbackRoot()) };
  };
  return (await Promise.race([look(), new Promise<null>((resolve) => { setTimeout(resolve, WAIT_MS, null); })])) ?? { installed: true, signedIn: true };
}
