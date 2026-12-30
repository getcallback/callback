"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { AsWide } from "@/components/ui/press";
import { Skeleton } from "@/components/ui/skeleton";
import { askAccount, useAccount } from "@/components/shell/use-account";
import { send } from "@/components/you/post";
import { copyText } from "@/lib/copy";
import { askWhileSeen } from "@/lib/once.mjs";

export type Account = { installed: boolean; /** Claude Code has to be updated first. Nobody is asked who is signed in then. */ old?: boolean; email: string | null; /** Claude turned a saved sign-in away. */ refused?: boolean; limits: { rows: { label: string; percent: number; resets: string | null }[] } | null; /** Whether Fable leads the first meeting. Null when their plan does not include it, or the meeting is over. */ fable?: { on: boolean } | null; accounts: { dir: string; email: string; active: boolean }[]; /** What to type, and where, when a button fails. */ by_hand: { place: string; install: string; /** No button can update it, so they type `update`. */ admin: boolean; update: string | null; signIn: string } };

/** Asked before anybody pays. The figure is from Anthropic's own page, 28 December 2026. It is also in README.md and site/index.html: change all three together. */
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

/** The way back to Claude: getting Claude Code or a newer one, signing in when nobody is, or another of their accounts when they have one. */
export function SwitchAccount() {
  const account = useAccount();
  const way = account && (!account.installed ? "Install Claude Code" : account.old ? "Update Claude Code" : !account.email ? "Sign in" : account.accounts.some((entry) => !entry.active) && "Switch account");
  return way && <Link href="/settings#claude" className={buttonVariants({ size: "sm", variant: "secondary" })}>{way}</Link>;
}

/** Install Claude Code, update it, or sign in to it. Each is one button, with a command to run by hand only when the button fails. */
export function ClaudeSetup({ account, onCheck }: { account: Account; onCheck: () => Promise<unknown> }) {
  const [installing, setInstalling] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // They install it or sign in, here or by hand, and this goes on with nothing more to press. Each look starts Claude Code, so a page that nobody sees asks nothing.
  useEffect(() => askWhileSeen(onCheck, 3_000), [onCheck]);
  const signIn = async () => {
    const { error } = await send("/api/account", { signIn: true });
    setProblem(error);
    setSigningIn(!error);
  };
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
  return (
    <div className="space-y-4">
      <p>{active ? `${active.email} is signed out of Claude.` : account.refused ? "Claude no longer accepts the sign-in on this computer. Sign in again, and I continue where I stopped." : <>I read and write with Claude, the AI made by Anthropic, on your own plan. I cost nothing, but the plan has to be a paid one, which you pay to Anthropic. <Price /></>}</p>
      <Button onClick={signIn}>{signingIn ? "Open the page again" : "Sign in"}</Button>
      {account.refused && <p>If that does not help, look at the plan of this account. The free one does not include Claude Code. <Price /></p>}
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
      {signingIn && (
        <div className="space-y-3 text-sm text-quiet">
          <p data-said>Claude&rsquo;s own page is open in your browser. Sign in there, and I continue by myself. If no page opened, run this in {account.by_hand.place}:</p>
          <Command>{account.by_hand.signIn}</Command>
        </div>
      )}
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

  const turnFable = async (on: boolean) => {
    setSwitching("fable");
    const { data, error } = await send<Account>("/api/account", { fable: on });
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
          {account.fable && (
            <label className="mt-6 flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1" checked={account.fable.on} aria-disabled={switching !== null || undefined} onChange={(event) => { if (switching === null) void turnFable(event.target.checked); }} />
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
    </div>
  );
}
