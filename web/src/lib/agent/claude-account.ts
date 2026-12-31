import "server-only";
import { execFile } from "node:child_process";
import { callbackRoot } from "@/lib/callback";
import { findBin } from "@/lib/clis";
import { agent } from "./server";

type Accounts = { active: string | null; accounts: { dir: string; email: string }[]; fine: string[]; shown_as?: string };
type Who = { email: string; /** A plan without Claude Code. */ free: boolean; /** It looks like the account of an employer or a team. */ work: boolean };
type ByHand = { place: string; install: string; admin: boolean; update: string | null; signIn: string };
type AccountModule = { INSTALL_CLAUDE: [string, string[]]; updateClaude(bin: string): [string, string[]]; isOld(root: string): Promise<boolean>; byHand(bin: string | null, dir: string | null): ByHand; claudeFolders(): string[]; readAccounts(root: string): Accounts; switchAccount(dir: string, root: string): boolean; sayFine(email: string, root: string): void; roomForAnother(): string | null; addAccount(dir: string, email: string, before: string | null, root: string): void; whoIn(status: object): Who | null; wasRefused(root: string): boolean; lacksPlan(root: string): boolean; notRefused(root: string): void; signedInAgain(root: string): Promise<boolean>; planHasFable(root: string): Promise<boolean>; fableOn(root: string): boolean; setFable(on: boolean, root: string): void; claudeEnv(env: NodeJS.ProcessEnv, root: string): NodeJS.ProcessEnv };
export const accountModule = () => agent<AccountModule>("account");

/** The user's `claude` program, wherever the agent would find it too, or null. */
export const findClaude = async () => findBin("claude", (await accountModule()).claudeFolders());

/** Who Claude Code is signed in as, or null. */
export async function signedInAs(bin: string, env: NodeJS.ProcessEnv): Promise<Who | null> {
  const { whoIn } = await accountModule();
  return new Promise((resolve) => {
    execFile(bin, ["auth", "status", "--json"], { env, timeout: 15_000, windowsHide: true }, (_err, stdout) => {
      try {
        resolve(whoIn(JSON.parse(stdout) as object));
      } catch {
        resolve(null);
      }
    });
  });
}

/** Whether I can use that sign-in, as the screens show it. `email` is null when they have to do something first. */
export type Seen = { email: string | null; /** Claude turned a saved sign-in away. */ refused?: boolean; /** The address whose plan has no Claude Code in it. */ no_plan?: string; /** It looks like their employer's, and they have not said yet that it is fine. */ work?: boolean };
export async function seen(who: Who | null): Promise<Seen> {
  const { lacksPlan, readAccounts, wasRefused } = await accountModule();
  const { fine, shown_as } = readAccounts(callbackRoot());
  if (!who) return { email: null };
  const [email, refused] = [shown_as ?? who.email, wasRefused(callbackRoot())];
  if (who.free || lacksPlan(callbackRoot())) return { email: null, no_plan: email };
  return refused ? { email: null, refused } : { email, work: who.work && !shown_as && !fine.includes(who.email) };
}

/** What still has to be done before Claude can be asked anything. */
export async function claudeReady(): Promise<Seen & { installed: boolean; old?: boolean; signedIn: boolean; by_hand: ByHand }> {
  const [bin, { byHand, claudeEnv, isOld, readAccounts }] = [await findClaude(), await accountModule()];
  const by_hand = byHand(bin, readAccounts(callbackRoot()).active);
  if (!bin) return { installed: false, email: null, signedIn: false, by_hand };
  if (await isOld(callbackRoot())) return { installed: true, old: true, email: null, signedIn: false, by_hand };
  const now = await seen(await signedInAs(bin, claudeEnv(process.env, callbackRoot())));
  return { installed: true, by_hand, ...now, signedIn: now.email !== null };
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
