"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { askAccount, useAccount } from "@/components/shell/use-account";
import { send } from "@/components/you/post";
import { copyText } from "@/lib/copy";

export type Account = { installed: boolean; email: string | null; /** Claude turned a saved sign-in away. */ refused?: boolean; limits: { rows: { label: string; percent: number; resets: string | null }[] } | null; accounts: { dir: string; email: string; active: boolean }[] };

const INSTALL = "curl -fsSL https://claude.ai/install.sh | bash";
const SIGN_IN = "claude auth login";

/** A command to run in Terminal, with a button that copies it. */
function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = async () => { const wrong = await copyText(children); setProblem(wrong); setCopied(!wrong); };
  return <>
    <div className="flex items-center gap-3 rounded-xl bg-fill py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-2 text-sm">{children}</code>
      <Button variant="ghost" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
    </div>
    {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
  </>;
}

/** The way back to Claude: signing in when nobody is, or another of their accounts when they have one. */
export function SwitchAccount() {
  const account = useAccount();
  const way = account && (!account.email ? "Sign in" : account.accounts.some((entry) => !entry.active) && "Switch account");
  return way && <Link href="/settings#claude" className={buttonVariants({ size: "sm", variant: "secondary" })}>{way}</Link>;
}

/** Install Claude Code, or sign in to it. Each is one button, with a command to run by hand only when the button fails. */
export function ClaudeSetup({ account, onCheck }: { account: Account; onCheck: () => void }) {
  const [installing, setInstalling] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // They come back from the browser signed in, with nothing more to press.
  useEffect(() => {
    if (!signingIn) return;
    const timer = setInterval(onCheck, 3_000);
    return () => clearInterval(timer);
  }, [signingIn, onCheck]);
  const signIn = async () => {
    const { error } = await send("/api/account", { signIn: true });
    setProblem(error ?? null);
    setSigningIn(!error);
  };
  const install = async () => {
    setInstalling(true);
    setProblem(null);
    const { error } = await send("/api/account", { install: true });
    setInstalling(false);
    setProblem(error ?? null);
    if (!error) onCheck();
  };
  const active = account.accounts.find((entry) => entry.active);
  if (!account.installed) return (
    <div className="space-y-4">
      <p>I need Claude Code to read and write, and it is not on this computer yet. I can install it with Anthropic&rsquo;s own installer, from claude.ai. If you have another copy that was installed with npm, the installer may replace it. You need a paid Claude plan, because the free one does not include it.</p>
      <Button disabled={installing} onClick={() => void install()}>{installing ? "Installing Claude Code" : "Install Claude Code"}</Button>
      {installing && <p role="status" className="text-sm text-quiet">This takes about a minute. Then you sign in.</p>}
      {problem && (
        <div className="space-y-3 text-sm">
          <p role="alert" className="font-medium text-problem">{problem}</p>
          <p className="text-quiet">If it fails again, run this in Terminal:</p>
          <Command>{INSTALL}</Command>
          <Button size="sm" variant="secondary" onClick={onCheck}>Check again</Button>
        </div>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <p>{active ? `${active.email} is signed out of Claude.` : account.refused ? "Claude no longer accepts the sign-in on this computer. Sign in again, and I continue where I stopped." : "I need your own paid Claude plan to read and write, and nobody is signed in to it yet."}</p>
      <Button onClick={signIn}>{signingIn ? "Open the page again" : "Sign in"}</Button>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
      {signingIn && (
        <div role="status" className="space-y-3 text-sm text-quiet">
          <p>Claude&rsquo;s own page is open in your browser. Sign in there, and I continue by myself. If no page opened, run this in Terminal:</p>
          <Command>{active ? `CLAUDE_CONFIG_DIR="${active.dir}" ${SIGN_IN}` : SIGN_IN}</Command>
        </div>
      )}
    </div>
  );
}

/** "Current week (all models)" is the CLI's own name for a limit. */
const limitName = (label: string) => label.replace(/^Current /, "This ");

export function Claude() {
  const [account, setAccount] = useState<Account | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    askAccount().then((body) => { if (live) { setAccount(body); setProblem(null); } }, () => { if (live) setProblem("I could not ask Claude Code which account it uses."); });
    return () => { live = false; };
  }, [asked]);
  const use = async (dir: string) => {
    setSwitching(dir);
    const { data, error } = await send<Account>("/api/account", { dir });
    setSwitching(null);
    setProblem(error ?? null);
    if (data) setAsked(asked + 1);
  };

  if (!account) return problem ? <Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setAsked(asked + 1)}>Try again</Button>} /> : <div aria-label="Asking Claude Code" className="space-y-3"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-14" /><Skeleton className="h-14 max-w-reading" /></div>;
  const others = account.accounts.filter((entry) => !entry.active);
  return (
    <div>
      {problem && <Note kind="problem" title={problem} className="mb-4" />}
      {!account.installed || !account.email ? <ClaudeSetup account={account} onCheck={() => setAsked(asked + 1)} /> : (
        <>
          <p>I am using <strong className="break-all">{account.email}</strong>. Everything I read and write goes through this Claude plan.</p>
          {account.limits ? (
            <dl className="rows">
              {account.limits.rows.map(({ label, percent, resets }) => {
                const left = Math.max(0, 100 - Math.round(percent));
                return (
                  <div key={label} className="grid grid-cols-ends gap-x-6">
                    <dt className="font-medium">{limitName(label)}</dt>
                    <dd className={left === 0 ? "font-semibold text-problem" : left <= 15 ? "font-semibold text-careful" : "font-semibold"}>{left ? `${left}% left` : "Used up"}</dd>
                    {resets && <dd className="col-span-2 text-sm text-quiet">Starts again {resets}</dd>}
                  </div>
                );
              })}
            </dl>
          ) : <p className="mt-3 text-sm text-quiet">Claude did not say how much of the plan is left. It does once you have used it for a while.</p>}
        </>
      )}
      {others.length > 0 && (
        <div className="mt-6">
          <h3 className="text-sm font-semibold">Switch to another account</h3>
          <ul className="mt-1">
            {others.map((entry) => (
              <li key={entry.dir} className="flex min-h-11 items-center justify-between gap-6">
                <span className="min-w-0 truncate">{entry.email}</span>
                <Button size="sm" variant="secondary" disabled={switching !== null} onClick={() => void use(entry.dir)} aria-label={`Use ${entry.email}`}>{switching === entry.dir ? "Switching" : "Use this one"}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
