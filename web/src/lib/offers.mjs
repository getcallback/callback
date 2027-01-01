/** What the pages about an offer say in words: the month, the shares, what a sum leaves out, and one offer beside another. */
import { capital } from "./typeset.mjs";
import { lastDay, longDay } from "./interviews/words.mjs";
import { isNewVersion, money, moneyIn, moneyName, namesPay, partsOf } from "./money.mjs";
import { dayIn, languageOf, saysIn } from "./their-language.mjs";

/** @typedef {import("./agent/types").OfferFigures} OfferFigures */
/** @typedef {import("./agent/types").Application} Application */

const and = new Intl.ListFormat("en", { type: "conjunction" });
/** What keeps people away from work on that day, or null. A contract can begin on it all the same. @param {string} day */
export function dayOff(day) {
  const name = new Date(`${day}T00:00`).toLocaleDateString("en-GB", { weekday: "long" });
  return name.startsWith("S") ? `a ${name}` : /-0(?:1|5)-01$/.test(day) ? "a holiday in many countries" : null;
}
/** @param {number} n */
export const months = (n) => (n % 12 === 0 ? `${n / 12} ${n === 12 ? "year" : "years"}` : `${n} ${n === 1 ? "month" : "months"}`);
const rupees = (/** @type {number} */ amount) => `₹${(Math.round(amount / 1000) * 1000).toLocaleString("en-IN")}`;
/** "₹2,13,000", or "₹2,02,000 to ₹2,31,000" when the offer leaves room for both. @param {{ low: number, high: number }} month */
export const monthly = ({ low, high }) => (high - low < 2000 ? rupees(low) : `${rupees(low)} to ${rupees(high)}`);

/** The whole grant in its own currency: "$100,000 over 4 years". Null when the offer gives it no value. @param {OfferFigures["stock_terms"]} shares */
export const sharesWorth = (shares) => (shares?.value ? `${money(shares.value.amount, shares.value.currency)}${shares.years ? ` over ${months(shares.years * 12)}` : ""}` : null);

/**
 * What an offer with shares does not say, as questions for the company. Nothing for an offer read before I looked for it, because I cannot tell what it leaves out.
 * What is known to all about a company on a stock exchange is not asked. That common shares are worth less than the last price: Gornall and Strebulaev, https://www.nber.org/papers/w23895. @param {OfferFigures["stock_terms"]} shares @returns {{ what: string, why: string }[]}
 */
export function askAboutShares(shares) {
  if (shares?.listed === undefined) return [];
  const { options, listed, of_all: all, price, last_price: last, years, first_months: first, leaving } = shares;
  return [
    !listed && !all && { what: "How many shares are there in all?", why: "The offer does not say what part of the company yours are." },
    options && !price && { what: "What do I pay for each share?", why: "These are options, so you buy the shares before they are yours, and the offer names no price." },
    years === null ? { what: "When do the shares become mine?", why: `The offer does not say after how many years all of them are yours${first === null ? ", or when the first part is" : ""}.` }
      : first === null && { what: "When is the first part of the shares mine?", why: "The offer does not say after how many months." },
    !leaving && { what: "What happens to my shares when I leave?", why: `The offer does not say which ones you keep${options ? ", or by when you have to buy them" : ""}.` },
    !listed && !last && { what: "What was the last price of one share?", why: "The offer does not say. It is usually what investors paid for a kind of share with more rights than yours, so yours can be worth less." },
  ].filter((one) => one !== false && one !== undefined);
}

/** Whether the yearly sum has the shares in it. @param {OfferFigures} figures */
export const sharesCount = ({ stock, stock_terms: shares }) => Boolean(stock && shares?.listed);

/** A notice as the offer counts it: three months are not always 90 days. @param {{ days: number, quote?: string | null }} notice */
export const noticeOf = ({ days, quote }) => days >= 30 && days % 30 === 0 && /month|monat/i.test(quote ?? "") ? months(days / 30) : `${days} days`;
/** What the sum for a full year leaves out, as a sentence, or null when it has everything. @param {OfferFigures} figures */
export function leftOut(figures) {
  const { once, stock, stock_terms: shares, currency } = figures;
  const parts = [
    once.length && "what is paid once",
    shares && !sharesCount(figures) && (stock !== null || (shares.last_price && !shares.listed) ? "the shares, because I see no stock exchange where you could sell them" : shares.value ? `the shares, which are in ${moneyName(shares.value.currency)}` : `the shares, because the offer gives them no value${currency ? ` in ${moneyName(currency)}` : ""}`),
  ].filter(Boolean);
  return parts.length ? `${capital(parts.map((part) => `without ${part}`).join(", and "))}.` : null;
}

const NOT_SALARY = /** @type {Record<string, string>} */ ({ employer_pf: "PF", gratuity: "gratuity", insurance: "insurance" });
/** Before they answer an offer with points still open. What to do about it stands right under it. @param {number} open */
export const notYet = (open) => `Do not say yes yet: ${open === 1 ? "one thing is" : `${open} things are`} still open. Send the reply below first.`;

/** What the sum for a full year has in it that is never paid as salary, as a sentence, or null. @param {OfferFigures} figures */
export function notSalary({ kept, currency }) {
  const lines = kept.filter(({ yearly }) => yearly);
  const parts = new Set(lines.map(({ kind }) => NOT_SALARY[kind] ?? "other benefits"));
  return lines.length ? `${lines.some(({ guess }) => guess) ? "About " : ""}${money(lines.reduce((sum, { yearly }) => sum + (yearly ?? 0), 0), currency)} of it is not salary, but ${and.format(parts)}.` : null;
}

/** What the fixed pay has in it that never arrives as salary. Two offers count it in two ways. @param {OfferFigures} figures */
function insideFixed({ kept, currency }) {
  const names = kept.filter(({ counted }) => counted === "in fixed").map(({ kind, name }) => /** @type {Record<string, string>} */ ({ employer_pf: "their PF", gratuity: "gratuity", insurance: "insurance" })[kind] ?? name);
  if (names.length) return `With ${and.format([...new Set(names)])} inside it`;
  return currency === "INR" && !kept.some(({ name, quote }) => /\bE?PF\b|provident/i.test(`${name} ${quote}`)) ? "It does not say if PF is inside it" : null;
}

/** @param {OfferFigures} figures */
const paidOnce = ({ once }) => {
  const known = once.filter(({ amount }) => amount !== null).map(({ amount, currency }) => money(amount, currency));
  return once.length ? `${known.length ? and.format(known) : "More"} on top, paid once${known.length && known.length < once.length ? ", and more they give no figure for" : ""}` : null;
};

/** What is paid back when they leave: the amount and what it was, then the rule, so the two never stand apart. @param {OfferFigures} figures @returns {[string | null, ...string[]]} */
function payBack({ once, bond }) {
  const [first, ...more] = [...once.filter(({ back }) => back !== null).map(({ name, amount, currency, back }) => [amount ? `${name}, ${money(amount, currency)}` : name, /** @type {string} */ (back)]), ...(bond ? [[bond.says]] : [])];
  return first ? [first[0], ...first.slice(1), ...more.map((part) => part.join(". "))] : [null];
}

/** The row that weigh.mjs says in words of its own, because these count from today. */
export const FIRST_DAY = "Your first day";
/** The day an offer wants them, and whether their notice lets them make it. Nothing on that while I do not know their notice. @param {OfferFigures} figures */
function firstDay({ start_on: on, leaving: left }) {
  if (!on) return null;
  const last = left?.resigned ? "Your last day where you work now is" : "If you resign today, your last day is";
  const late = left?.short_by ? `You cannot make it. ${last} ${left.short_by === 1 ? "that same day" : `${longDay(left.last_day)}, ${left.short_by - 1} ${left.short_by === 2 ? "day" : "days"} after it`}` : null;
  return { main: longDay(on), notes: [late ?? (left?.resigned ? `You can make it. ${last} ${longDay(left.last_day)}` : left?.resign_by && `You can make it if you resign by ${longDay(left.resign_by)}`)] };
}

/** @typedef {{ main: string, notes?: (string | null | false)[] } | null} Cell */
/**
 * Offers beside each other, in the rows a person decides on. A row where no offer says anything is left out. `null`: this offer does not say.
 * @param {(Application & { offer: NonNullable<Application["offer"]> })[]} offers
 * @returns {{ name: string, cells: { main: string, notes: string[] }[] }[]}
 */
export function offerRows(offers, today = new Date()) {
  const say = (/** @type {string | null | undefined} */ main, /** @type {(string | null | false)[]} */ ...notes) => (main ? { main, notes } : null);
  const rows = /** @type {[string, (entry: (typeof offers)[number]) => Cell, string?][]} */ ([
    ["In your bank, a month", ({ offer: { figures: f, phone } }) => say(f.month && monthly(f.month), Boolean(phone?.fixed && phone.figures.month) && `${monthly(/** @type {{ low: number, high: number }} */ (phone?.figures.month))} with what they said on the phone`), "Not clear yet"],
    ["Fixed pay, a year", ({ offer: { figures: f, now, phone } }) => say(f.fixed && money(f.fixed, f.currency), Boolean(phone?.fixed) && `On the phone: ${money(/** @type {number} */ (phone?.fixed), f.currency)}. Not in writing yet`, insideFixed(f), now?.pay && `You earn ${now.pay} now`)],
    ["In a full year", ({ offer: { figures: f } }) => !f.sure && f.total?.amount ? say(money(f.total.amount, f.currency), "They do not say how much of it is certain") : say(f.sure && money(f.sure, f.currency), notSalary(f)?.slice(0, -1), Boolean(f.variable) && (f.unsure ? `${money(f.unsure, f.currency)} more is variable, and not certain` : `${money(f.variable, f.currency)} of it is variable, and guaranteed`), paidOnce(f), f.stock_terms && !sharesCount(f) && "Without the shares")],
    ["Shares", ({ offer: { figures: f } }) => say(sharesWorth(f.stock_terms) ?? f.stock_terms?.what, Boolean(f.stock_terms?.value && f.stock_terms.first_months) && `The first part after ${months(/** @type {number} */ (f.stock_terms?.first_months))}`, Boolean(f.stock_terms?.options) && "They bring you money only when a share is worth more than the price in the offer", f.stock_terms?.leaving ?? null), "None named"],
    ["Answer by", ({ answer_by: by, signed_with: signed, keeps }) => (signed && keeps ? say("You do not have to answer") : say(by && capital(lastDay(by, today))))],
    [FIRST_DAY, ({ keeps, offer: { figures: f } }) => (keeps ? say("You work there already", f.start_on && `What they offer starts on ${longDay(f.start_on)}`) : firstDay(f))],
    ["Where you work", ({ offer: { figures: f } }) => say(f.place?.match(/^.*?[^.](?=\.(?:\s|$)|$)/)?.[0])],
    ["Notice to leave them", ({ offer: { figures: f } }) => say(f.notice && noticeOf(f.notice))],
    ["On call", ({ offer: { figures: f } }) => say(f.terms.on_call), "Nothing named"],
    ["Work of your own", ({ offer: { figures: f } }) => say(f.terms.own_work), "Nothing named"],
    ["Working for a competitor afterwards", ({ offer: { figures: f } }) => say(f.terms.compete), "Nothing named"],
    ["What you would pay back", ({ offer: { figures: f } }) => say(...payBack(f)), "Nothing named"],
    ["Promised, but missing or different", ({ offer: { not_written: [first, ...more] } }) => say(first && capital(first), ...more.map(capital)), "Nothing"],
    ["How well it fits you", ({ score }) => say(score && `${score.toFixed(1)} out of 5`), "Not scored"],
  ]);
  return rows.flatMap(([name, value, nothing = "Not stated"]) => {
    const cells = offers.map(value);
    return cells.some(Boolean) ? [{ name, cells: cells.map((cell) => ({ main: cell?.main ?? nothing, notes: /** @type {string[]} */ ((cell?.notes ?? []).filter(Boolean)) })) }] : [];
  });
}

/** What the offer of the company they work for changes: what they have now beside it, for their own eyes. @param {Application & { offer: NonNullable<Application["offer"]> }} entry @returns {{ what: string, why: string, state: string }[]} */
export function againstNow({ title, offer: { figures: f, now } }) {
  const pay = f.fixed ?? f.sure;
  const from = f.start_on ? ` from ${longDay(f.start_on)}` : "";
  return [
    ...(pay ? [{ what: "Your pay", why: `They offer ${money(pay, f.currency)} a year${from}. ${now?.pay ? `You told me that you earn ${now.pay} now.` : "You have not told me what you earn now, so hold it against your payslip."}`, state: "New" }] : []),
    ...(now?.role && now.role.toLowerCase() !== title.toLowerCase() ? [{ what: "Your title", why: `They write ${title}. You are ${now.role} now.`, state: "New" }] : []),
  ];
}

const ENDS = /(?<!privacy )\bnotice\b|\bterminat|\bresign|\bbond\b|\b(?:not|before you|before your|before the) (?:join|start|first day)|kündig|préavis|preaviso|aviso prévio|opzeg/i;
/** Its own words on leaving, for somebody who will not start there after all: each once, and none that stands inside another. @param {{ about: string, quote: string }[]} clauses @param {OfferFigures} figures */
export function onLeaving(clauses, { notice, probation, bond }) {
  const all = [...clauses.filter(({ about, quote }) => ENDS.test(`${about} ${quote}`)), notice, probation && ENDS.test(probation.quote) && probation, bond].flatMap((one) => (one && one.quote ? [one.quote] : []));
  return all.filter((quote, at) => !all.some((other, i) => i !== at && other.includes(quote) && (other !== quote || i < at)));
}

/** @typedef {import("./their-language.mjs").Lang} Lang */
/** How to say no to an offer, for them to copy, in the language the offer is in. @param {boolean} keeps it is from where they work now @param {Lang} [lang] */
export function sayNo(keeps, lang = "en") {
  const says = saysIn(lang);
  if (says) return [keeps ? says.wanted : says.thanks, says.no, !keeps && says.again].filter(Boolean).join(" ");
  return `Thank you for the offer, and for ${keeps ? "wanting me to stay" : "the time you all gave me"}. I have thought about it, and I will not accept it.${keeps ? "" : " I hope we speak again one day."}`;
}

/** @typedef {import("./agent/types").OnPhone} OnPhone */
/** What they said on the phone, for the top of the page: "₹47.52 lakh fixed, about ₹3,08,000 a month". @param {OnPhone} phone */
export function phoneWords({ fixed, figures: { currency, month }, terms, also }) {
  if (fixed) return `${money(fixed, currency)} fixed${month ? `, about ${monthly(month)} a month` : ""}`;
  return terms.length ? terms.map(({ what, says }, at) => `${at ? what[0].toLowerCase() + what.slice(1) : what} ${says}`).join(", ") : also[0].replace(/[.!]$/, "");
}
/** The same terms inside a sentence of theirs to the company. @param {OnPhone["terms"]} terms */
const inTheirYes = (terms) => and.format(terms.map(({ id, says }) => ({ pay: `a fixed pay of ${says}`, start: `${says} as my first day`, office: `${says.replace(" a week", "")} days a week in the office` })[id]).sort((a, b) => Number(a.endsWith("first day")) - Number(b.endsWith("first day"))));

/**
 * How to say yes to an offer: as it is written, or with what they said on the phone while the letter does not have it, because a plain yes would be a yes to less.
 * It names the first day only when the offer has one and I know that their notice is over by then, because a day they cannot keep is no yes.
 * Null when I have no words for it: shortcut: a letter in another language and new terms from a call, until those terms stand in their-language.mjs.
 * @param {Pick<Application, "keeps" | "answer_by"> & { offer: { figures: OfferFigures, phone?: OnPhone } }} entry @param {Lang} [lang] @param {boolean} [toSign] the offer is the paper to sign
 */
export function sayYes({ keeps, answer_by: by, offer: { figures: { start_on: on, leaving: left }, phone } }, lang = "en", toSign = false) {
  const says = saysIn(lang);
  if (phone) return says || !phone.terms.length ? null : `Thank you for the offer${keeps ? "" : ", and for the time you all gave me"}. I say yes to it with what you said on the phone: ${inTheirYes(phone.terms)}. Please send me the letter with this in it, and I will sign it.`;
  if (keeps) return says ? `${says.wanted} ${says.yes}. ${says.stay}` : "Thank you for the offer. I have thought about it, and I say yes to it as you wrote it. I am staying. Please confirm it to me in writing.";
  const makes = on && left && !left.short_by && (left.resigned || (left.resign_by && !(by && left.resign_by < by)));
  if (says) return `${says.thanks} ${says.yes}${makes ? says.first(dayIn(on, lang, { ...(lang !== "it" && { weekday: undefined }), year: "numeric" })) : ""}.${toSign ? "" : ` ${says.sign}`}`;
  return `Thank you for the offer, and for the time you all gave me. I say yes to it as you wrote it${makes ? `, with ${longDay(on)} as my first day` : ""}. ${toSign ? "I will sign the letter and send it back to you." : "Please send me what I have to sign."}`;
}
/** The letter itself is what they sign. @param {string} offer */
export const isToSign = (offer) => /\bsign(?:ed)?\b[^.\n]{0,40}\b(?:return|copy|letter|below|offer)\b|\b(?:return|copy|letter)\b[^.\n]{0,40}\bsigned\b|\bplease (?:e-?)?sign\b(?! (?:in|up)\b)|\bunterschrieben\b[^.\n]{0,40}\bzurück|\bzurück\b[^.\n]{0,20}\bunterschrieben\b/i.test(offer);

/** Where a sentence ends. The dot of a day, as in "am 25. Januar", ends none. */
const SENTENCES = /(?<=[?!]|(?<!\b\d{1,2})\.)\s+(?=\p{Lu})/u;
/** What a point is about, and how a reply would ask for it. */
const ASKED_AS = /** @type {[RegExp, RegExp][]} */ ([
  [/\b(?:visa|permit)\b/i, /\b(?:visa|permit|sponsor\w*)\b/i],
  [/^The parts do not add up/, /\badds? up\b/i], [/shares are there in all/, /\bshares?\b.*\bin (?:all|total)\b|\btotal (?:number of )?shares\b/i], [/pay for each share/, /\b(?:strike|exercise) price\b|\bpay for each\b/i], [/shares become mine|first part of the shares/, /\bvest/i], [/shares when I leave/, /\b(?:shares?|options)\b.*\bleave\b/i], [/last price/, /\blast price\b/i],
]);
const THEIR_START = /^They want you before|^The start is close|^The first day/;
const START = /\b(?:start(?:s|ing)?(?: date| day)?|first day|date of joining|joining date|join|beginn|eintritt\w*|startdatum|starttermin|beginnen|date de début|commencer|fecha de (?:inicio|incorporación)|empezar|incorporarme|data de início|começar|data di inizio|iniziare)\b/i;
/** A reply that only repeats their day asks for no other one. */
const ASKS = /\?\s*$|\b(?:would like|could|can|prefer|earliest|later|move|ask|möchte|könn\w*|frühestens|später)\b/i;
/** Does the reply ask for this already? Then the page does not say that it leaves it out. @param {{ what: string }} point @param {string} reply */
export const askedIn = ({ what }, reply) => (THEIR_START.test(what) && reply.split(/\n+/).flatMap((line) => line.split(SENTENCES)).some((one) => START.test(one) && ASKS.test(one))) || ASKED_AS.some(([about, words]) => about.test(what) && words.test(reply)) || (/^Your own project, /.test(what) && reply.toLowerCase().includes(what.slice(18).toLowerCase()));

const SETTLED = /** @type {Record<OnPhone["terms"][number]["id"], RegExp>} */ ({ pay: /\b(?:fixed|base|salary)\b/i, start: /\bstart|\bfirst day\b|\bjoining (?:date|day)\b|\bdate of joining\b/i, office: /\b(?:office|home|remote|hybrid)\b/i });
const SAME_POINT = [/\b(?:joining|sign(?:ing)?-?on|signing) bonus\b/i, /\bprobation\b/i];
/** They spoke of it on the phone, so what the page said of it before is old. @param {Pick<OnPhone, "terms"> & Partial<Pick<OnPhone, "also">> | undefined} phone */
export const settledOnPhone = (phone) => (/** @type {{ what: string }} */ { what }) => Boolean(phone?.terms.some(({ id }) => SETTLED[id].test(what)) || SAME_POINT.some((point) => point.test(what) && phone?.also?.some((said) => point.test(said))));

const OFFICE_DAYS = /\bdays?\b.*\b(?:office|on-?site|home|remote(?:ly)?)\b|\b(?:office|on-?site|home|remote)\b.*\bdays?\b/i;
const FIXED = /\bfixed\b/i;
/** @param {string} one @param {string} other */
const sameFixed = (one, other) => FIXED.test(one) && FIXED.test(other) && moneyIn(one).some(({ low }) => moneyIn(other).some((too) => too.low === low));
/** What I held against the call, what the letter says twice and what I read can all name the days in the office, or the same fixed pay. The first one says it. @template {{ what: string }} T @param {T[]} points @returns {T[]} */
export const eachOnce = (points) => points.filter(({ what }, at) => !points.slice(0, at).some((before) => (OFFICE_DAYS.test(what) && OFFICE_DAYS.test(before.what)) || sameFixed(what, before.what)));

const SAID_MOST = 3;
/** "2. Joining date." stands over a point of the reply, and nobody says it aloud. */
const HEADING = /^(?!(?:I|My|We|Our|You|Your|The|This|That|These|It|A|An|There|Please)\b)[^.?!,]{2,40}\.$/;
const ASKS_FOR = /\b(?:ask(?:ing)?|look(?:ing)?|hop(?:e|ing)) for\b|\bwould like\b|\b(?:(?<!told to )expect(?:ing)?|want|wish|propose|request(?:ing)?)\b/i;
/** A figure that is only repeated, and the pay of today, which is never said. */
const REPEATS = /\btold\b|\b(?:you|they|offer|letter) (?:said|mentioned|wrote|says?|has)\b/i;
const EARNS = /\bI (?:now |currently )?(?:earn|make|get)\b|\bcurrently\b|\bmy (?:current|present)\b/i;
const A_DAY = /\b\d{1,2}(?:st|nd|rd|th)? (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}\b/;
const THAT_DAY = /\bthat (?:day|date)\b|\b(?:after|before|by|from|on|until) that\b/i;
/** "Could you send me two documents?" names them only in the list under it. */
const PAPERS = /^(.*\bsend\b[^.?!\n]*\b(?:two|three|four|[2-4]) [a-z]+)\?\s*\n\s*(1[.)][\s\S]*)/im;
/** What to say on the phone, in the words of the reply that is written already: the pay first, then what they ask for, and that they want it in writing. @param {string} reply @param {OnPhone} [phone] what they said there last @returns {string[]} */
export function sayAloud(reply, phone) {
  const last = "Could you put that in a new letter for me?";
  if (phone?.terms.length) return [`On our last call you said ${inTheirYes(phone.terms).replace("as my first day", "as the first day")}.`, "Is that still right?", last];
  const papers = reply.match(PAPERS);
  const lines = reply.split(/\n+/).slice(1).map((line) => line.trim().replace(/^(?:\d+[.)]|[-•*])\s*/, "").replace(/^(?!(?:if|when|falls|wenn)\b)[^.:?!,]{2,40}:\s+/i, "")).filter(Boolean).map((line) => capital(line).split(SENTENCES))
    .map((line) => line.slice(line.length > 1 && HEADING.test(line[0]) ? 1 : 0).filter((one) => !(EARNS.test(one) && namesPay(one))))
    // The last line asks for the letter, so "add it and send me the letter" is only "add it" here.
    .map((line) => line.map((one) => one.replace(/,? and (?:please )?(?:send|share)\b[^?]*\b(?:letter|copy|offer|version)\?$/i, "?")));
  const said = lines.flat();
  const figures = said.filter(namesPay);
  const pay = figures.find((one) => /^(?:I|My)\b/.test(one) && ASKS_FOR.test(one)) ?? figures.find((one) => (/^(?:I|My)\b/.test(one) && !REPEATS.test(one)) || (one.endsWith("?") && /\b(?:fixed|base|salary|pay)\b/i.test(one)));
  const asks = said.filter((one) => one.endsWith("?") && one !== pay && !/\b(?:send|share|update|updated|revised)\b.*\b(?:letter|copy|offer|version)\b/i.test(one));
  // A question that goes with the pay, such as "If that cannot move, which part can?", comes right after it.
  const with_pay = pay ? asks.filter((one) => said.indexOf(one) > said.indexOf(pay)).slice(0, 1).filter((one) => /\bpay|\bfixed|\bsalary|₹|\bmove\b/i.test(one)) : [];
  const words = [...(pay ? [pay] : []), ...with_pay, ...asks.filter((one) => !with_pay.includes(one))].slice(0, SAID_MOST);
  // "Could you change this?" says nothing by itself, so what stands before it comes along.
  const whole = words.map((one) => {
    const line = lines.find((all) => all.includes(one)) ?? [];
    const all = line.slice(0, line.indexOf(one));
    // Nor does "after that day", or another start with no day in it: then the sentence that names the day is enough.
    const no_day = !A_DAY.test(one) && (THAT_DAY.test(one) || START.test(one));
    const before = no_day ? all.slice(Math.max(0, all.findLastIndex((other) => A_DAY.test(other)))) : all;
    if (papers && `${papers[1]}?`.endsWith(one)) return `${one.slice(0, -1)}: ${and.format([...papers[2].matchAll(/^\s*\d[.)]\s*([^,.:;\n]+)/gm)].map(([, name]) => name[0].toLowerCase() + name.slice(1)))}?`;
    return ((no_day && before.some((other) => A_DAY.test(other))) || THAT_DAY.test(one) || /^.{0,40}\b(?:this|(?<!\b(?:confirm|say|so|write) )that|it|them|these|those)\b/i.test(one)) && !before.some((other) => words.includes(other)) ? [...before, one].join(" ") : one;
  });
  return !words.length ? [] : languageOf(reply) === "en" && !(papers && words.length === 1) ? [...whole, last] : whole;
}

/** The same day a week later, to ask for when nothing else says how long they need. @param {string} day */
export const weekAfter = (day) => { const on = new Date(`${day}T12:00`); on.setDate(on.getDate() + 7); return on.toLocaleDateString("en-CA"); };

/** How to ask for more time. It does not say that anybody else is still deciding. @param {string} until @param {boolean} keeps it is from where they work now @param {Lang} [lang] */
export function askTime(until, keeps, lang = "en") {
  const says = saysIn(lang);
  if (says) return `${keeps ? says.wanted : says.thanks} ${says.time(dayIn(until, lang))}`;
  return `Thank you for the offer, and for ${keeps ? "wanting me to stay" : "the time you all gave me"}. I would like to give you my answer by ${dayIn(until, lang)}. Is that possible for you?`;
}

/** The offers I have read and they can still take. Two or more stand beside each other. @param {Application[]} applications */
export const readOffers = (applications) => applications.flatMap(({ offer, ...entry }) => (offer && entry.stage === "offer" ? [{ ...entry, offer }] : []));

/** The rows where the offers differ, and those where all of them say the same. @param {ReturnType<typeof offerRows>} rows */
export function apart(rows) {
  const alike = (/** @type {(typeof rows)[number]} */ { cells: [first, ...more] }) => more.every((cell) => JSON.stringify(cell) === JSON.stringify(first));
  return { rows: rows.filter((row) => !alike(row)), same: rows.filter(alike) };
}

/** "The rest stays the same" promises nothing that a letter could have. @param {string} says */
export const restIsSame = (says) => /\b(?:rest|everything else|all else|nothing else|others?(?: terms| parts| things)?)\b.*\b(?:same|unchanged|as (?:it )?(?:is|was)|changes?)\b/i.test(says) && !/\d/.test(says);

const SAID_NO = /\b(?:can(?:no|['\u2019]?)t|can not|won['\u2019]?t|will not|refuse[sd]?|not possible)\b/i;
/** What the company told them on the phone, as they noted it and I kept it: what an offer is held against. A no that my words left out comes with theirs, so that nobody asks for it again. @param {{ replies?: { call?: boolean, kept?: string | null, scam?: boolean, elsewhere?: string, facts?: { says: string, quote?: string }[] }[] } | null | undefined} kit */
export const onThePhone = (kit) => (kit?.replies ?? []).filter(({ call, kept, scam }) => call && kept && !scam).flatMap(({ facts = [] }) => facts).filter(({ says }) => !restIsSame(says))
  .map(({ says, quote = "" }) => (SAID_NO.test(quote) && !SAID_NO.test(says) ? `${says.replace(/\.$/, "")}. Your note: \u201c${quote}\u201d.` : says)).join("\n");


/** The newest offer that came as a message and that I have not read as the offer. @param {{ offer?: { at?: string, text?: string } | null, replies?: { at: string, kind: string, text: string, call?: boolean, kept?: string | null, scam?: boolean }[] } | null | undefined} kit */
export const unreadOffer = (kit) => kit?.replies?.find((reply) => reply.kind === "offer" && !reply.call && !reply.scam && reply.at > (kit.offer?.at ?? "") && isNewVersion(reply.text, kit.offer?.text));

/** A line that the page of a letter cut off goes on in the next one. */
const CUT_LINE = /(?<![.!?:;\s])[ \t]*\n(?=[ \t]*(?:[a-z₹$€£(]|(?:INR|Rs|USD|EUR|GBP)\b|\d(?!\d?[.)]\s)))/g;
const LIMIT = /\b(?:up ?to|maximum|max\.?(?= ?(?:of|[₹$€£\d]|INR|Rs))|cap(?:ped)?|limit(?:s|ed to)?|ceiling|not exceed\w*|(?:not|no) more than|(?:at|the) most|partly|partial(?:ly)?|half)\b|\b(?!100\b)\d+ ?(?:%|per ?cent)/i;
const GOES_ON = /^(?:this|that|it|such|the (?:reimbursement|most|amount|buy-?out|payment|cover|limit|cap|maximum)|up ?to|max(?:imum)?|capped|limited to|subject to)\b/i;
/** An amount after one of these is paid for something else. */
const OTHER_PAY = /\b(?:bonus|relocation|moving|travel|fixed|salary|ctc|stock|shares)\b[^,;]*$/i;
const OTHER_NEXT = /^\W*(?:as )?(?:a )?(?:joining|sign|relocation|moving|travel|bonus)/i;
/** The most they pay for the notice, "a limit" when I cannot read how much that is, and null when they set none. @param {string} line @param {string} [next] the sentence after it */
function limitOf(line, next = "") {
  const words = !LIMIT.test(line) && GOES_ON.test(next) && LIMIT.test(next) ? next : line;
  const amount = moneyIn(words).find(({ at, said, bare }) => (!bare || /\d,\d/.test(said)) && !OTHER_PAY.test(words.slice(0, at)) && !OTHER_NEXT.test(words.slice(at + said.length)));
  // Rounded, a figure could say more than the letter does.
  return amount ? (amount.high % 1000 || !amount.currency ? amount.said.trim() : money(amount.high, amount.currency)) : LIMIT.test(words) ? "a limit" : null;
}

/** Whether the company pays for the notice they do not serve, where it says so, and the most it pays. "Pay in lieu of notice", or a notice that they buy out themselves, is about leaving the new job. @typedef {{ by: "letter" | "phone", most: string | null }} PaysNotice @param {Parameters<typeof onThePhone>[0] & { offer?: { text?: string } | null } | null | undefined} kit @returns {PaysNotice | null} */
export function paysNotice(kit) {
  const said = (/** @type {string} */ line) => /\bnotice\b/i.test(line) && !SAID_NO.test(line) && !/\bnot (?:be )?(?:pay|paid|cover|reimburs|buy|bought)/i.test(line) && !/\bin lieu\b|\byou (?:shall|will|must|may|can|have to|agree|leave|resign)\b/i.test(line);
  const limits = (/** @type {string} */ text, /** @type {(line: string) => boolean} */ pays) => text.replace(CUT_LINE, " ").split(/(?<=[.!?])(?<!\b(?:Rs|max)\.)\s+|\n+/i).flatMap((line, i, all) => (said(line) && pays(line) ? [limitOf(line, all[i + 1])] : []));
  // The newest message about the offer counts, and in it a limit goes before a sentence that leaves it out.
  const written = partsOf(String(kit?.offer?.text ?? "")).map((part) => limits(part, (line) => /\b(?:reimburs\w*|buy-?out|cover)\b/i.test(line) && /\b(?:we|us|company|will be|shall be)\b/i.test(line))).find((all) => all.length);
  if (written) return { by: "letter", most: written.find(Boolean) ?? null };
  const told = onThePhone(kit).split("\n").filter((line) => !SAID_NO.test(line)).flatMap((line) => limits(line, (one) => /^they\b.*\b(?:pay|cover|reimburse|buy)\b/i.test(one)).slice(0, 1));
  return told.length ? { by: "phone", most: told[0] } : null;
}
/** What they pay, after "they pay": never more than they said. @param {PaysNotice} pays @param {string} what */
export const payFor = ({ most }, what) => `${most ? `up to ${most} ` : ""}for ${what}`;
/** What their limit leaves to the person. I know no figure for it: only the contract with the old company says what that one can ask. @param {PaysNotice} pays */
export const overLimit = ({ most }) => (most ? ` What is over ${most === "a limit" ? "the limit" : most} is yours to pay. Look in your contract for how much your employer can ask.` : "");

/** What comes first when their notice runs past the first day at the new company. @param {{ company: string, now: { company: string } | null, pays?: PaysNotice | null, last_day: string | null, start_on: string | null }} settling @param {(day: string) => string} day how that page writes a day */
export const beforeNotice = ({ company, now, pays, last_day, start_on }, day) => ({
  title: pays?.by === "phone" ? `Get it in writing ${pays.most ? "what" : "that"} ${company} pays for your notice.` : pays ? `Ask ${company} if you can start later too.` : `Agree on a later start with ${company} first.`,
  why: `If you resign today, your last day is ${day(last_day ?? "")}, and they want you on ${day(start_on ?? "")}.${pays ? ` They ${pays.by === "phone" ? "told you" : "wrote"} that they pay ${payFor(pays, "the rest of your notice")}, but ${now?.company} can still say no.${overLimit(pays)}` : ""}`,
});

/** While the background check is open: ask them, and once they have asked, wait. `check_asked`: the day they asked, for as long as an answer can still be on its way. @param {{ company: string, check_asked?: string | null, wait: string }} settling @param {(day: string) => string} day how that page writes a day */
export const aboutCheck = ({ company, check_asked: asked, wait }, day) => ({ title: asked ? `Wait for what ${company} says about the check.` : `Ask ${company} about the check.`, why: `${asked ? `You asked on ${day(asked)}. ` : ""}${wait}` });
