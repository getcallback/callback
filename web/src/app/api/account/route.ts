import { execFile, spawn, type ChildProcess } from "node:child_process";
import { NextResponse } from "next/server";
import { accountModule, findClaude, keepClaude, signedInAs } from "@/lib/agent/claude-account";
import { agent, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { limitsHere, readPlanUsage } from "@/lib/claude-plan-usage.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Limits = { rows: { label: string; percent: number; resets: string | null }[] } | null;

const CACHE_MS = 5 * 60_000;
let cache: { at: number; key: string; body: Awaited<ReturnType<typeof look>> } | null = null;

async function look(env: NodeJS.ProcessEnv): Promise<{ installed: boolean; old?: boolean; email: string | null; limits: Limits; /** Their plan includes it. */ fable?: boolean }> {
  const bin = await findClaude();
  if (!bin) return { installed: false, email: null, limits: null as Limits };
  if (await (await accountModule()).isOld(callbackRoot())) return { installed: true, old: true, email: null, limits: null as Limits };
  const email = await signedInAs(bin, env);
  const [limits, fable] = email ? await Promise.all([readPlanUsage({ candidates: [bin], env }) as Promise<Limits>, (await accountModule()).planHasFable(callbackRoot())]) : [null, false];
  const { backWords } = await agent<{ backWords(resets: string): string }>("claude");
  return { installed: true, email, limits: limitsHere(limits, backWords), fable };
}

/** `?fresh`: a step they sit and wait for stopped, so what I remember is not asked. */
export async function GET(req?: Request) {
  const { readAccounts, claudeEnv, wasRefused, signedInAgain, byHand, fableOn } = await accountModule();
  const root = callbackRoot();
  if (wasRefused(root) && (await signedInAgain(root))) await claudeIsBack();
  const env = claudeEnv(process.env, root);
  const key = env.CLAUDE_CONFIG_DIR ?? "";
  // The answer that they have to sign in or update is not kept, so the next look sees it at once when they did. Work that had to stop for Claude since then knows better too.
  const { at = 0 } = cache ?? {};
  const stopped = (await work()).listWork(root).some((item) => item.status === "waiting" && Date.parse(item.endedAt ?? "") > at);
  // Not during an update: a look starts Claude Code, and Windows cannot replace a program that runs.
  const fresh = req && new URL(req.url).searchParams.has("fresh");
  if (!(installing && cache?.body.old) && (fresh || !cache?.body.email || cache.key !== key || stopped || Date.now() - at > CACHE_MS)) cache = { at: Date.now(), key, body: await look(env) };
  const { active, accounts, shown_as: shownAs } = readAccounts(root);
  // Claude Code can call a sign-in good that Claude itself no longer accepts. Only a real call finds out, and then they have to sign in again.
  const refused = cache.body.email !== null && wasRefused(root);
  keepClaude({ installed: cache.body.installed, old: cache.body.old, signedIn: Boolean(cache.body.email) && !refused });
  // It is for the first meeting only, so it goes when that is over.
  const fable = cache.body.fable && !refused && !(await agent<{ isSettled(root: string): boolean }>("first-meeting")).isSettled(root) ? { on: fableOn(root) } : null;
  return NextResponse.json({ ...cache.body, fable, ...(refused ? { refused, email: null, limits: null } : { email: cache.body.email && (shownAs ?? cache.body.email) }), accounts: accounts.map((a) => ({ ...a, active: a.dir === active })), by_hand: byHand(await findClaude(), active) });
}

/** Another sign-in is in use, so what I know of the last one is old, and work that waited for Claude goes on. */
async function claudeIsBack() {
  cache = null;
  (await accountModule()).notRefused(callbackRoot());
  (await work()).resumeWork(callbackRoot());
}

const SIGN_IN_MS = 10 * 60_000;
let signIn: ChildProcess | null = null;

/** Claude Code's own sign-in opens in the browser and keeps what it is given. This only starts it, once at a time. */
async function startSignIn() {
  const bin = await findClaude();
  if (!bin) return NextResponse.json({ error: "Claude Code is not on this computer yet." }, { status: 409 });
  signIn?.kill();
  const { claudeEnv } = await accountModule();
  signIn = spawn(bin, ["auth", "login"], { env: claudeEnv(process.env, callbackRoot()), stdio: "ignore", timeout: SIGN_IN_MS, windowsHide: true });
  signIn.on("error", () => {});
  signIn.on("close", (code) => { if (code === 0) void claudeIsBack(); });
  return NextResponse.json({ started: true });
}

let installing: Promise<boolean> | null = null;

/** Anthropic's own installer, or what updates the copy that is here, as setup.mjs runs them. It takes about a minute, and pressing twice waits for the same one. */
async function install() {
  const { INSTALL_CLAUDE, updateClaude, byHand, claudeEnv, isOld } = await accountModule();
  const [root, bin] = [callbackRoot(), await findClaude()];
  const { admin, update } = byHand(bin, null);
  if (admin) return NextResponse.json({ error: `Only an administrator can update this copy of Claude Code. Run: ${update}` }, { status: 409 });
  const [command, args] = bin ? updateClaude(bin) : INSTALL_CLAUDE;
  installing ??= new Promise<boolean>((resolve) => {
    execFile(command, args, { env: bin ? claudeEnv(process.env, root) : process.env, timeout: 10 * 60_000, maxBuffer: 8e6, windowsHide: true }, (err, stdout, stderr) => { if (err) console.error(`${command} ${args.join(" ")}:`, err, stdout, stderr); resolve(!err); });
  }).finally(() => { installing = null; });
  if (!(await installing) || !(await findClaude())) return NextResponse.json({ error: `I could not ${bin ? "update" : "install"} Claude Code. Check your internet connection, then try again.` }, { status: 502 });
  if (await isOld(root)) return NextResponse.json({ error: "The newest version I could get is still too old. Some copies of Claude Code get a new version about a week later than others, so try again in a few days." }, { status: 502 });
  await claudeIsBack();
  return GET();
}

/** Install Claude Code or update it, sign in to it, or use another of the sign-ins the user already added. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ dir?: unknown; signIn?: unknown; install?: unknown; fable?: unknown }>(req);
  if (body?.install === true) return install();
  if (body?.signIn === true) return startSignIn();
  const { setFable, switchAccount } = await accountModule();
  if (typeof body?.fable === "boolean") {
    setFable(body.fable, callbackRoot());
    return GET();
  }
  if (typeof body?.dir !== "string" || !switchAccount(body.dir, callbackRoot())) {
    return NextResponse.json({ error: "That account is not on your list." }, { status: 400 });
  }
  await claudeIsBack();
  return GET();
}
