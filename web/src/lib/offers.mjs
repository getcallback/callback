/** What the pages about an offer say in words: the month, the shares, what a sum leaves out, and one offer beside another. */
import { capital } from "./typeset.mjs";
import { lastDay, longDay } from "./interviews/words.mjs";
import { money, moneyName } from "./money.mjs";
import { dayIn, saysIn } from "./their-language.mjs";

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
    ["In your bank, a month", ({ offer: { figures: f } }) => say(f.month && monthly(f.month)), "Not clear yet"],
    ["Fixed pay, a year", ({ offer: { figures: f, now } }) => say(f.fixed && money(f.fixed, f.currency), insideFixed(f), now?.pay && `You earn ${now.pay} now`)],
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

/**
 * How to say yes to an offer as it is written. It names the first day only when the offer has one and I know that their notice is over by then, because a day they cannot keep is no yes.
 * @param {Pick<Application, "keeps" | "answer_by"> & { offer: { figures: OfferFigures } }} entry @param {Lang} [lang]
 */
export function sayYes({ keeps, answer_by: by, offer: { figures: { start_on: on, leaving: left } } }, lang = "en") {
  const says = saysIn(lang);
  if (keeps) return says ? `${says.wanted} ${says.yes}. ${says.stay}` : "Thank you for the offer. I have thought about it, and I say yes to it as you wrote it. I am staying. Please confirm it to me in writing.";
  const makes = on && left && !left.short_by && (left.resigned || (left.resign_by && !(by && left.resign_by < by)));
  if (says) return `${says.thanks} ${says.yes}${makes ? says.first(dayIn(on, lang, { ...(lang !== "it" && { weekday: undefined }), year: "numeric" })) : ""}. ${says.sign}`;
  return `Thank you for the offer, and for the time you all gave me. I say yes to it as you wrote it${makes ? `, with ${longDay(on)} as my first day` : ""}. Please send me what I have to sign.`;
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

/** What the company told them on the phone, as they noted it and I kept it: what an offer is held against. @param {{ replies?: { call?: boolean, kept?: string | null, scam?: boolean, elsewhere?: string, facts?: { says: string }[] }[] } | null | undefined} kit */
export const onThePhone = (kit) => (kit?.replies ?? []).filter(({ call, kept, scam }) => call && kept && !scam).flatMap(({ facts = [] }) => facts.map(({ says }) => says)).join("\n");
