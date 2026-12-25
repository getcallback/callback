"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { startPractice } from "@/components/interviews/start";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import type { Application, Kit, MoreTime, Person, Reason, Work } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { addressFor } from "@/lib/applications.mjs";
import { isNear, lastDay } from "@/lib/interviews/words.mjs";
import { money, moneyName, namesPay } from "@/lib/money.mjs";
import { leftOut, monthly } from "@/lib/offers.mjs";
import { useDraft } from "@/lib/use-draft";
import { Band, Busy, send } from "./band";
import type { PayNotes } from "./application-screen";
import { Send, SentToday, unsent, Write } from "./message";
import { LookUp, type Part } from "./look-up";
import { longDay, Money, SignsNote, tied, Ties } from "./offer-figures";
import { openGiven } from "./paste-reply";
import { isRunning } from "./use-page-work";
import { Copy } from "./words";

const SHORTEST_OFFER = 80;
const LINK = "link inline-flex min-h-8 items-center text-sm max-md:min-h-11";
const and = new Intl.ListFormat("en", { type: "conjunction" });

/** The offer: pasted or dropped, then what it comes to, what to settle and what to write back. The rest folds away. `named`: the pay they told this company. `backing`: work of theirs that supports asking for more. `short`: how far it is under their lowest and under the post. `time`: the day to ask for instead of theirs. `reason`: the other offer they could give as one. `beside`: I have read another offer too. `onStatus`: they signed it, or said no. */
export function OfferPart({ application, kit, work, pay: mine, named, backing, short, time, reason, reasoning, beside, people, saving, onStatus }: { application: Application; kit: Kit | null; /** Reading it. */ work?: Work; pay: PayNotes | null; named: string | null; backing: string[]; short: string | null; time: MoreTime | null; reason: Reason | null; /** Writing the reply with it. */ reasoning?: Work; beside: boolean; people: Person[]; saving: boolean; onStatus: (next: string) => Promise<boolean> }) {
  const { n, company } = application;
  const router = useRouter();
  const offer = kit?.offer;
  const [again, setAgain] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The newest offer they pasted as a message, when I have not read it as the offer.
  const pasted = kit?.replies?.find((reply) => reply.kind === "offer" && reply.at > (offer?.at ?? "") && namesPay(reply.text))?.text;
  const [text, setText] = useDraft(`offer-${n}`, work?.status, offer ? "" : pasted);
  const [promised, setPromised] = useDraft(`promised-${n}`, work?.status);
  const [opening, setOpening] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const take = async (given?: File | null) => {
    if (!given) return;
    setOpening(true);
    const found = await openGiven({ file: given });
    setOpening(false);
    if ("error" in found) return setProblem(found.error);
    setProblem(null);
    setText(found.text);
  };
  const read = async (event: React.FormEvent) => {
    event.preventDefault();
    if (text.trim().length < SHORTEST_OFFER) return setProblem("Paste the whole offer first.");
    const wrong = await askAgent("offer", n, `${company}: read the offer`, { offer: text, promised });
    setProblem(wrong);
    if (!wrong) setAgain(false);
  };
  const decline = async () => {
    if (!(await onStatus("Discarded"))) return;
    // It is closed already. Without the reason the page asks for it.
    if (!(await send(`/api/applications/${n}/outcome`, "POST", { reason: "I turned the offer down" }))) void askAgent("outcome", n, `${company}: save how it ended`);
    router.refresh();
  };
  const [starting, setStarting] = useState(false);
  const [unstarted, setUnstarted] = useState<string | null>(null);
  const rehearse = async () => {
    setStarting(true);
    setUnstarted(await startPractice(router, { round: "pay", n }));
    setStarting(false);
  };
  if (isRunning(work)) return <Busy title={`I am reading the offer from ${company}.`} takes="about a minute" />;
  if (work?.status === "waiting" && !offer) return <Band title={`The offer from ${company} waits for Claude.`} why={`${work.error ?? "Your Claude account is used up."} I read it by myself once it is back.`}><SwitchAccount /></Band>;
  if (!offer || !application.offer || again) {
    return (
      <form onSubmit={read} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void take(e.dataTransfer.files[0]); }}>
        <Band title={offer ? "Read the new version." : `${company} made you an offer.`} why={`${offer ? "" : "Congratulations. "}Before you answer them, paste the letter or drop the file. I will tell you what it pays each month, what is missing and by when they want to hear from you.`}>
          <Field label="The offer" hint="It is saved on this computer. I send it to Claude to read it, and to nobody else."><Textarea value={text} readOnly={opening} onChange={(e) => { setText(e.target.value); setProblem(null); }} className="field-sizing-content max-h-64 min-h-24" /></Field>
          <details><summary className="text-sm font-medium">Did they promise you anything else?</summary><Field label="What they promised" hint="On a call or by email: pay, bonus, office days, start date." className="mt-2"><Textarea value={promised} onChange={(e) => setPromised(e.target.value)} className="field-sizing-content min-h-24" /></Field></details>
          {(problem ?? (work?.status === "failed" ? work.error : null)) && <Note kind="problem" title={problem ?? work?.error ?? ""} />}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={opening}>{opening ? "Opening the file" : "Read this offer"}</Button>
            <Button variant="secondary" disabled={opening} onClick={() => file.current?.click()}>Choose a file</Button>
            {offer && <Button variant="ghost" onClick={() => setAgain(false)}>Keep the last one</Button>}
            <input ref={file} type="file" aria-label="The offer they sent" accept=".pdf,.docx,.eml,.txt,.md" className="hidden" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        </Band>
      </form>
    );
  }
  const known = ([["The post says", kit?.evaluation?.pay.stated], ["You told them", named], ["You ask for", mine?.goal], ["You would be happy with", mine?.happy], ["You will not take less than", mine?.floor]] as const).filter(([, figure]) => figure);
  const unread = work?.status === "failed" ? work.error : null; // the new version, whose words are still in the box
  const figures = application.offer.figures;
  const { month, total, currency, whole, leaving, missing } = figures;
  const answer = application.answer_by;
  const later = kit.messages?.find((message) => message.purpose === "more_time");
  /** A day or two is all they have, so the note that asks for more time goes before everything else, until it is sent. */
  const soon = Boolean(answer && isNear(answer) && time && (!later || later === unsent(kit, application)));
  const abroad = figures.stock_terms?.in_total && !figures.stock ? figures.stock_terms.value : null;
  const settle = [
    ...offer.promised.filter((item) => item.state !== "in the offer").map((item) => ({ what: item.promise, why: item.note, state: item.state === "missing" ? "Not written" : "Written differently" })),
    ...(missing && total ? [{ what: `The parts do not add up to ${money(total.amount, currency)}`, why: missing > 0 ? `What they list comes to ${money(missing, currency)} less. ${abroad ? `The rest may be the shares, which they state in ${moneyName(abroad.currency)}. Ask how much of the total they are.` : "Ask what the rest is."}` : `What they list comes to ${money(-missing, currency)} more. Ask which figure is right.`, state: "Ask them" }] : []),
    ...(leaving?.short_by ? [{ what: "They want you before you can leave", why: `If you resign today, your last day is ${longDay(leaving.last_day)}. They want you on ${leaving.short_by === 1 ? "that same day" : `${longDay(figures.start_on!)}, ${leaving.short_by - 1} ${leaving.short_by === 2 ? "day" : "days"} before it`}. Ask ${company} to move the start or pay for the buyout, and ask your employer if they allow one.`, state: "Ask both" }] : []),
    ...(leaving?.resign_by && !leaving.short_by && figures.answer_by && leaving.resign_by < figures.answer_by ? [{ what: "The start is close to the day you answer", why: `You have to give ${leaving.mine} days of notice, so a start on ${longDay(figures.start_on!)} means that you resign by ${longDay(leaving.resign_by)}. Ask ${company} for a start that is at least ${leaving.mine} days after you sign.`, state: "Ask them" }] : []),
    ...(offer.settle ?? []).map((item) => ({ ...item, state: "Ask them" })),
  ];
  const { changes } = application.offer;
  const others = time?.others.length ? `${time.others.length > 3 ? `${time.others.length} other companies` : and.format(time.others)} ${time.others.length === 1 ? "has" : "have"} not decided yet` : time?.offers.length ? `You also have an offer from ${and.format(time.offers)}` : null;
  const wait: Part | null = time || later ? { id: "more-time", name: "Ask for more time", about: later ? null : others, open: soon || Boolean(later), body: (
    <div className="max-w-reading">
      {time && !later && <p className="mb-4 max-w-sentence text-quiet">{company} wants your answer by {lastDay(time.by)}. I can write a short note that asks them to wait. It does not say that you are talking to anyone else.</p>}
      {later && later === unsent(kit, application) ? <Send key={later.at} application={application} replies={kit?.replies} message={later} people={people} main={false} />
        : later ? <div className="space-y-3"><p className="text-quiet">You asked {company} for more time. When they answer, paste it below and I will change the day.</p><SentToday application={application} /></div>
        : <Write n={n} company={company} purpose="more_time" people={people} until={time!.until} />}
    </div>
  ) } : null;
  const rest: Part[] = [
    { id: "money", name: "Where the money is", about: whole && month ? `${money(whole, currency)} in a full year${figures.stock_terms && !figures.stock ? ", without the shares" : ""}` : null, body: (
      <div className="max-w-reading space-y-6">
        <Money figures={figures} />
        {known.length > 0 && <div><h3 className="font-semibold">To compare it with</h3><dl className="rows">{known.map(([name, figure]) => <div key={name} className="flex justify-between gap-6 text-sm"><dt>{name}</dt><dd className="text-right font-medium">{figure}</dd></div>)}</dl></div>}
      </div>
    ) },
    ...(tied({ ...figures, answer_by: answer }) ? [{ id: "ties", name: "Dates and ties", about: figures.start_on && `Start on ${longDay(figures.start_on)}`, body: <Ties figures={{ ...figures, answer_by: answer }} company={company} /> }] : []),
    ...(wait && !soon ? [wait] : []),
    { id: "call", name: "Practise the call", body: (
      <div>
        <p className="mb-4 max-w-sentence text-quiet">I play the recruiter. They know this offer and what is still open, and I never tell them the lowest you would take. Afterwards I show you what to say better.</p>
        {unstarted && <Note className="mb-4" kind="problem" title={unstarted} />}
        <Button variant="secondary" disabled={starting} onClick={rehearse}>{starting ? "Starting" : "Rehearse it with me"}</Button>
      </div>
    ) },
    { id: "clauses", name: "What it says, clause by clause", body: <div className="max-w-reading"><p>{offer.summary}</p><ul className="mt-3 divide-y divide-line">{offer.clauses.map((clause) => <li key={clause.quote}><details><summary className="py-3"><span className="font-semibold">{clause.about}.</span> {clause.says}</summary><blockquote className="pb-3 pl-5 text-sm text-quiet">&ldquo;{clause.quote}&rdquo;</blockquote></details></li>)}</ul></div> },
    ...(offer.questions_for_them.length ? [{ id: "ask-them", name: `Everything you could ask them (${offer.questions_for_them.length})`, body: <Questions list={offer.questions_for_them} /> }] : []),
    ...(offer.lawyer_questions.length ? [{ id: "ask-lawyer", name: `Questions for a lawyer (${offer.lawyer_questions.length})`, body: <Questions list={offer.lawyer_questions} /> }] : []),
  ];
  return (
    <div className="space-y-10">
      {unread && <Note kind="problem" title="I could not read the new version of their offer." action={<Button size="sm" variant="secondary" onClick={() => setAgain(true)}>Try again</Button>}>{unread}</Note>}
      {pasted && !unread && <Note title={`What ${company} wrote last has an offer in it that I have not read as the new version.`} action={<Button size="sm" variant="secondary" onClick={() => { setText(pasted); setAgain(true); }}>Read the new version</Button>}>What follows is about the one before.</Note>}
      {changes && (
        <div className="max-w-reading">
          <h2 className="text-lg font-semibold">What changed since their last version</h2>
          {changes.length ? <Points items={changes} /> : <p className="mt-1 text-quiet">I find no difference in the pay, the dates or the clauses.</p>}
        </div>
      )}
      <Band
        title={month ? `About ${monthly(month)} a month in your bank.` : whole ? `${money(whole, currency)} in a full year.` : "The offer does not say what it pays."}
        why={<>{[soon && `They want your answer by ${lastDay(answer!)}.`, short].filter(Boolean).map((line) => <span key={String(line)} className="mb-1 block font-medium text-careful">{line}</span>)}{[month ? total && `They call it ${money(total.amount, currency)} a year.` : leftOut(figures), answer && !soon && `They want your answer by ${lastDay(answer)}.`, settle.length ? "Settle a few things in writing before you sign." : "I found nothing missing from what they promised."].filter(Boolean).join(" ")}</>}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {soon && <a href="#more-time" className={buttonVariants()}>{later ? "Send your note for more time" : "Ask for more time"}</a>}
          <a href="#reply" className={buttonVariants({ variant: soon ? "secondary" : "primary" })}>See what to write back</a>
          <button type="button" className={LINK} onClick={() => { setText(pasted ?? offer.text); setAgain(true); }}>They sent a new version</button>
          {beside && <Link href="/applications#beside" className={LINK}>See your offers beside each other</Link>}
        </div>
      </Band>
      {soon && wait && <LookUp part={wait} />}
      <div className="max-w-reading space-y-10">
        {settle.length > 0 && (
          <div><h3 className="text-lg font-semibold">Settle this before you sign</h3><Points items={settle} /></div>
        )}
        {kit.signs && <SignsNote signs={kit.signs} company={company} />}
        <div id="reply" >
          <h3 className="text-lg font-semibold">What to write back</h3>
          <p className="mt-3 whitespace-pre-line rounded-2xl px-5 py-4 shadow-ring">{offer.lever?.reply ?? offer.reply}</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <a href={`mailto:${encodeURIComponent(addressFor({}, kit.replies, people) ?? "")}?subject=${encodeURIComponent(`Your offer for ${application.title}`)}&body=${encodeURIComponent(offer.lever?.reply ?? offer.reply)}`} className={buttonVariants({ variant: "secondary" })}>Open in my email</a>
            <Copy text={offer.lever?.reply ?? offer.reply} what="what to write back" />
          </div>
          {reason && <GiveReason n={n} company={company} reason={reason} given={Boolean(offer.lever)} work={reasoning} />}
          {backing.length > 0 && <div className="mt-3 text-sm"><p className="font-medium">What backs you, if they ask why</p><ul className="mt-1 list-disc space-y-1 pl-5">{backing.map((proof) => <li key={proof}>{proof}</li>)}</ul></div>}
        </div>
        <div>
          <h3 className="text-lg font-semibold">When you have decided</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={saving} onClick={() => onStatus("Hired")}>We have both signed</Button>
            <Button variant="secondary" disabled={saving} onClick={decline}>I said no to this offer</Button>
          </div>
        </div>
      </div>
      <div>
        {rest.map((part) => <LookUp key={part.id} part={part} />)}
        <p className="mt-6 max-w-sentence text-sm text-quiet">Claude read this offer and can be wrong. Ask a lawyer about the legal parts before you sign.</p>
      </div>
    </div>
  );
}

/** Whether the reply says that they hold another offer. It says so only once they agree. */
function GiveReason({ n, company, reason, given, work }: { n: string; company: string; reason: Reason; given: boolean; work?: Work }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const leaveOut = async () => {
    const wrong = await send(`/api/applications/${n}`, "PATCH", { lever: null });
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  const wrong = problem ?? (work?.status === "failed" ? work.error : null) ?? null;
  return (
    <div className="mt-4 max-w-sentence" aria-live="polite">
      {isRunning(work) ? <p className="text-sm text-quiet">I am writing it again with your other offer. It takes less than half a minute.</p>
        : work?.status === "waiting" ? <p className="text-sm text-quiet">I write it again with your other offer once Claude is back.</p>
        : <>
          <p className="text-sm">{given ? `This says that you hold another offer${reason.better ? `, with ${reason.better}` : ""}. It does not say that it is from ${reason.company}.`
            : `You also have an offer from ${reason.company}. ${reason.better ? `I can tell ${company} that you hold another offer with ${reason.better}, and leave out who made it.` : `I found nothing in it that pays more than this one, so I would tell ${company} only that you hold another offer.`}`}</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={given ? leaveOut : async () => setProblem(await askAgent("reason", n, `${company}: your reply with your other offer`))}>{given ? "Leave my other offer out" : "Use it as a reason"}</Button>
        </>}
      {wrong && <Note className="mt-3" kind="problem" title={wrong} />}
    </div>
  );
}

/** One row for each thing: what it is, where it stands, and why. What is good news is not in the colour of a warning. */
const Points = ({ items }: { items: { what: string; why: string; state: string }[] }) => <ul className="rows">{items.map((item) => <li key={`${item.what}${item.state}`}><div className="flex items-baseline justify-between gap-6"><span className="font-medium">{item.what}</span><span className={cn("shrink-0 text-sm font-medium", item.state === "Better" ? "text-good" : /^(New|New words|Different)$/.test(item.state) ? "text-quiet" : "text-careful")}>{item.state}</span></div><p className="max-w-sentence text-sm text-quiet">{item.why}</p></li>)}</ul>;

const Questions = ({ list }: { list: string[] }) => <ul className="rows max-w-reading">{list.map((item) => <li key={item}>{item}</li>)}</ul>;
