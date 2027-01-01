"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { startPractice } from "@/components/interviews/start";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Application, Kit, MoreTime, Person, Reason, Work } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { addressFor, offerTurn, offerWait, toWhom, unnamed, YES_REPLY } from "@/lib/applications.mjs";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "@/lib/cv/upload.mjs";
import { isNear, longDay } from "@/lib/interviews/words.mjs";
import { asChanged, money, moneyName, partsOf, tidyPay } from "@/lib/money.mjs";
import { mailLink } from "@/lib/mail-link.mjs";
import { againstNow, askAboutShares, askedIn, askTime, dayOff, isToSign, leftOut, monthly, notSalary, notYet, officeOnce, overLimit, payFor, phoneWords, restIsSame, sayAloud, sayNo, sayYes, settledOnPhone, sharesCount, weekAfter, onThePhone, paysNotice, unreadOffer } from "@/lib/offers.mjs";
import { asMessage, languageOf, saysIn } from "@/lib/their-language.mjs";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";
import { Band, Busy, send, today } from "./band";
import type { PayNotes } from "./application-screen";
import { Send, SentToday, THEN, unsent, Write } from "./message";
import { LookUp, type Part } from "./look-up";
import { Money, SignsNote, tied, Ties } from "./offer-figures";
import { openGiven } from "./paste-reply";
import { isRunning } from "./use-page-work";
import { Copy, Doubts } from "./words";

const SHORTEST_OFFER = 80;
/** What the log calls it, so that I know what they wait for. The first is a rule of agent/timeline.mjs too. */
const MORE_TIME = "Asking for more time";
const and = new Intl.ListFormat("en", { type: "conjunction" });

/** The offer: pasted or dropped, then what it comes to, what to settle and what to write back. The rest folds away. `named`: the pay they told this company. `backing`: work of theirs that supports asking for more. `short`: how far it is under their lowest. `standing`: how it stands against what they want, the post and what they earn now. `time`: the day to ask for instead of theirs. `reason`: the other offer they could give as one. `beside`: I have read another offer too. `main`: nothing else on the page is more pressing. `onStatus`: they signed it, or said no. */
export function OfferPart({ application, kit, work, pay: mine, named, backing, short, standing, time, reason, reasoning, beside, people, me, saving, onStatus, main = true }: { application: Application; kit: Kit | null; /** Reading it. */ work?: Work; pay: PayNotes | null; named: string | null; backing: string[]; short: string | null; standing: string | null; time: MoreTime | null; reason: Reason | null; /** Writing the reply with it. */ reasoning?: Work; beside: boolean; people: Person[]; /** Their own name. */ me?: string; saving: boolean; onStatus: (next: string) => Promise<boolean>; main?: boolean }) {
  const { n, company, keeps } = application;
  const router = useRouter();
  const offer = kit?.offer;
  const [again, setAgain] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The newest offer they pasted as a message, when I have not read it as the offer.
  const pasted = unreadOffer(kit)?.text;
  const [text, setText] = useDraft(`offer-${n}`, work?.status, offer ? "" : pasted);
  // What they said on the phone, from the notes of those calls, is what the paper is held against.
  const [noted, pays] = [onThePhone(kit), paysNotice(kit)];
  const [promised, setPromised] = useDraft(`promised-${n}`, work?.status, noted);
  const [opening, setOpening] = useState(false);
  const [over, setOver] = useState(false);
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
    router.refresh();
  };
  /** I write the reply right after I have read their message. One about a test stands with the test. */
  const writing = isRunning(useWorkItem("reply", n)) && !(application.test && kit?.replies?.[0]?.test);
  /** Which of their three answers is open. Undefined until they press one. */
  const [pressed, press] = useState<Answer | null>();
  const [day, setDay] = useState<string>();
  const log = async (notes: string) => {
    const wrong = await send("/api/followups/log", "POST", { appNum: application.row, company, role: application.title, channel: "Email", notes });
    if (wrong) return wrong;
    press(null);
    router.refresh();
    return null;
  };
  const [starting, setStarting] = useState(false);
  const [unstarted, setUnstarted] = useState<string | null>(null);
  const rehearse = async () => {
    setStarting(true);
    setUnstarted(await startPractice(router, { round: "pay", n }));
    setStarting(false);
  };
  if (isRunning(work)) return <Busy title={`I am reading the offer from ${company}.`} seconds={60} />;
  if (work?.status === "waiting" && !offer) return <Band title={`The offer from ${company} waits for Claude.`} why={`${work.error ?? "Your Claude plan is used up."} I read it by myself ${whenBack(work.error)}.`}><SwitchAccount /></Band>;
  if (!offer || !application.offer || again) {
    return (
      <form onSubmit={sends(read)} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
        <Band title={offer ? "Their new version." : application.spoken ? "When it comes in writing, paste it here." : `${company} ${keeps ? "wants to keep you" : "made you an offer"}.`} why={application.spoken ? "I tell you what it pays each month, what is missing and by when they want an answer." : `${offer || keeps ? "" : "Congratulations. "}Before you answer, paste the letter or drop the file. I tell you what it pays each month, what is missing and by when they want an answer.`}>
          {!offer && !application.spoken && <p>Did they only tell you? Thank them, agree to nothing yet, and <Link href={`/applications/call?n=${n}`} className="link">tell me what they said</Link>. I write the note that asks for it in writing.</p>}
          <Field label="The offer" hint={`${offer && partsOf(text).length > 1 ? "Their message names only what changes, so the offer before it stands under it. " : ""}It is saved on this computer. Only Claude gets the text, to read it.`}><Textarea mic={false} value={text} readOnly={opening} onChange={(e) => { setText(e.target.value); setProblem(null); }} className={cn("field-sizing-content max-h-64 min-h-24", over && "border-accent")} /></Field>
          <details open={noted !== ""}><summary className="text-sm font-medium">Did they promise you anything else?</summary><Field label="What they promised" hint="On a call or by email: pay, bonus, office days, start date." className="mt-2"><Textarea value={promised} onChange={(e) => setPromised(e.target.value)} className="field-sizing-content min-h-24" /></Field></details>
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
  const { figures: letter, phone } = application.offer;
  /** The offer as it stands now: the letter, with what they said on the phone in it. The money of the letter itself stays with the letter. */
  const now = phone?.figures ?? letter;
  const inWords = (of: typeof letter) => [of.fixed && `${money(of.fixed, of.currency)} fixed`, of.total && `${money(of.total.amount, of.currency)} in all`].filter(Boolean).join(", ") || null;
  const known = ([[phone?.fixed ? "This offer, in the letter" : "This offer", inWords(letter)], ["This offer, on the phone", phone?.fixed ? inWords(phone.figures) : null], ["The post says", kit?.evaluation?.pay.stated], [mine?.left ? "You earned before" : "You earn now", mine?.now], ["You told them", named], ["You ask for", mine?.goal], ["You would be happy with", mine?.happy], ["You will not take less than", mine?.floor]] as const).flatMap(([name, figure]) => (figure ? [[name, tidyPay(figure, {})] as const] : []));
  const unread = work?.status === "failed" ? work.error : null; // the new version, whose words are still in the box
  const figures = letter;
  const { month, total, currency, sure, unsure, missing } = figures;
  const { leaving, start_on: start } = now;
  const { answer_by: answer, agreed } = application;
  const turn = offerTurn(application);
  const draft = unsent(kit, application);
  /** The note for more time that I wrote before the words for it were always there. */
  const timeNote = draft?.purpose === "more_time" ? draft : null;
  /** My reply to what they wrote after the offer. The first one asks for what that message settled, so it does not come back. */
  const newer = draft && !timeNote ? draft : null;
  const { answered } = application.offer;
  /** With a test open they wait for that, and I for their word on the offer. */
  const waiting = answered && (offerWait(application) !== null || (application.test !== null && !application.offer.asked));
  const abroad = figures.stock_terms?.in_total && !figures.stock ? figures.stock_terms.value : null;
  /** What I read in it, which my reply asks for, and what the code finds, which the reply is never told of. */
  const reply = offer.lever?.reply ?? offer.reply;
  const spokenOf = settledOnPhone(phone);
  const found: Point[] = officeOnce([
    ...offer.promised.filter((item) => item.state !== "in the offer" && !restIsSame(item.promise)).map((item) => ({ what: item.promise, why: item.note, state: item.state === "missing" ? "Not written" : "Written differently" })),
    ...(offer.disagree ?? []).map(({ about, says, quote, against, other }) => ({ what: about, why: says, state: against === "post" ? "Not as in the post" : "Says two things", quotes: [["The offer", quote], [against === "post" ? "The post" : "And also", other]] as [string, string][] })),
    ...(offer.week ? [{ what: "How many days are in the office?", why: `${offer.week.from} ${offer.week.office} days in the office, and ${offer.week.home_from} ${offer.week.home} days at home. Both cannot be right, so my reply asks which it is.` }] : []),
    ...(offer.settle ?? []),
  ].filter((point) => !spokenOf(point)));
  const mineToo: Point[] = [
    ...application.offer.points,
    ...(missing && total ? [{ what: `The parts do not add up to ${money(total.amount, currency)}`, why: missing > 0 ? `What they list comes to ${money(missing, currency)} less. ${abroad ? `The rest may be the shares, which they state in ${moneyName(abroad.currency)}. Ask how much of the total they are.` : "Ask what the rest is."}` : `What they list comes to ${money(-missing, currency)} more. Ask which figure is right.` }] : []),
    ...(leaving?.short_by ? [{ what: "They want you before you can leave", why: `${leaving.resigned ? "Your last day where you work now is" : "If you resign today, your last day is"} ${longDay(leaving.last_day)}. They want you on ${leaving.short_by === 1 ? "that same day" : `${longDay(start!)}, ${leaving.short_by - 1} ${leaving.short_by === 2 ? "day" : "days"} before it`}. ${pays ? `They ${pays.by === "phone" ? "told you" : "write"} that they pay ${payFor(pays, "the rest of your notice")}.${overLimit(pays)} Ask ${company} for a later start too, in case your employer needs you for all of it.` : `Ask ${company} to move the start or pay for the buyout, and ask your employer if they allow one.`}` }] : []),
    ...(leaving?.resign_by && !leaving.short_by && answer && leaving.resign_by < answer ? [{ what: "The start is close to the day you answer", why: `You have to give ${leaving.mine} days of notice, so a start on ${longDay(start!)} means that you resign by ${longDay(leaving.resign_by)}. ${leaving.resign_by >= today() ? `Sign and resign by then, or ask ${company} for a later start.` : `Ask ${company} for a later start.`}` }] : []),
    ...(!keeps && start && dayOff(start) ? [{ what: `The first day is ${dayOff(start)}`, why: `Ask ${company} on which day they expect you, and whether your pay counts from ${longDay(start)}.` }] : []),
    ...askAboutShares(figures.stock_terms),
  ];
  // Some of it the reply does ask for, and then it does not leave it out.
  const [inReply, besides] = [[...found, ...mineToo.filter((point) => askedIn(point, reply))], mineToo.filter((point) => !askedIn(point, reply))];
  const settle = [...inReply, ...besides];
  const { changes } = application.offer;
  const writable = !agreed && !(application.message && "purpose" in application.message && application.message.purpose === "withdraw") && Boolean(newer || writing || !waiting);
  /** The reply on the page is the one I wrote with the offer. */
  const asking = writable && !newer && !writing && !answered && !phone;
  /** They said more on the phone than the letter has, and nobody has asked for it in writing. */
  const askForLetter = Boolean(phone) && !phone!.asked && !agreed && writable;
  const askedTime = Boolean(application.waits?.time);
  const until = day ?? time?.until ?? (answer ? weekAfter(answer) : "");
  /** They can ask for a later day while the one they have is still ahead, once. */
  const canWait = Boolean(timeNote || (answer && answer >= today() && !askedTime));
  /** A day or two is all they have, so the note that asks for more time goes before everything else. Not when their new version has all that I asked for: then the answer goes first. */
  const soon = canWait && Boolean(answer && isNear(answer) && time) && !answered && !(changes && !inReply.length);
  const open = pressed === undefined ? (soon || timeNote ? "time" : null) : pressed;
  const against = keeps ? againstNow({ ...application, offer: application.offer }) : [];
  // Where they work already there is no first day.
  const ties = { ...figures, start_on: start, leaving, answer_by: answer, ...(keeps && { start_on: null }) };
  const others = time?.others.length ? `${time.others.length > 3 ? `${time.others.length} other companies` : and.format(time.others)} ${time.others.length === 1 ? "has" : "have"} not decided yet.` : time?.offers.length ? `You also have an offer from ${and.format(time.offers)}.` : null;
  const theirs = languageOf(offer.text);
  const offers = kit.replies?.filter(({ kind }) => kind === "offer");
  const mail = (text: string) => asMessage(text, { to: toWhom({ company, replies: offers?.length ? offers : kit.replies }, "more_time")?.name, me }, theirs);
  const message = { to: addressFor({}, offers, people) ?? addressFor({}, kit.replies, people), subject: saysIn(theirs)?.offer(application.title) ?? `Your offer for ${application.title}`, saving };
  const yes = sayYes({ ...application, offer: application.offer }, theirs, isToSign(offer.text));
  const answers: [Answer, string][] = [...(agreed ? [] : [["yes", "Say yes"] as [Answer, string]]), ["no", "Say no"], ...(canWait ? [["time", "Ask for more time"] as [Answer, string]] : [])];
  const signed = <Button variant={agreed && main && !open ? "primary" : "secondary"} disabled={saving} onClick={() => onStatus("Hired")}>{keeps ? "I am staying" : "We have both signed"}</Button>;
  const newVersion = (words: string) => { setText(words); setAgain(true); };
  const aloud = sayAloud(reply, phone);
  const lines: Part[] = [
    { id: "money", name: "What the offer says", about: sure && month ? `${money(sure, currency)} in a full year for certain${figures.stock_terms && !sharesCount(figures) ? ", without the shares" : ""}` : null, body: (
      <div className="space-y-10">
        <section><h3 className="mb-1 font-semibold">Where the money is</h3><Money figures={figures} /></section>
        {known.length > 0 && <section><h3 className="font-semibold">To compare it with</h3><dl className="rows">{known.map(([name, figure]) => <div key={name} className="flex justify-between gap-6 text-sm"><dt>{name}</dt><dd className="text-right font-medium">{figure}</dd></div>)}</dl></section>}
        {tied(ties) && <section><h3 className="font-semibold">Dates and ties</h3><Ties figures={ties} at={application.answer_at} company={company} /></section>}
        <section><h3 className="font-semibold">Clause by clause</h3><p className="mt-3">{offer.summary}</p><ul role="list" className="mt-3 divide-y divide-line">{offer.clauses.map((clause) => <li key={clause.quote}><details><summary className="py-3"><span className="font-semibold">{clause.about}.</span> {clause.says}</summary><blockquote className="pb-3 pl-5 text-sm text-quiet">&ldquo;{clause.quote}&rdquo;</blockquote></details></li>)}</ul></section>
        <Questions title="What you could ask them" list={offer.questions_for_them} />
        <Questions title="What to ask a lawyer" list={offer.lawyer_questions} />
        <Button variant="secondary" onClick={() => newVersion(pasted ?? offer.text)}>They sent a new version</Button>
      </div>
    ) },
    { id: "call", name: "What to say on the phone", body: (
      <div className="space-y-6">
        {aloud.length > 0 && <div className="space-y-2 text-lg">{aloud.map((line) => <p key={line} className="text-pretty">&ldquo;{line}&rdquo;</p>)}</div>}
        {backing.length > 0 && <div><h3 className="font-semibold">What backs you, if they ask why</h3><ul className="mt-1 list-disc space-y-1 pl-5">{backing.map((proof) => <li key={proof}>{proof}</li>)}</ul></div>}
        <p className="text-quiet">Practise it first. I play the recruiter. They know this offer and what is still open, and I never tell them the lowest you would take. Afterwards I show you what to say better.</p>
        {unstarted && <Note kind="problem" title={unstarted} />}
        <Button variant="secondary" disabled={starting} onClick={rehearse}>{starting ? "Starting" : "Practise the call"}</Button>
      </div>
    ) },
  ];
  return (
    <div className="space-y-10">
      {unread && <Note kind="problem" title="I could not read the new version of their offer." action={<Button size="sm" variant="secondary" onClick={() => (pasted && !text.trim() ? newVersion(asChanged(pasted, offer.text)) : setAgain(true))}>Try again</Button>}>{unread}</Note>}
      {pasted && !unread && <Note title={unnamed(`${company} has changed the offer since.`)} action={work?.status !== "waiting" && <Button size="sm" variant="secondary" onClick={() => newVersion(asChanged(pasted, offer.text))}>Read the new version</Button>}>{work?.status === "waiting" && "I read the new version first. "}What follows is still about the version before.</Note>}
      <Band title={turn.title} why={askForLetter ? "What they said on the phone is not in their letter yet. Ask for the new letter before you say yes." : turn.why || (asking && !soon && inReply.length > 0 ? notYet(settle.length) : "")}>
        <div>
          {phone && <p className="text-pretty text-2xl font-semibold tabular-nums">On the phone: {phoneWords(phone)}.</p>}
          {phone?.fixed ? <p className="text-quiet">Not in writing yet. The letter says {letter.fixed ? `${money(letter.fixed, currency)} fixed` : "something else"}{month && `, about ${monthly(month)} a month`}.</p>
            : phone ? <p className="text-quiet">Not in writing yet.{month && ` The letter comes to about ${monthly(month)} a month in your bank.`}</p>
            : month ? <><p className="text-2xl font-semibold tabular-nums">About {monthly(month)}</p><p className="text-quiet">a month in your bank.{total && ` They call it ${money(total.amount, currency)} a year.`}</p></>
            : sure ? <><p className="text-2xl font-semibold tabular-nums">{money(sure, currency)}</p><p className="text-quiet">a year that you can count on. {notSalary(figures)}{unsure > 0 && ` Another ${money(unsure, currency)} comes only if they pay all of the variable part.`} {leftOut(figures)}</p></>
            : <p className="font-medium">{total ? `They call it ${money(total.amount, currency)} a year. Part of it is not certain, and they do not say how much, so ask them what is fixed.` : "I could not find what it pays in the offer."}</p>}
          {standing && <p className="mt-2 text-pretty">{standing}</p>}
          {short && <p className="mt-2 font-medium text-careful">{short}</p>}
          {beside && <p className="mt-2 text-sm"><Link href="/applications/offers" className="link-alone">See it beside your other offers</Link></p>}
        </div>
        <div role="group" aria-label="Your answer" className={agreed ? "flex flex-wrap gap-2" : cn("grid gap-2", answers.length === 2 ? "@sentence:grid-cols-2" : "@sentence:grid-cols-3")}>
          {agreed && signed}
          {answers.map(([id, name]) => <Button key={id} variant="secondary" aria-expanded={open === id} onClick={() => press(open === id ? null : id)} className="aria-expanded:bg-wash aria-expanded:text-link">{name}</Button>)}
        </div>
        {open === "yes" && !agreed && !yes && <p className="text-pretty font-medium">Ask for the new letter first. A yes now is a yes to the letter as it is, without what they said on the phone.</p>}
        {open === "yes" && !agreed && yes && (
          <Ready {...message} text={mail(yes)} what="how to say yes" main={main && !askForLetter} onSent={() => log(YES_REPLY)} after={signed}>
            {phone && <p className="text-pretty font-medium text-careful">This says yes to what they said on the phone. {phone.also.length > 0 && <>It leaves out: {phone.also.join(" ")} </>}Their letter does not have it yet, so it is safer to ask for the new letter first.</p>}
            {!phone && settle.length > 0 && <p className="text-pretty font-medium text-careful">This says yes to the offer as they wrote it. Settle the points below first, or it says yes without them.</p>}
            <p className="text-pretty text-quiet">{keeps ? "If you said yes in a talk, wait until you have it in writing before you turn anything else down." : "Until both of you have signed, keep any job you have and turn nothing else down."}</p>
          </Ready>
        )}
        {open === "no" && <Ready {...message} text={mail(sayNo(keeps, theirs))} what="how to say no" main={main} onSent={decline}><p className="text-quiet">When you say that you sent it, I close this application.</p></Ready>}
        {open === "time" && (timeNote ? <Send key={timeNote.at} application={application} replies={kit.replies} message={timeNote} people={people} main={main} />
          : canWait && (
            <Ready {...message} text={mail(askTime(until, keeps, theirs))} what="how to ask for more time" main={main} onSent={() => log(MORE_TIME)}>
              {others && <p className="text-pretty text-quiet">{others} The note does not say so.</p>}
              <Field label="Ask for time until" className="max-w-field"><Input type="date" required min={today()} value={until} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} /></Field>
            </Ready>
          ))}
        <SentToday application={application} />
      </Band>
      {kit.signs && <SignsNote signs={kit.signs} company={company} />}
      {phone && (
        <section>
          <h2 className="text-lg font-semibold">What they said on the phone</h2>
          <Points items={[...phone.terms.map(({ what, says, letter }) => ({ what: `${what}: ${says}`, why: letter ? `The letter says ${letter}.` : "The letter does not say.", state: "Not in writing" })), ...phone.also.map((says) => ({ what: says, why: "", state: "Not in writing" }))]} />
          <p className="mt-3 text-sm text-quiet">I hold the new letter against this once you paste it.</p>
          {!askForLetter && <Button className="mt-3" variant={main && !open ? "primary" : "secondary"} onClick={() => newVersion("")}>Paste the new letter</Button>}
        </section>
      )}
      {changes && !phone && (
        <section>
          <h2 className="text-lg font-semibold">What changed since their last version</h2>
          {changes.length ? <Points items={changes} /> : <p className="mt-1 text-quiet">I find no difference in the pay, the dates or the clauses.</p>}
        </section>
      )}
      {against.length > 0 && <section><h2 className="text-lg font-semibold">What it changes for you</h2><Points items={against} /></section>}
      {/* While they have to answer there is nothing to write, and "Messages" takes what they send. */}
      {writable && (
        <section>
          <h2 className="text-lg font-semibold">{askForLetter ? "Ask for the new letter" : application.test ? "Your reply about the offer" : "Your reply to them"}</h2>
          {soon && <p className="mt-1 text-sm font-medium">Ask for more time first. This one can wait for their answer.</p>}
          {newer ? <div className="mt-3"><Send key={newer.at} application={application} replies={kit.replies} message={newer} people={people} main={main && !open} /></div>
            : writing ? <p data-said data-wait className="at-work mt-1 text-quiet">I am writing it now. <Takes seconds={30} /></p>
            : answered || phone ? <div className="mt-3"><Write n={n} company={company} purpose="reply" people={people} received={phone?.text ?? kit.replies?.find((reply) => reply.kept && reply.answer && !reply.test)?.text} main={main && !open} /></div>
            : <>
              {/* Hart, Bear and Ren 2024, doi 10.1016/j.obhdp.2024.104319: 1.73 of 26.9 offers, as the managers remembered it. */}
              {!keeps && Boolean(offer.settle?.length) && <p className="mt-1 text-sm text-quiet">Asking once rarely costs an offer. Managers in <a href="https://phys.org/news/2024-07-job.html" target="_blank" rel="noreferrer" className="link">one study</a> remembered making about 27 offers each, and taking back fewer than two after somebody asked for more.</p>}
              <div className="mt-3"><Ready {...message} text={reply} what="your reply" main={main && !open} onSent={() => log("Your reply to the offer")} doubts={<Doubts claims={(offer.lever ?? offer).doubts} />} /></div>
              {reason && <GiveReason n={n} company={company} reason={reason} given={Boolean(offer.lever)} work={reasoning} />}
            </>}
        </section>
      )}
      {settle.length > 0 && (
        <section id="settle" className="scroll-mt-6">
          <h2 className="text-lg font-semibold">Settle this before you sign</h2>
          {asking && besides.length > 0
            ? <>{inReply.length > 0 && <Points items={inReply} />}<p className="mt-4 font-medium">My reply leaves these out. Add a line about each to your email, or ask on the phone.</p><Points items={besides} /></>
            : <Points items={settle} />}
        </section>
      )}
      <p className="text-sm text-quiet">I read this offer with Claude, and we can be wrong. Ask a lawyer about the legal parts before you sign.</p>
      {/* The parts of the page go on right under these, with a line of their own. */}
      <div className="-mb-10 *:last:border-b-0!">{lines.map((part) => <LookUp key={part.id} part={part} />)}</div>
    </div>
  );
}

type Answer = "yes" | "no" | "time";

/** A message in words that are ready. They read it, open it in their own mail, and say that it went. I never send it. `after`: what else they can say then. */
function Ready({ to, subject, text, what, main, saving, onSent, doubts, after, children }: { to: string | null; subject: string; text: string; what: string; main: boolean; saving: boolean; onSent: () => Promise<string | null | undefined | void>; doubts?: React.ReactNode; after?: React.ReactNode; children?: React.ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  const mail = mailLink({ to, subject, body: text });
  const keys = useCommand(main && { id: "open", title: "Open in my email", main: true, run: () => { location.href = mail; } });
  return (
    <div className="rounded-2xl bg-page px-5 py-4 shadow-ring">
      {children && <div className="mb-4 space-y-3 text-sm">{children}</div>}
      <p className="whitespace-pre-line break-words">{text}</p>
      {doubts}
      <p className="mt-4 text-sm text-quiet [overflow-wrap:anywhere]">{to ? `It goes to ${to}.` : "I do not have their address, so you put it in yourself."} {THEN}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a href={mail} aria-keyshortcuts={keys} className={buttonVariants({ variant: main ? "primary" : "secondary" })}>Open in my email</a>
        <Button variant="secondary" disabled={saving} onClick={async () => setProblem((await onSent()) || null)}>I sent it</Button>
        {after}
        <span className="px-3"><Copy text={text} what={what} /></span>
      </div>
      {problem && <Note className="mt-4" kind="problem" title={problem} />}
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
      {isRunning(work) ? <p className="at-work text-sm text-quiet">I am writing it again with your other offer. <Takes seconds={30} /></p>
        : work?.status === "waiting" ? <p className="text-sm text-quiet">I write it again with your other offer once Claude is back.</p>
        : <>
          <p className="text-sm">{given ? `This says that you hold another offer${reason.better ? `, with ${reason.better}` : ""}. It does not say that it is from ${reason.company}.`
            : `You also have an offer from ${reason.company}. ${reason.better ? `I can tell ${company} that you hold another offer with ${reason.better}, and leave out who made it.` : `${reason.cannot_compare ? "I cannot tell if it pays more than this one" : "I found nothing in it that pays more than this one"}, so I would tell ${company} only that you hold another offer.`}`}</p>
          <Button className="mt-2" size="sm" variant="secondary" onClick={given ? leaveOut : async () => setProblem(await askAgent("reason", n, `${company}: your reply with your other offer`))}>{given ? "Leave my other offer out" : "Use it as a reason"}</Button>
        </>}
      {wrong && <Note className="mt-3" kind="problem" title={wrong} />}
    </div>
  );
}

type Point = { what: string; why: string; state?: string; /** Who says it, and their own words. */ quotes?: [string, string][]; link?: { name: string; url: string } };
/** One row for each thing: what it is, where it stands, and why. What is good news is not in the colour of a warning. */
const Points = ({ items }: { items: Point[] }) => <ul role="list" className="rows">{items.map((item) => <li key={`${item.what}${item.state}${item.why}`}><div className="flex items-baseline justify-between gap-6"><span className="font-medium">{item.what}</span>{item.state && <span className={cn("shrink-0 text-sm font-medium", item.state === "Better" ? "text-good" : /^(New|New words|Different)$/.test(item.state) ? "text-quiet" : "text-careful")}>{item.state}</span>}</div><p className="text-sm text-quiet">{item.why}{item.link && <> <a href={item.link.url} target="_blank" rel="noreferrer" className="link">{item.link.name}</a></>}</p>{item.quotes?.map(([from, quote]) => <p key={from} className="mt-1 text-sm">{from}: &ldquo;{quote}&rdquo;</p>)}</li>)}</ul>;

const Questions = ({ title, list }: { title: string; list: string[] }) => (list.length ? <div><h3 className="font-semibold">{title}</h3><ul role="list" className="rows">{list.map((item) => <li key={item}>{item}</li>)}</ul></div> : null);
