"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { ClientNote, Note } from "@/components/ui/note";
import type { Application, Kit } from "@/lib/agent/types";
import { beforeApplying, unnamed } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { whenBack } from "@/lib/when-back.mjs";
import { youKnow } from "@/lib/you/known-words.mjs";
import { Papers } from "./papers";
import { Copy } from "./words";

/** Before it is sent: where it stands and the one thing to do. `known`: who they know there and have not written to. */
export function BeforePart({ application, kit, ready, known, client, step, weighing, asks, away, failed, final, problem, saving, onPrepare, onSkip }: {
  application: Application; kit: Kit | null; ready: boolean; known: string[]; client: boolean | "maybe"; step: string | null; weighing: boolean; asks: boolean; away: string | null; failed: string | null; final: boolean; problem: string | null; saving: boolean; onPrepare: () => void; onSkip: () => void;
}) {
  const { n, url, after, asked, unanswered } = application;
  const { title, why, act, ask } = beforeApplying({ application, kit, ready, step, weighing, asks, away, failed, final });
  const cv = `/applications/${n}/cv`;
  const toWrite = kit?.people?.found.find((person) => person.message && !person.message.sent);
  const form = <Link href={`/applications/${n}/apply`} className={buttonVariants({ variant: act === "form" ? "primary" : "secondary" })}>Open their form</Link>;
  const prepare = <Button variant={act === "prepare" ? "primary" : "secondary"} onClick={onPrepare}>Get ready to apply</Button>;
  const post = /^https?:/.test(url) && <a href={url} target="_blank" rel="noreferrer" className={buttonVariants()}>See the post <ArrowUpRight aria-hidden className="size-4" /></a>;
  const main = {
    form: null, none: null,
    first: <Link href={`/applications/${after?.n}`} className={buttonVariants()}>Open that one</Link>,
    post,
    back: <a href="#follow-up" className={buttonVariants()}>Read your reply</a>,
    prepare, again: <Button onClick={onPrepare}>Try again</Button>,
    stuck: <>{post}<Button variant="secondary" disabled={saving} onClick={onSkip}>Not for me</Button><Button variant="ghost" onClick={onPrepare}>Try again all the same</Button></>,
    add: <a href="#add-job" className={buttonVariants()}>Add the job</a>,
    cv: <><Button onClick={onPrepare}>Write a new CV</Button><Link href={cv} className={buttonVariants({ variant: "secondary" })}>Take it out myself</Link></>,
    choose: <>{prepare}<Button variant="secondary" disabled={saving} onClick={onSkip}>Not for me</Button></>,
    doubt: <Button variant="secondary" disabled={saving} onClick={onSkip}>Not for me</Button>,
    skip: <Button disabled={saving} onClick={onSkip}>Not for me</Button>,
    better: <a href="#cv" className={buttonVariants()}>See what is missing</a>,
  }[act];
  const working = step !== null || Boolean(away);
  // Said above the buttons, one at a time: it can change when they send this, and it never stops them.
  const aside = ready && step !== null ? <>{step ? `${step}. The` : "The"} new version replaces this one when it is done. You can wait, or send this one now.</>
    : ready && away ? <>{away} I write the new version {whenBack(away)}.</>
    : asked?.back && act !== "back" ? <>{asked.name ?? "The one you wrote to there"} answered. <a href="#follow-up" className="link">Read your reply</a></>
    : asked?.when && !/^(none|doubt)$/.test(act) ? <>You wrote to {asked.name ?? "someone there"} {asked.when}. {asked.wait ? `Give them until ${asked.until} before you apply.` : "This job closes before they may answer, so apply now."}</>
    : known.length > 0 && !client && /^(form|prepare)$/.test(act) ? <>{youKnow(known)}. <a href="#follow-up" className="link">Ask before you apply</a>, because many companies only count a referral that comes first.</>
    : toWrite && !client && act === "form" ? <>{application.write_first ? "First write to" : "Then write to"} {toWrite.name}{toWrite.role === "lead" ? ", who leads the team" : toWrite.role === "recruiter" ? ", who hires for them" : ""}. <a href="#follow-up" className="link">Your message is ready</a>.</>
    : application.write_first && !client && act === "form" ? <>First write to {application.write_first.name}. <a href="#follow-up" className="link">I write the note</a> when you ask.</> : null;
  return (
    <div className={cn("panel relative overflow-hidden bg-canvas gap-x-4 lg:flex lg:items-center", ready && "lg:min-h-panel")}>
      <div className="relative z-10 min-w-0 max-w-sentence flex-1">
        <div role="status">
          <h2 className="text-balance text-xl font-semibold md:text-2xl">{unnamed(title)}</h2>
          <p className="mt-3 text-pretty text-quiet">{why}{act === "form" && unanswered > 0 && <> <a href="#answers" className="link">{unanswered === 1 ? "1 question is" : `${unanswered} questions are`} for you.</a></>}</p>
        </div>
        {client && <div className="mt-6"><ClientNote client={client} /></div>}
        {aside && <p className="mt-4 text-pretty text-sm text-quiet">{aside}</p>}
        <div className="mt-6 flex flex-wrap items-center gap-2 empty:hidden">
          {main}
          {ready && form}
          {ask && <span className="px-3"><Copy text={ask} label="Copy the question" /></span>}
          {act === "form" && <Link href={cv} className={buttonVariants({ variant: "secondary" })}>Read the CV</Link>}
          {away && !ready && <SwitchAccount />}
          {act === "post" && !ready && !working && prepare}
        </div>
        {problem && <Note kind="problem" title={problem} className="mt-4" />}
      </div>
      {ready && kit?.cv && <Papers cv={`/api/applications/${n}/file?picture&at=${encodeURIComponent(kit.at)}`} letter={kit.letter ?? null} />}
    </div>
  );
}
