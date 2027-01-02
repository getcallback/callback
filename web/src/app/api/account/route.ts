import { execFile, spawn, type ChildProcess } from "node:child_process";
import { NextResponse } from "next/server";
import { accountModule, findClaude, keepClaude, seen, signedInAs } from "@/lib/agent/claude-account";
import { agent, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { limitsHere, readPlanUsage } from "@/lib/claude-plan-usage.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Limits = { rows: { label: string; percent: number; resets: string | null }[] } | null;

const CACHE_MS = 5 * 60_000;
let cache: { at: number; key: string; body: Awaited<ReturnType<typeof look>> } | null = null;

async function look(env: NodeJS.ProcessEnv): Promise<{ installed: boolean; old?: boolean; who: Awaited<ReturnType<typeof signedInAs>>; limits: Limits; /** Their plan includes it. */ fable?: boolean }> {
  const bin = await findClaude();
  if (!bin) return { installed: false, who: null, limits: null as Limits };
  if (await (await accountModule()).isOld(callbackRoot())) return { installed: true, old: true, who: null, limits: null as Limits };
  const who = await signedInAs(bin, env);
  const [limits, fable] = who && !who.free ? await Promise.all([readPlanUsage({ candidates: [bin], env }) as Promise<Limits>, (await accountModule()).planHasFable(callbackRoot())]) : [null, false];
  const { backWords } = await agent<{ backWords(resets: string): string }>("claude");
  return { installed: true, who, limits: limitsHere(limits, backWords), fable };
}

/** How much of their plan my own work leaves to them. */
const planLeft = () => agent<{ shareOn(root: string): boolean; setShare(on: boolean, root: string): void; goOnAnyway(root: string): void }>("plan-left");

/** `?fresh`: a step they sit and wait for stopped, so what I remember is not asked. */
export async function GET(req?: Request) {
  const { readAccounts, claudeEnv, wasRefused, signedInAgain, byHand, fableOn } = await accountModule();
  const root = callbackRoot();
  if (wasRefused(root) && (await signedInAgain(root))) await claudeIsBack();
  await useAnother();
  const env = claudeEnv(process.env, root);
  const key = env.CLAUDE_CONFIG_DIR ?? "";
  // The answer that they have to sign in or update is not kept, so the next look sees it at once when they did. Work that had to stop for Claude since then knows better too.
  const { at = 0 } = cache ?? {};
  const stopped = (await work()).listWork(root).some((item) => item.status === "waiting" && Date.parse(item.endedAt ?? "") > at);
  // Not during an update: a look starts Claude Code, and Windows cannot replace a program that runs.
  const fresh = req && new URL(req.url).searchParams.has("fresh");
  if (!(installing && cache?.body.old) && (fresh || !cache?.body.who || cache.key !== key || stopped || Date.now() - at > CACHE_MS)) cache = { at: Date.now(), key, body: await look(env) };
  const { active, accounts } = readAccounts(root);
  // Claude Code can call a sign-in good that Claude itself no longer accepts. Only a real call finds out, and then they have to sign in again.
  const { who, ...body } = cache.body;
  const now = await seen(who);
  keepClaude({ installed: body.installed, old: body.old, signedIn: now.email !== null });
  // It is for the first meeting only, so it goes when that is over.
  const fable = body.fable && now.email && !(await agent<{ isSettled(root: string): boolean }>("first-meeting")).isSettled(root) ? { on: fableOn(root) } : null;
  const [{ shareOn }, { callsToday }, { newsOfVersion }] = await Promise.all([planLeft(), agent<{ callsToday(root: string): { all: number; jobs: number } }>("claude-calls"), agent<{ newsOfVersion(root: string): string | null }>("newest")]);
  return NextResponse.json({ ...body, ...now, newer: newsOfVersion(root), fable, share: { on: shareOn(root) }, today: callsToday(root), limits: now.email && body.limits, accounts: accounts.map((a) => ({ ...a, active: a.dir === active })), by_hand: byHand(await findClaude(), active) });
}

/** Another sign-in is in use, so what I know of the last one is old, and work that waited for Claude goes on. */
async function claudeIsBack() {
  cache = null;
  (await accountModule()).notRefused(callbackRoot());
  (await work()).resumeWork(callbackRoot());
}

const SIGN_IN_MS = 10 * 60_000;
let signIn: ChildProcess | null = null;
/** One more sign-in that they are at, in a folder of its own, and who was in use before it. */
let another: { dir: string; before: string | null; until: number } | null = null;

/** Once somebody is signed in there, by the button or by hand, I use that one. The same account again changes nothing. */
async function useAnother() {
  const [bin, adds] = [await findClaude(), another];
  if (!bin || !adds) return;
  if (Date.now() > adds.until) { another = null; return; }
  const { addAccount, claudeEnv } = await accountModule();
  const who = await signedInAs(bin, { ...claudeEnv(process.env, callbackRoot()), CLAUDE_CONFIG_DIR: adds.dir });
  if (!who || who.email === adds.before || another !== adds) return;
  another = null;
  addAccount(adds.dir, who.email, adds.before, callbackRoot());
  await claudeIsBack();
}

/** Claude Code's own sign-in opens in the browser and keeps what it is given. This only starts it, once at a time. `beside`: for another account, and the one in use stays signed in. */
async function startSignIn(beside: boolean) {
  const bin = await findClaude();
  if (!bin) return NextResponse.json({ error: "Claude Code is not on this computer yet." }, { status: 409 });
  signIn?.kill();
  const { byHand, claudeEnv, readAccounts, roomForAnother } = await accountModule();
  const env = claudeEnv(process.env, callbackRoot());
  const dir = beside ? another?.dir ?? roomForAnother() : null;
  another = dir ? { dir, before: (await signedInAs(bin, env))?.email ?? null, until: Date.now() + SIGN_IN_MS } : null;
  signIn = spawn(bin, ["auth", "login"], { env: dir ? { ...env, CLAUDE_CONFIG_DIR: dir } : env, stdio: "ignore", timeout: SIGN_IN_MS, windowsHide: true });
  signIn.on("error", () => {});
  signIn.on("close", (code) => { if (code === 0) void (dir ? useAnother() : claudeIsBack()); });
  return NextResponse.json({ started: true, by_hand: byHand(bin, dir ?? readAccounts(callbackRoot()).active).signIn });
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
  const body = await readJsonObject<{ dir?: unknown; signIn?: unknown; /** Another account, beside the one in use. */ another?: unknown; /** The account of their work is all right. */ fine?: unknown; install?: unknown; fable?: unknown; share?: unknown; anyway?: unknown }>(req);
  if (body?.install === true) return install();
  if (body?.signIn === true) return startSignIn(body.another === true);
  const { claudeEnv, sayFine, setFable, switchAccount } = await accountModule();
  if (body?.fine === true) {
    const [bin, root] = [await findClaude(), callbackRoot()];
    const who = bin && (await signedInAs(bin, claudeEnv(process.env, root)));
    if (who) sayFine(who.email, root);
    return GET();
  }
  if (typeof body?.fable === "boolean") {
    setFable(body.fable, callbackRoot());
    return GET();
  }
  if (typeof body?.share === "boolean" || body?.anyway === true) {
    const { setShare, goOnAnyway } = await planLeft();
    if (typeof body.share === "boolean") setShare(body.share, callbackRoot());
    else goOnAnyway(callbackRoot());
    if (body.share !== true) (await work()).resumeWork(callbackRoot());
    return GET();
  }
  if (typeof body?.dir !== "string" || !switchAccount(body.dir, callbackRoot())) {
    return NextResponse.json({ error: "That account is not on your list." }, { status: 400 });
  }
  await claudeIsBack();
  return GET();
}
