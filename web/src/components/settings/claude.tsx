"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { AsWide, Press } from "@/components/ui/press";
import { Skeleton } from "@/components/ui/skeleton";
import { refresh, useWork } from "@/components/job-list/use-work";
import { askAccount, useAccount } from "@/components/shell/use-account";
import { send } from "@/components/you/post";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy";
import { askWhileSeen } from "@/lib/once.mjs";
import { isPaused } from "@/lib/when-back.mjs";

export type Account = { installed: boolean; /** Claude Code has to be updated first. Nobody is asked who is signed in then. */ old?: boolean; email: string | null; /** Claude turned a saved sign-in away. */ refused?: boolean; /** The address whose plan has no Claude Code in it. */ no_plan?: string; /** It looks like their employer's, and they have not said yet that it is fine. */ work?: boolean; limits: { rows: { label: string; percent: number; resets: string | null }[] } | null; /** Whether Fable leads the first meeting. Null when their plan does not include it, or the meeting is over. */ fable?: { on: boolean } | null; /** Whether my own work leaves the last 30% of their plan to them. */ share?: { on: boolean }; /** How often I asked Claude today, and how many of those were to read jobs. */ today?: { all: number; jobs: number }; accounts: { dir: string; email: string; active: boolean }[]; /** What to type, and where, when a button fails. */ by_hand: { place: string; install: string; /** No button can update it, so they type `update`. */ admin: boolean; update: string | null; signIn: string } };

/** Asked before anybody pays. The figure is from Anthropic's own page, 28 December 2026. It is also in README.md, docs/INSTALL.md and site/index.html: change all of them together. */
const Price = () => <>The cheapest, Claude Pro, costs 20 dollars a month before tax. <a href="https://claude.com/pricing" target="_blank" rel="noreferrer" className="link">See the prices</a></>;

/** A command to run by hand, with a button that copies it. */
export function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = async () => { const wrong = await copyText(children); setProblem(wrong); setCopied(!wrong); };
  return <>
    <div className="flex items-center gap-3 rounded-xl bg-fill py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 break-words py-2 text-sm">{children}</code>
      <Button variant="ghost" onClick={copy}><AsWide most="Copied">{copied ? "Copied" : "Copy"}</AsWide><span className="sr-only">: {children}</span></Button>
    </div>
    {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
  </>;
}

/** Claude's own page, opened in their browser. `another`: for one more account, and the one in use stays signed in. `typed`: once it is open, what to run by hand if it is not. */
function useSignIn(place: string, another = false) {
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async () => {
    const { data, error } = await send<{ by_hand: string }>("/api/account", { signIn: true, another });
    setProblem(error);
    setTyped(data?.by_hand ?? null);
  };
  return { start, typed, waiting: <>
    {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
    {typed && (
      <div className="space-y-3 text-sm text-quiet">
        <p data-said>Claude&rsquo;s own page is open in your browser. Sign in there{another && " with the other account"}, and I continue by myself. If no page opened, run this in {place}:</p>
        <Command>{typed}</Command>
      </div>
    )}
  </> };
}

/** One more account beside the one in use, which stays signed in where it is. `children`: what stands before the button, in one line with it. */
export function UseAnother({ place, onCheck, className, children }: { place: string; onCheck: () => Promise<unknown>; className?: string; children?: React.ReactNode }) {
  const { start, typed, waiting } = useSignIn(place, true);
  useEffect(() => (typed ? askWhileSeen(onCheck, 3_000) : undefined), [typed, onCheck]);
  const words = typed ? "Open the page again" : "Use another account";
  return (
    <div className={cn("space-y-3", className)}>
      {children ? <p className="text-pretty text-sm text-quiet">{children} <Press type="button" className="link finger:min-h-11" onClick={start}>{words}</Press></p> : <Button variant="secondary" onClick={start}>{words}</Button>}
      {waiting}
    </div>
  );
}

/** Asked once before their CV goes there. */
export function WorkAccount({ email, place, onCheck, onFine }: { email: string; place: string; onCheck: () => Promise<unknown>; onFine: (account: Account) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fine = async () => {
    setBusy(true);
    const { data, error } = await send<Account>("/api/account", { fine: true });
    setBusy(false);
    setProblem(error);
    if (data) onFine(data);
  };
  return (
    <div className="space-y-4">
      <p>You are signed in as <strong className="[overflow-wrap:anywhere]">{email}</strong>. Is that all right for your job search? Your CV and all that I write go through this account, and whoever looks after it at your work may be able to read them.</p>
      <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={fine}>Yes, use it</Button><UseAnother place={place} onCheck={onCheck} /></div>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
    </div>
  );
}

/** The way back to Claude: getting Claude Code or a newer one, signing in when nobody is, or another of their accounts when they have one. */

/** My own work waits, so that the rest of their plan stays theirs. They can let it go on for this time. */
function GoOnAnyway() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const goOn = async () => {
    setBusy(true);
    const { error } = await send("/api/account", { anyway: true });
    setProblem(error);
    if (!error) await new Promise((done) => setTimeout(done, 2_000)).then(refresh); // the worker takes a moment to begin
    setBusy(false);
  };
  return <>{problem && <span role="alert" className="text-sm font-medium text-problem">{problem}</span>}<Button size="sm" variant="secondary" disabled={busy} onClick={goOn}>{busy ? "Going on" : "Go on anyway"}</Button></>;
}

/** The way back to Claude: getting Claude Code or a newer one, signing in when nobody is, or another of their accounts when they have one. When I only paused my own work, a word from them is enough. */
export function SwitchAccount() {
  const account = useAccount();
  const waiting = useWork().filter((item) => item.status === "waiting");
  if (waiting.length > 0 && waiting.every((item) => isPaused(item.error))) return <GoOnAnyway />;
  const way = account && (!account.installed ? "Install Claude Code" : account.old ? "Update Claude Code" : account.no_plan ? "See what is missing" : !account.email ? "Sign in" : account.accounts.some((entry) => !entry.active) && "Switch account");
  return way && <Link href="/settings#claude" className={buttonVariants({ size: "sm", variant: "secondary" })}>{way}</Link>;
}

/** Install Claude Code, update it, or sign in to it. Each is one button, with a command to run by hand only when the button fails. */
export function ClaudeSetup({ account, onCheck }: { account: Account; onCheck: () => Promise<unknown> }) {
  const [installing, setInstalling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { start, typed, waiting } = useSignIn(account.by_hand.place);
  // They install it or sign in, here or by hand, and this goes on with nothing more to press. Each look starts Claude Code, so a page that nobody sees asks nothing.
  useEffect(() => askWhileSeen(onCheck, 3_000), [onCheck]);
  const install = async () => {
    setInstalling(true);
    setProblem(null);
    const { error } = await send("/api/account", { install: true });
    setInstalling(false);
    setProblem(error);
    if (!error) void onCheck();
  };
  const active = account.accounts.find((entry) => entry.active);
  const { old } = account;
  if (old && account.by_hand.admin) return (
    <div className="space-y-4">
      <p>I read and write with Claude Code, and the one on this computer is too old for the models I use. It takes an administrator to update it, so I cannot. Run this in {account.by_hand.place}, and I continue by myself:</p>
      <Command>{account.by_hand.update!}</Command>
    </div>
  );
  if (!account.installed || old) return (
    <div className="space-y-4">
      {old ? <p>I read and write with Claude Code, and the one on this computer is too old for the models I use. Once it is updated, I continue by myself.</p>
        : <p>I read and write with Claude, the AI made by Anthropic. Its program, Claude Code, is not on this computer yet. I cost nothing, but Claude Code needs a paid Claude plan, which you pay to Anthropic. <Price /></p>}
      <Button disabled={installing} onClick={() => install()}>{`${old ? installing ? "Updating" : "Update" : installing ? "Installing" : "Install"} Claude Code`}</Button>
      <p role="status" className="text-sm text-quiet">{installing ? `This takes about a minute.${old ? "" : " Then you sign in."}` : old ? `This runs: ${account.by_hand.update}` : "This runs Anthropic’s own installer, from claude.ai. It may replace a copy that you installed with npm."}</p>
      {problem && (
        <div className="space-y-3 text-sm">
          <p role="alert" className="font-medium text-problem">{problem}</p>
          <p className="text-quiet">If it fails again, run this in {account.by_hand.place}:</p>
          <Command>{old ? account.by_hand.update! : account.by_hand.install}</Command>
        </div>
      )}
    </div>
  );
  if (account.no_plan) return (
    <div className="space-y-4">
      <p><strong className="[overflow-wrap:anywhere]">{account.no_plan}</strong> has no plan that I can use. I think with Claude Code, which is not part of the free plan, nor of a plan that has ended. You pay Anthropic for it, and I cost nothing. <Price /></p>
      <a href="https://claude.ai/upgrade" target="_blank" rel="noreferrer" className={buttonVariants()}>Choose a plan at Claude</a>
      <p>Once you have one, sign in again, and I continue where I stopped.</p>
      <Button variant="secondary" onClick={start}>{typed ? "Open the page again" : "Sign in again"}</Button>
      {waiting}
      <UseAnother place={account.by_hand.place} onCheck={onCheck}>Do you have a paid plan with another address?</UseAnother>
    </div>
  );
  return (
    <div className="space-y-4">
      <p>{active ? `${active.email} is signed out of Claude.` : account.refused ? "Claude no longer accepts the sign-in on this computer. Sign in again, and I continue where I stopped." : <>I read and write with Claude, the AI made by Anthropic, on your own plan. I cost nothing, but the plan has to be a paid one, which you pay to Anthropic. <Price /></>}</p>
      <Button onClick={start}>{typed ? "Open the page again" : "Sign in"}</Button>
      {waiting}
      {account.refused && <UseAnother place={account.by_hand.place} onCheck={onCheck}>If that does not help, look at the plan of this account. The free one does not include Claude Code. <Price />. With a paid plan on another address:</UseAnother>}
      <p className="text-pretty text-sm text-quiet">If you have an Anthropic API key and no plan, run <code className="break-words">{account.by_hand.signIn} --console</code> in {account.by_hand.place} instead. Then you pay for each use.</p>
    </div>
  );
}

/** "Current week (all models)" is the CLI's own name for a limit. */
const limitName = (label: string) => label.replace(/^Current /, "This ");

export function Claude() {
  const account = useAccount();
  const [problem, setProblem] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const ask = useCallback(() => askAccount().then(() => setProblem(null), () => setProblem("I could not ask Claude Code which account it uses.")), []);
  useEffect(() => { void ask(); }, [ask]);
  const use = async (dir: string) => {
    setSwitching(dir);
    const { data, error } = await send<Account>("/api/account", { dir });
    setSwitching(null);
    setProblem(error);
    if (data) void ask();
  };

  const turn = async (what: "fable" | "share", on: boolean) => {
    setSwitching(what);
    const { data, error } = await send<Account>("/api/account", { [what]: on });
    setSwitching(null);
    setProblem(error);
    if (data) await ask();
  };

  if (!account) return problem ? <Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => ask()}>Try again</Button>} /> : <div aria-label="Asking Claude Code"><Skeleton className="h-6 @max-reading:h-12" /><div className="rows"><div><Skeleton className="h-12" /></div><div><Skeleton className="h-12" /></div></div></div>;
  const others = account.accounts.filter((entry) => !entry.active);
  return (
    <div>
      {problem && <Note kind="problem" title={problem} className="mb-4" />}
      {!account.installed || !account.email ? <ClaudeSetup account={account} onCheck={ask} /> : (
        <>
          <p>I am using <strong className="[overflow-wrap:anywhere]">{account.email}</strong>. Everything I read and write goes through this Claude plan.</p>
          {account.limits ? (
            <dl className="rows">
              {account.limits.rows.map(({ label, percent, resets }) => {
                const left = Math.max(0, 100 - Math.round(percent));
                return (
                  <div key={label} className="grid grid-cols-ends gap-x-6">
                    <dt className="font-medium">{limitName(label)}</dt>
                    <dd className={left === 0 ? "font-semibold text-problem" : left <= 15 ? "font-semibold text-careful" : "font-semibold"}>{left ? `${left}% left` : "Used up"}</dd>
                    {resets && <dd className="col-span-2 text-sm text-quiet">Starts again {/^\d/.test(resets) ? "at" : "on"} {resets}</dd>}
                  </div>
                );
              })}
            </dl>
          ) : <p className="mt-3 text-sm text-quiet">Claude did not say how much of the plan is left. It does once you have used it for a while.</p>}
          {account.today && <p className="mt-3 text-sm text-quiet">{account.today.all ? `Today I asked Claude ${account.today.all === 1 ? "once" : `${account.today.all.toLocaleString("en-IN")} times`}${account.today.jobs && account.today.all > 1 ? `, ${account.today.jobs === account.today.all ? "each time" : `${account.today.jobs.toLocaleString("en-IN")} of them`} to read jobs` : ""}.` : "Today I have not asked Claude anything yet."}</p>}
          {account.share && (account.limits || !account.share.on) && (
            <label className="mt-6 flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1" checked={account.share.on} aria-disabled={switching !== null || undefined} onChange={(event) => { if (switching === null) void turn("share", event.target.checked); }} />
              <span><span className="block font-medium">Keep 30% of my plan for me</span><span className="block text-pretty text-sm text-quiet">What I begin by myself waits when less than that is left of the session, or of the week while it has more than a day to go. What you ask me for never waits, and nor does an answer from a company.</span></span>
            </label>
          )}
          {account.fable && (
            <label className="mt-6 flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1" checked={account.fable.on} aria-disabled={switching !== null || undefined} onChange={(event) => { if (switching === null) void turn("fable", event.target.checked); }} />
              <span><span className="block font-medium">Use Fable for our first talk</span><span className="block text-pretty text-sm text-quiet">It is a stronger model, and it uses more of your weekly limit. It uses your usage credits too if you turned those on.</span></span>
            </label>
          )}
        </>
      )}
      {others.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold">Switch to another account</h3>
          <ul role="list" className="mt-1">
            {others.map((entry) => (
              <li key={entry.dir} className="flex min-h-11 items-center justify-between gap-6">
                <span className="min-w-0 truncate">{entry.email}</span>
                <Button size="sm" variant="secondary" disabled={switching !== null} onClick={() => use(entry.dir)} aria-label={`Use ${entry.email}`}>{switching === entry.dir ? "Switching" : "Use this account"}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {account.email && <UseAnother place={account.by_hand.place} onCheck={ask} className="mt-6" />}
    </div>
  );
}
