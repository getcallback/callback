"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useAhead } from "@/components/apply/use-apply";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { ClientNote, Note } from "@/components/ui/note";
import { showPart } from "@/components/ui/to-part";
import type { Application, Kit } from "@/lib/agent/types";
import { beforeApplying, unnamed } from "@/lib/applications.mjs";
import { useCommand } from "@/lib/use-command";
import { useRouter } from "@/lib/use-router";
import { whenBack } from "@/lib/when-back.mjs";
import { youKnow } from "@/lib/you/known-words.mjs";
import { Copy } from "./words";

/** Before it is sent: where it stands and the one thing to do. `known`: who they know there and have not written to. `mine`: I chose this job, so they can say no to it wherever it stands. */
export function BeforePart({ application, kit, ready, mine, known, client, step, weighing, asks, away, failed, final, problem, saving, onPrepare, onSkip }: {
  application: Application; kit: Kit | null; ready: boolean; mine: boolean; known: string[]; client: boolean | "maybe"; step: string | null; weighing: boolean; asks: boolean; away: string | null; failed: string | null; final: boolean; problem: string | null; saving: boolean; onPrepare: () => void; onSkip: () => void;
}) {
  const { n, url, after, asked, unanswered } = application;
  const { title, why, act, ask } = beforeApplying({ application, kit, ready, step, weighing, asks, away, failed, final });
  const cv = `/applications/${n}/cv`;
  const router = useRouter();
  const open = (title: string, href: string) => ({ id: "open", title, run: () => router.push(href) });
  const write = (title: string) => ({ id: "prepare", title, run: onPrepare });
  // Somebody inside comes before the form, and one of the two is the thing to do now.
  const inside = act === "form" && !client ? application.write_first : null;
  const toThem = inside && { title: inside.say, href: inside.written ? "#note" : "#follow-up" };
  useAhead(act === "form" && !toThem ? n : null);
  const command = { form: toThem ? { id: "open", title: toThem.title, run: () => showPart(toThem.href) } : open("Open their form", `/applications/${n}/apply`), first: open("Open that one", `/applications/${after?.n}`), prepare: write("Get my application ready"), choose: write("Get my application ready"), again: write("Try again"), cv: write("Write a new CV") }[act as string];
  const keys = useCommand(command && { ...command, main: true });
  const offered = /^(choose|doubt|skip|stuck)$/.test(act);
  const quietly = mine && !offered && !application.signed_with;
  const leave = useCommand((offered || quietly) && !saving && { id: "pass", title: "Not for me", key: "mod+backspace", main: act === "skip", run: onSkip });
  const toWrite = kit?.people?.found.find((person) => person.message && !person.message.sent && (!inside || person.name === inside.name));
  const form = <Link href={`/applications/${n}/apply`} aria-keyshortcuts={act === "form" && !toThem ? keys : undefined} className={buttonVariants({ variant: act === "form" && !toThem ? "primary" : "secondary" })}>Open their form</Link>;
  const prepare = <Button variant={/^(prepare|choose)$/.test(act) ? "primary" : "secondary"} aria-keyshortcuts={/^(prepare|choose)$/.test(act) ? keys : undefined} onClick={onPrepare}>Get my application ready</Button>;
  const post = /^https?:/.test(url) && <a href={url} target="_blank" rel="noreferrer" className={buttonVariants()}>See the post <ArrowUpRight aria-hidden className="size-4" /></a>;
  const main = {
    form: toThem && <a href={toThem.href} aria-keyshortcuts={keys} className={buttonVariants()}>{toThem.title}</a>, none: null,
    first: <Link href={`/applications/${after?.n}`} aria-keyshortcuts={keys} className={buttonVariants()}>Open that one</Link>,
    post,
    back: <a href="#follow-up" className={buttonVariants()}>Read your reply</a>,
    prepare, again: <Button aria-keyshortcuts={keys} onClick={onPrepare}>Try again</Button>,
    stuck: <>{post}<Button variant="secondary" disabled={saving} aria-keyshortcuts={leave} onClick={onSkip}>Not for me</Button><Button variant="ghost" onClick={onPrepare}>Try again anyway</Button></>,
    add: <a href="#add-job" className={buttonVariants()}>Add the job</a>,
    cv: <><Button aria-keyshortcuts={keys} onClick={onPrepare}>Write a new CV</Button><Link href={cv} className={buttonVariants({ variant: "secondary" })}>Edit the CV myself</Link></>,
    choose: <>{prepare}<Button variant="secondary" disabled={saving} aria-keyshortcuts={leave} onClick={onSkip}>Not for me</Button></>,
    doubt: <Button variant="secondary" disabled={saving} aria-keyshortcuts={leave} onClick={onSkip}>Not for me</Button>,
    skip: <Button disabled={saving} aria-keyshortcuts={leave} onClick={onSkip}>Not for me</Button>,
    better: <a href="#cv" className={buttonVariants()}>See what is missing</a>,
  }[act];
  const working = step !== null || Boolean(away);
  // Said above the buttons, one at a time: it can change when they send this, and it never stops them.
  const aside = ready && step !== null ? <>{step ? `${step}. The` : "The"} new version replaces this one when it is done. You can wait, or send this one now.</>
    : ready && away ? <>{away} I write the new version {whenBack(away)}.</>
    : asked?.back && act !== "back" ? <>{asked.name ?? "The one you wrote to there"} answered. <a href="#follow-up" className="link">Read your reply</a></>
    : asked?.when && !/^(none|doubt)$/.test(act) ? <>You wrote to {asked.name ?? "someone there"} {asked.when}. {asked.wait ? `Give them until ${asked.until} before you apply.` : "This job closes before they may answer, so apply now."}</>
    : inside?.known ? <>{youKnow(known)}. Some companies only count a referral that comes first.</>
    : known.length > 0 && !client && act === "prepare" ? <>{youKnow(known)}. <a href="#follow-up" className="link">Ask before you apply</a>, because some companies only count a referral that comes first.</>
    : toWrite && !client && act === "form" ? <>{inside ? "First write to" : "Then write to"} {toWrite.name}{toWrite.role === "lead" ? ", who leads the team" : toWrite.role === "recruiter" ? ", who may hire for this" : ""}. <a href="#note" className="link">Your message is ready</a>.</>
    : inside ? <>I write the note to {inside.name} when you ask.</> : null;
  return (
    <div className="panel bg-canvas">
      <div role="status">
        <h2 className="text-balance text-xl font-semibold @reading:text-2xl">{unnamed(title)}</h2>
        <p className="mt-3 text-pretty text-quiet">{why}{act === "form" && unanswered > 0 && <> <a href="#answers" className="link">{unanswered === 1 ? "1 question is" : `${unanswered} questions are`} for you.</a></>}</p>
      </div>
      {client && <div className="mt-6"><ClientNote client={client} /></div>}
      {aside && <p className="mt-4 text-pretty text-sm text-quiet">{aside}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
        {main}
        {ready && form}
        {ask && <span className="px-3"><Copy text={ask} label="Copy the question" /></span>}
        {away && !ready && <SwitchAccount />}
        {act === "post" && !ready && !working && prepare}
        {quietly && <Button variant="ghost" disabled={saving} aria-keyshortcuts={leave} onClick={onSkip}>Not for me</Button>}
      </div>
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
    </div>
  );
}
