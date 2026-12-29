"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { startPractice } from "@/components/interviews/start";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import type { Application, Kit, MoreTime, Person, Reason, Work } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { addressFor, answerWords, offerWait, unnamed } from "@/lib/applications.mjs";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "@/lib/cv/upload.mjs";
import { isNear, lastDay, longDay } from "@/lib/interviews/words.mjs";
import { asChanged, isNewVersion, money, moneyName, partsOf } from "@/lib/money.mjs";
import { mailLink } from "@/lib/mail-link.mjs";
import { againstNow, askAboutShares, dayOff, leftOut, monthly, sayNo, sayYes, sharesCount } from "@/lib/offers.mjs";
import { useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";
import { Band, Busy, send } from "./band";
import type { PayNotes } from "./application-screen";
import { Send, SentToday, unsent, Write } from "./message";
import { LookUp, type Part } from "./look-up";
import { Money, SignsNote, tied, Ties } from "./offer-figures";
import { openGiven } from "./paste-reply";
import { isRunning } from "./use-page-work";
import { Copy, Doubts } from "./words";

const SHORTEST_OFFER = 80;
const and = new Intl.ListFormat("en", { type: "conjunction" });

/** The offer: pasted or dropped, then what it comes to, what to settle and what to write back. The rest folds away. `named`: the pay they told this company. `backing`: work of theirs that supports asking for more. `short`: how far it is under their lowest and under the post. `time`: the day to ask for instead of theirs. `reason`: the other offer they could give as one. `beside`: I have read another offer too. `main`: nothing else on the page is more pressing. `onStatus`: they signed it, or said no. */
export function OfferPart({ application, kit, work, pay: mine, named, backing, short, time, reason, reasoning, beside, people, saving, onStatus, main = true }: { application: Application; kit: Kit | null; /** Reading it. */ work?: Work; pay: PayNotes | null; named: string | null; backing: string[]; short: string | null; time: MoreTime | null; reason: Reason | null; /** Writing the reply with it. */ reasoning?: Work; beside: boolean; people: Person[]; saving: boolean; onStatus: (next: string) => Promise<boolean>; main?: boolean }) {
  const { n, company, keeps } = application;
  const router = useRouter();
  const offer = kit?.offer;
  const [again, setAgain] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The newest offer they pasted as a message, when I have not read it as the offer.
  const pasted = kit?.replies?.find((reply) => reply.kind === "offer" && !reply.call && reply.at > (offer?.at ?? "") && isNewVersion(reply.text, offer?.text))?.text;
  const [text, setText] = useDraft(`offer-${n}`, work?.status, offer ? "" : pasted);
  // What they said on the phone, from the notes of those calls, is what the paper is held against.
  const onThePhone = kit?.replies?.filter(({ call, kept, scam }) => call && kept && !scam).flatMap(({ facts = [] }) => facts.map(({ says }) => says)).join("\n") ?? "";
  const [promised, setPromised] = useDraft(`promised-${n}`, work?.status, onThePhone);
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
  const read = async () => {
    if (text.trim().length < SHORTEST_OFFER) return setProblem("Paste the whole offer first.");
    if (text.trim().length > MAX_CV_SOURCE_CHARS) return setProblem(TOO_LONG);
    const wrong = await askAgent("offer", n, `${company}: read the offer`, { offer: text, promised });
    setProblem(wrong);
    if (!wrong) setAgain(false);
  };
  const decline = async () => {
    if (!(await onStatus("Discarded"))) return;
    // It is closed already. Without the reason the page asks for it.
    if (await send(`/api/applications/${n}/outcome`, "POST", { reason: "I turned the offer down" })) return;
    void askAgent("outcome", n, `${company}: save how it ended`);
    router.refresh();
  };
  /** I write the reply right after I have read their message. One about a test stands with the test. */
  const writing = isRunning(useWorkItem("reply", n)) && !(application.test && kit?.replies?.[0]?.test);
  const [unlogged, setUnlogged] = useState<string | null>(null);
  const sentIt = async () => {
    const wrong = await send("/api/followups/log", "POST", { appNum: application.row, company, role: application.title, channel: "Email", notes: "Your reply to the offer" });
    setUnlogged(wrong);
    if (!wrong) router.refresh();
  };
  const [starting, setStarting] = useState(false);
  const [unstarted, setUnstarted] = useState<string | null>(null);
  const rehearse = async () => {
    setStarting(true);
    setUnstarted(await startPractice(router, { round: "pay", n }));
    setStarting(false);
  };
  if (isRunning(work)) return <Busy title={`I am reading the offer from ${company}.`} seconds={60} />;
  if (work?.status === "waiting" && !offer) return <Band title={`The offer from ${company} waits for Claude.`} why={`${work.error ?? "Your Claude account is used up."} I read it by myself ${whenBack(work.error)}.`}><SwitchAccount /></Band>;
  if (!offer || !application.offer || again) {
    return (
      <form onSubmit={sends(read)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void take(e.dataTransfer.files[0]); }}>
        <Band title={offer ? "Their new version." : `${company} ${keeps ? "wants to keep you" : "made you an offer"}.`} why={`${offer ? "" : keeps ? "If they only told you, agree to nothing yet, and ask for it in writing with the day they want your answer. " : "Congratulations. If they only told you on the phone, thank them, agree to nothing yet, and ask for it in writing with the day they want your answer. "}Before you answer them, paste the letter or drop the file. I will tell you what it pays each month, what is missing and by when they want to hear from you.`}>
          <Field label="The offer" hint={`${offer && partsOf(text).length > 1 ? "Their message names only what changes, so the offer before it stands under it. " : ""}It is saved on this computer. I send it to Claude to read it, and to nobody else.`}><Textarea mic={false} value={text} readOnly={opening} onChange={(e) => { setText(e.target.value); setProblem(null); }} className="field-sizing-content max-h-64 min-h-24" /></Field>
          <details open={onThePhone !== ""}><summary className="text-sm font-medium">Did they promise you anything else?</summary><Field label="What they promised" hint="On a call or by email: pay, bonus, office days, start date." className="mt-2"><Textarea value={promised} onChange={(e) => setPromised(e.target.value)} className="field-sizing-content min-h-24" /></Field></details>
          {(problem ?? (work?.status === "failed" ? work.error : null)) && <Note kind="problem" title={problem ?? work?.error ?? ""} />}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant={main ? "primary" : "secondary"} disabled={opening}>{opening ? "Opening the file" : "Read it for me"}</Button>
            <Button variant="secondary" disabled={opening} aria-label="Choose a file with the offer" onClick={() => file.current?.click()}>Choose a file</Button>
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
  const { month, total, currency, sure, unsure, leaving, missing } = figures;
  const answer = application.answer_by;
  const asked = kit.messages?.find((message) => message.purpose === "more_time");
  // Once they name a day after it, that note is answered, and a new one can ask again.
  const later = asked && kit.replies?.some((reply) => reply.kept && !reply.scam && reply.answer_by && reply.at > asked.at) ? undefined : asked;
  const draft = unsent(kit, application);
  /** My reply to what they wrote after the offer. The first one asks for what that message settled, so it does not come back. */
  const newer = draft && draft !== later ? draft : null;
  const { answered } = application.offer;
  const wrote = offerWait(application);
  /** With a test open they wait for that, and I for their word on the offer. */
  const waiting = answered && (wrote !== null || (application.test !== null && !application.offer.asked));
  /** On the last days it is their turn again, whatever they wrote before. */
  const runsOut = Boolean(answer) && application.yours && /^to(day|morrow)/.test(answerWords(application));
  const abroad = figures.stock_terms?.in_total && !figures.stock ? figures.stock_terms.value : null;
  const settle = [
    ...offer.promised.filter((item) => item.state !== "in the offer").map((item) => ({ what: item.promise, why: item.note, state: item.state === "missing" ? "Not written" : "Written differently" })),
    ...application.offer.points.map((item) => ({ ...item, state: "Ask them" })),
    ...(missing && total ? [{ what: `The parts do not add up to ${money(total.amount, currency)}`, why: missing > 0 ? `What they list comes to ${money(missing, currency)} less. ${abroad ? `The rest may be the shares, which they state in ${moneyName(abroad.currency)}. Ask how much of the total they are.` : "Ask what the rest is."}` : `What they list comes to ${money(-missing, currency)} more. Ask which figure is right.`, state: "Ask them" }] : []),
    ...(leaving?.short_by ? [{ what: "They want you before you can leave", why: `If you resign today, your last day is ${longDay(leaving.last_day)}. They want you on ${leaving.short_by === 1 ? "that same day" : `${longDay(figures.start_on!)}, ${leaving.short_by - 1} ${leaving.short_by === 2 ? "day" : "days"} before it`}. Ask ${company} to move the start or pay for the buyout, and ask your employer if they allow one.`, state: "Ask both" }] : []),
    ...(leaving?.resign_by && !leaving.short_by && answer && leaving.resign_by < answer ? [{ what: "The start is close to the day you answer", why: `You have to give ${leaving.mine} days of notice, so a start on ${longDay(figures.start_on!)} means that you resign by ${longDay(leaving.resign_by)}. Ask ${company} for a start that is at least ${leaving.mine} days after you sign.`, state: "Ask them" }] : []),
    ...(!keeps && figures.start_on && dayOff(figures.start_on) ? [{ what: `The first day is ${dayOff(figures.start_on)}`, why: `Ask ${company} on which day they expect you, and whether your pay counts from ${longDay(figures.start_on)}.`, state: "Ask them" }] : []),
    ...[...(offer.settle ?? []), ...askAboutShares(figures.stock_terms)].map((item) => ({ ...item, state: "Ask them" })),
  ];
  const { changes } = application.offer;
  /** A day or two is all they have, so the note that asks for more time goes before everything else, until it is sent. Not when their new version settled everything: then the answer goes first. */
  const soon = Boolean(answer && isNear(answer) && time && !answered && (!later || later === draft)) && !(changes && !settle.length);
  const against = keeps ? againstNow({ ...application, offer: application.offer }) : [];
  // Where they work already there is no first day.
  const ties = { ...figures, answer_by: answer, ...(keeps && { start_on: null }) };
  const others = time?.others.length ? `${time.others.length > 3 ? `${time.others.length} other companies` : and.format(time.others)} ${time.others.length === 1 ? "has" : "have"} not decided yet` : time?.offers.length ? `You also have an offer from ${and.format(time.offers)}` : null;
  const wait: Part | null = time || later ? { id: "more-time", name: "Ask for more time", about: later ? null : others, open: soon || Boolean(later), body: (
    <div className="max-w-reading">
      {time && !later && <p className="mb-4 max-w-sentence text-quiet">{unnamed(`${company} wants`)} your answer by {lastDay(time.by)}. I can write a short note that asks them to wait. It does not say that you are talking to anyone else.</p>}
      {later && later === draft ? <Send key={later.at} application={application} replies={kit?.replies} message={later} people={people} main={main && soon} />
        : later ? <div className="space-y-3"><p className="text-quiet">{unnamed(`You asked ${company} for`)} more time. When they answer, paste it below and I will change the day.</p>{!answered && <SentToday application={application} />}</div>
        : <Write n={n} company={company} purpose="more_time" people={people} until={time!.until} main={main && soon} />}
    </div>
  ) } : null;
  const rest: Part[] = [
    { id: "money", name: "Where the money is", about: sure && month ? `${money(sure, currency)} in a full year for certain${figures.stock_terms && !sharesCount(figures) ? ", without the shares" : ""}` : null, body: (
      <div className="max-w-reading space-y-6">
        <Money figures={figures} />
        {known.length > 0 && <div><h3 className="font-semibold">To compare it with</h3><dl className="rows">{known.map(([name, figure]) => <div key={name} className="flex justify-between gap-6 text-sm"><dt>{name}</dt><dd className="text-right font-medium">{figure}</dd></div>)}</dl></div>}
      </div>
    ) },
    ...(tied(ties) ? [{ id: "ties", name: "Dates and ties", about: ties.start_on && `Start on ${longDay(ties.start_on)}`, body: <Ties figures={ties} at={application.answer_at} company={company} /> }] : []),
    ...(wait && !soon ? [wait] : []),
    { id: "call", name: "Practise the call", body: (
      <div>
        <p className="mb-4 max-w-sentence text-quiet">I play the recruiter. They know this offer and what is still open, and I never tell them the lowest you would take. Afterwards I show you what to say better.</p>
        {unstarted && <Note className="mb-4" kind="problem" title={unstarted} />}
        <Button variant="secondary" disabled={starting} onClick={rehearse}>{starting ? "Starting" : "Practise with me"}</Button>
      </div>
    ) },
    { id: "clauses", name: "What it says, clause by clause", body: <div className="max-w-reading space-y-6"><div><p>{offer.summary}</p><ul className="mt-3 divide-y divide-line">{offer.clauses.map((clause) => <li key={clause.quote}><details><summary className="py-3"><span className="font-semibold">{clause.about}.</span> {clause.says}</summary><blockquote className="pb-3 pl-5 text-sm text-quiet">&ldquo;{clause.quote}&rdquo;</blockquote></details></li>)}</ul></div><Questions title="What you could ask them" list={offer.questions_for_them} /><Questions title="What to ask a lawyer" list={offer.lawyer_questions} /><Button variant="secondary" onClick={() => { setText(pasted ?? offer.text); setAgain(true); }}>They sent a new version</Button></div> },
  ];
  return (
    <div className="space-y-10">
      {unread && <Note kind="problem" title="I could not read the new version of their offer." action={<Button size="sm" variant="secondary" onClick={() => setAgain(true)}>Try again</Button>}>{unread}</Note>}
      {pasted && !unread && <Note title={unnamed(`${company} has changed the offer since.`)} action={<Button size="sm" variant="secondary" onClick={() => { setText(asChanged(pasted, offer.text)); setAgain(true); }}>Read the new version</Button>}>What follows is still about the version before.</Note>}
      {changes && (
        <div className="max-w-reading">
          <h2 className="text-lg font-semibold">What changed since their last version</h2>
          {changes.length ? <Points items={changes} /> : <p className="mt-1 text-quiet">I find no difference in the pay, the dates or the clauses.</p>}
        </div>
      )}
      <Band
        title={month ? `About ${monthly(month)} a month in your bank.` : sure ? `You can count on ${money(sure, currency)} a year.` : "I could not find what it pays in the offer."}
        why={<>{[soon && `They want your answer by ${answerWords(application)}.`, short].filter(Boolean).map((line) => <span key={String(line)} className="mb-1 block font-medium text-careful">{line}</span>)}{[month ? total && `They call it ${money(total.amount, currency)} a year.` : unsure > 0 && `Another ${money(unsure, currency)} comes only if they pay all of the variable part.`, !month && leftOut(figures), wrote ?? (answer && !soon && (answer < new Date().toLocaleDateString("en-CA") ? `They wanted your answer by ${lastDay(answer)}, so ask if it still stands.` : `They want your answer by ${answerWords(application)}.`)), settle.length ? "Settle a few things in writing before you sign." : "I found nothing missing from what they promised."].filter(Boolean).join(" ")}{beside && <> <Link href="/applications#beside" className="link">See it beside your other offers</Link></>}</>}
      />
      {soon && wait && <LookUp part={wait} />}
      <div className="max-w-reading space-y-10">
        {against.length > 0 && <div><h3 className="text-lg font-semibold">What it changes for you</h3><Points items={against} /></div>}
        {kit.signs && <SignsNote signs={kit.signs} company={company} />}
        <div>
          <h3 className="text-lg font-semibold">{waiting && !newer && !writing ? unnamed(runsOut ? `${company} wants your answer by ${answerWords(application)}` : `You are waiting for ${company}`) : application.test ? "Your reply about the offer" : "Your reply to them"}</h3>
          {soon && <p className="mt-1 max-w-sentence text-sm font-medium">Send the note above first. This one can wait for their answer.</p>}
          {newer ? <div className="mt-3"><Send key={newer.at} application={application} replies={kit.replies} message={newer} people={people} main={main && !soon} /></div>
            : writing ? <p data-said data-wait className="mt-1 text-quiet">I am writing it now. It takes about half a minute.</p>
            : waiting ? <div className="mt-1 space-y-3"><p className="max-w-sentence text-quiet">{unnamed(`When ${company} answers`)}, <a href="#wrote" className="link">paste it here</a>. I tell you what it means and write your next reply.</p><SentToday application={application} /></div>
            : answered ? <div className="mt-3"><Write n={n} company={company} purpose="reply" people={people} received={kit.replies?.find((reply) => reply.kept && reply.answer && !reply.test)?.text} main={main && !soon} /></div>
            : <>
              {/* Hart, Bear and Ren 2024, doi 10.1016/j.obhdp.2024.104319: 1.73 of 26.9 offers, as the managers remembered it. */}
              {!keeps && Boolean(offer.settle?.length) && <p className="mt-1 max-w-sentence text-sm text-quiet">Asking once rarely costs an offer. Managers in <a href="https://phys.org/news/2024-07-job.html" target="_blank" rel="noreferrer" className="link">one study</a> remembered making about 27 offers each, and taking back fewer than two after somebody asked for more.</p>}
              <p className="mt-3 whitespace-pre-line rounded-2xl px-5 py-4 shadow-ring">{offer.lever?.reply ?? offer.reply}</p>
              <Doubts claims={(offer.lever ?? offer).doubts} />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <a href={mailLink({ to: addressFor({}, kit.replies, people), subject: `Your offer for ${application.title}`, body: offer.lever?.reply ?? offer.reply })} className={buttonVariants({ variant: main && !soon ? "primary" : "secondary" })}>Open in my email</a>
                <Button variant="secondary" onClick={sentIt}>I sent it</Button>
                <span className="px-3"><Copy text={offer.lever?.reply ?? offer.reply} what="your reply" /></span>
              </div>
              {unlogged && <Note className="mt-3" kind="problem" title={unlogged} />}
              {reason && <GiveReason n={n} company={company} reason={reason} given={Boolean(offer.lever)} work={reasoning} />}
            </>}
          {backing.length > 0 && (newer || !answered) && <div className="mt-3 text-sm"><p className="font-medium">What backs you, if they ask why</p><ul className="mt-1 list-disc space-y-1 pl-5">{backing.map((proof) => <li key={proof}>{proof}</li>)}</ul></div>}
        </div>
        {settle.length > 0 && (
          <div><h3 className="text-lg font-semibold">Settle this before you sign</h3><Points items={settle} /></div>
        )}
        <div>
          <h3 className="text-lg font-semibold">When you have decided</h3>
          <p className="mt-1 max-w-sentence text-sm text-quiet">{keeps ? "If you stay, say yes to them first. Once you have it in writing, tell me here, and I stop looking for jobs." : "Say yes to them first. When you have both signed, tell me here, and I stop looking for jobs."} I read this offer with Claude, and we can be wrong. Ask a lawyer about the legal parts before you sign.</p>
          <Words title={settle.length ? "How to say yes, once the points above are settled" : "How to say yes"} text={sayYes({ ...application, offer: application.offer })} what="how to say yes">{settle.length > 0 && <p className="mt-3 max-w-sentence text-sm font-medium">This says yes to the offer as they wrote it. Settle the points above first, or it says yes without them.</p>}</Words>
          <Words title="How to say no" text={sayNo(keeps)} what="how to say no" />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={saving} onClick={() => onStatus("Hired")}>{keeps ? "I am staying" : "We have both signed"}</Button>
            <Button variant="secondary" disabled={saving} onClick={decline}>I said no to this offer</Button>
          </div>
          <p className="mt-3 max-w-sentence text-sm text-quiet">{keeps ? "If you said yes in a talk, wait until you have it in writing before you turn anything else down." : "If you said yes on the phone, wait until both of you have signed before you resign or turn anything else down."}</p>
        </div>
      </div>
      {/* The parts of the page go on right under these, with a line of their own. */}
      <div className="*:last:border-b-0!">{rest.map((part) => <LookUp key={part.id} part={part} />)}</div>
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

/** A message that is always the same few words, to copy when they need it. */
const Words = ({ title, text, what, children }: { title: string; text: string; what: string; children?: React.ReactNode }) => <details className="mt-3"><summary className="text-sm font-medium">{title}</summary>{children}<p className="mt-3 rounded-2xl px-5 py-4 shadow-ring">{text}</p><div className="mt-3"><Copy text={text} what={what} /></div></details>;

/** One row for each thing: what it is, where it stands, and why. What is good news is not in the colour of a warning. */
const Points = ({ items }: { items: { what: string; why: string; state: string; link?: { name: string; url: string } }[] }) => <ul className="rows">{items.map((item) => <li key={`${item.what}${item.state}`}><div className="flex items-baseline justify-between gap-6"><span className="font-medium">{item.what}</span><span className={cn("shrink-0 text-sm font-medium", item.state === "Better" ? "text-good" : /^(New|New words|Different)$/.test(item.state) ? "text-quiet" : "text-careful")}>{item.state}</span></div><p className="max-w-sentence text-sm text-quiet">{item.why}{item.link && <> <a href={item.link.url} target="_blank" rel="noreferrer" className="link">{item.link.name}</a></>}</p></li>)}</ul>;

const Questions = ({ title, list }: { title: string; list: string[] }) => (list.length ? <div><h3 className="font-semibold">{title}</h3><ul className="rows">{list.map((item) => <li key={item}>{item}</li>)}</ul></div> : null);
