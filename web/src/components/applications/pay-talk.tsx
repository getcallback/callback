"use client";

import { useState } from "react";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { PayFigure, PayTalk } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { readPay, sayMoney } from "@/lib/money.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import { onDay } from "./band";
import { Copy } from "./words";

const Site = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer" className="link">{children}</a>;

function howSure({ sure, say, post, fixed, total, currency }: PayTalk, company: string) {
  switch (sure) {
    case "post": return post!.heard ? `${company} told you on the phone that it pays ${post!.say}.` : `The post itself says ${post!.say}.`;
    case "good": return `I am fairly sure. More than one source says what ${company} pays for this, and they agree.`;
    case "some": return `I am partly sure. What I found is about ${company}, but ${(fixed ?? total)?.apart ? "the sources do not agree" : "it is one source"}.`;
    case "similar": return `This is a guess. I found no pay for this job at ${company}, only what similar jobs pay.`;
    case "mixed": return `I found no ${currency === "INR" ? "fixed pay" : "base salary"} I could check, only the number below, so this is what you told me you want.`;
    default: return `I found no number I could check${say ? ", so this is what you told me you want" : ""}.`;
  }
}

/** What to say when they ask about pay, and where it comes from. `named`: the pay they told this company already. */
export function PayPart({ n, company, talk, named }: { n: string; company: string; talk: PayTalk; named: string | null }) {
  const work = useWorkItem("pay", n);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = work?.status === "queued" || work?.status === "running";
  const look = async () => setProblem(await askAgent("pay", n, `${company}: what the job pays`));
  const again = <Button variant="secondary" size={talk.on ? "sm" : "default"} className={busy ? "at-work" : undefined} aria-disabled={busy || undefined} onClick={busy ? undefined : look}>{busy ? work.step ?? "Starting" : talk.on ? "Look up the pay again" : "Look up what this job pays"}</Button>;
  const wrong = <>
    {problem && <Note kind="problem" title={problem} />}
    {work?.status === "failed" && !busy && <Note kind="problem" title="I could not look up the pay.">{work.error}</Note>}
    {work?.status === "waiting" && <Note title={work.error!} action={<SwitchAccount />}>I will look {whenBack(work.error)}.</Note>}
  </>;
  const said = named?.trim().replace(/[.,;]+$/, "");
  // What they say on a call is the figure alone, whatever the language they gave it in. Words with no figure that I can read have none to repeat.
  const pay = said ? readPay(said, { home: talk.currency, own: true }) : null;
  const figure = pay?.low ? pay.words : null;
  const wants = figure && `I am looking for ${figure}.`;
  const sentence = said ? wants && `${wants} Does that fit your budget for this role?` : talk.sentence;
  const nowLine = said ? talk.now_line && wants && `I would rather talk about what this role is worth. ${wants}` : talk.now_line;
  const told = said && <Note title={unnamed(`You told ${company} ${figure ?? said}.`)}>I use that figure in every letter and practice for them, and never a lower one.</Note>;
  if (!talk.on) return <div className="max-w-reading space-y-4">{told}{!busy && <p>{unnamed(`I can look up what ${company} pays for this job in that place,`)} and tell you one number to say on the first call. It takes about a minute.</p>}{wrong}{again}</div>;
  const { say, currency, fixed, total, figures, links, must_tell: law, warn, too_far: tooFar, post } = talk;
  const others = links.filter(({ site }) => !figures.some((figure) => figure.site === site));
  return (
    <div className="max-w-reading space-y-6">
      {wrong}
      {told}
      {sentence && <div>
        {say && !said && <p className="text-3xl font-semibold tabular-nums">{say}</p>}
        <p className="mt-3 text-lg leading-relaxed">&ldquo;{sentence}&rdquo;</p>
        <Copy text={sentence} what="what to say about pay" />
      </div>}
      {tooFar && !said && <Note title="I have no number for you to say.">{tooFar === "post" ? `${post?.heard ? "They said" : "The post says"} ${post?.say}, and what you want is more than one and a half times the most of that. ${post?.heard ? "Ask whether it can be more" : "Ask for their budget"} before you say a number.` : "What I found is more than one and a half times what you want, so it may be for another job. Ask for their budget before you say a number."}</Note>}
      {post && !post.say && <Note title="I cannot tell what the post pays in a year.">It says &ldquo;{post.words.replace(/[.,;]$/, "")}&rdquo;. Ask them what that comes to for you in a year, before tax.</Note>}
      {!tooFar && !said && (say || !post || post.say) && <p>{unnamed(howSure(talk, company))}</p>}
      {warn === "under" && <Note title={`The most ${post?.heard ? "they named" : post?.say ? "the post names" : "I found"} is below the lowest you would take.`}>{post?.heard ? "Ask whether it can be more" : "Ask for their budget"} before you spend time on interviews. I do not tell them your lowest.</Note>}
      {/* Once they have said it, the line over that message has said this too. */}
      {warn === "over" && !tooFar && !said && <Note title={`You ask for more than ${post?.heard ? "they named" : post?.say ? "the post says" : "anything I found"}.`}>You can still ask for it. Have a reason ready{post?.heard ? "" : ", and ask for their budget first"}.</Note>}
      {(fixed || total) && (
        <dl className="grid gap-x-6 gap-y-4 @sentence:grid-cols-2">
          {fixed && <div><dt className="text-xs text-quiet">{currency === "INR" ? "Fixed, a year" : "Base salary, a year"}</dt><dd className="font-medium tabular-nums">{sayMoney(fixed.low, currency!, fixed.high)}</dd></div>}
          {total && <div><dt className="text-xs text-quiet">{figures.some(({ covers }) => covers === "total") ? "Everything together, a year" : "A year, and they do not say what it covers"}</dt><dd className="font-medium tabular-nums">{sayMoney(total.low, currency!, total.high)}</dd></div>}
        </dl>
      )}
      {nowLine && <div><h3 className="font-semibold">If they ask what you earn now</h3><p className="mt-1">&ldquo;{nowLine}&rdquo;</p><Copy text={nowLine} what="what to say about what you earn now" /><p className="mt-3">If you earn well for this kind of work, saying it can raise the offer, and can also cost you the talk. That is yours to decide, and I never write it.</p></div>}
      {law && <p>{law.says} That is the {law.law}, so you can ask them for the range. <Site href={law.url}>Read the rule</Site></p>}
      {figures.length > 0 && (
        <details className="border-y border-line" open={talk.sure !== "post"}>
          <summary className="py-3 font-semibold">Where this comes from</summary>
          <ul role="list" className="rows pb-3 text-sm">{figures.map((figure) => <Found key={figure.url + figure.what} figure={figure} />)}</ul>
        </details>
      )}
      {others.length > 0 && <p className="text-sm text-quiet">These have numbers too, but do not show them to me, so I left them out: {others.map(({ site, url }, i) => <span key={url}>{i > 0 && ", "}<Site href={url}>{site}</Site></span>)}.</p>}
      <div className="flex flex-wrap items-center gap-4">{again}<p className="text-sm text-quiet">I looked {onDay(talk.on)}, for {talk.place}.</p></div>
    </div>
  );
}

function Found({ figure: { what, low, high, currency, covers, url, site, reports, as_of, job, open } }: { figure: PayFigure }) {
  const kind = { fixed: "fixed", total: "in all", unclear: "" }[covers];
  const when = open ? "open now" : as_of && (job ? `posted ${onDay(as_of)}` : as_of);
  return (
    <li className="grid gap-x-6 gap-y-1 @sentence:grid-cols-ends">
      <span className="min-w-0 break-words">{what}</span>
      <span className="font-medium tabular-nums @sentence:text-right">{sayMoney(low, currency, high)}{kind && ` ${kind}`}</span>
      <span className="text-quiet @sentence:col-span-2"><Site href={url}>{site}</Site>{reports ? `, ${reports} ${reports === 1 ? "report" : "reports"}` : ""}{when ? `, ${when}` : ", no date given"}</span>
    </li>
  );
}
