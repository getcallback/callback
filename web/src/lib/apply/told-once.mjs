/**
 * What they told me once, held against a question on a form: the office they would work from, their notice and the pay they want.
 * `value` is written the way this field takes it. Without one, `note` says in a few words why it is still theirs. Null when the question is about something else.
 */
import { currencyIn, readPay } from "../money.mjs";

const words = (value) => (typeof value === "string" ? value.trim() : "");
const COUNT = "\\d|one|two|three|four|five";
const count = (word) => (/^\d+$/.test(word) ? Number(word) : ["one", "two", "three", "four", "five"].indexOf(word.toLowerCase()) + 1);
const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;

export const namesPlace = (text, place) => new RegExp(`(?<![\\p{L}\\d])${String(place).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "iu").test(text);
/** A capital letter inside a question is most likely the name of a place, and then not of the place I had in mind. Their own name is none. */
export const namesAnother = (label, company) => /[^\s.?!:]\s+(?!I\b)\p{Lu}/u.test(company ? label.replaceAll(company, "they") : label);

const OFFICE = /\b(?:on-?site|office|in[- ]person|hybrid)\b/i;
const CAN_THEY = /^\W*(?:are you (?:\S+ and )?(?:able|willing|comfortable|available|open|happy|ok|okay|prepared|ready)|(?:can|could) you|(?:will|would) you be (?:able|willing|comfortable|available|open|happy))\b/i;
/** The words of a question that asks which office and how often, and nothing else: no sixth day, no bond, no start date. */
const PLAIN = /^(?:are|is|be|you|your|able|willing|comfortable|available|open|happy|ok|okay|prepared|ready|can|could|will|would|and|to|work|working|come|coming|commute|commuting|from|in|into|on|at|of|for|with|as|the|our|an?|this|that|these|those|they|their|role|job|position|it|offices?|onsite|site|person|hybrid|schedule|model|basis|setup|set|up|arrangement|policy|environment|mode|pattern|locat(?:ion|ed)|based|days?|weeks?|weekly|per|each|every|everyday|full|time|daily|least|most|minimum|maximum|about|around|requir(?:es?|ed|ement)|expected|needed|[1-5]|one|two|three|four|five)$/i;
const EVERY_DAY = /\b(?:every ?day|each day|daily|full[- ]time)\b/i;
const HOW_OFTEN = new RegExp(`\\b(${COUNT})\\b\\+?(?:\\s*(?:-|–|to)\\s*(${COUNT})\\b)?(?:\\s+\\w+)?\\s+days?\\b`, "i");
const daysIn = (text) => { const [, low, high] = text.match(HOW_OFTEN) ?? []; return EVERY_DAY.test(text) ? 5 : low ? count(high ?? low) : null; };

/** @param {{ label: string }} field @param {object} profile @param {{ place?: string, company?: string }} job `place`: what the post says about where the job is */
export function officeAnswer({ label }, profile, { place = "", company = "" } = {}) {
  if (!OFFICE.test(label) || !CAN_THEY.test(label)) return null;
  const where = words(profile?.compensation?.location_flexibility);
  const [, offices, limit] = where.match(/\ban office in (.+?)(?:, at most (\d) days? a week in the office)?\.?$/i) ?? [];
  if (!offices) return { note: /^remote\b/i.test(where) ? "You told me you want to work remotely." : "You have not told me which office suits you." };
  const cities = offices.split(/ or |, /);
  const more = [company, words(profile?.location?.country), ...cities].filter(Boolean).reduce((left, name) => left.replaceAll(name, " "), label).match(/[\p{L}\d]+/gu)?.filter((word) => !PLAIN.test(word)) ?? [];
  if (more.some((word) => !/^\p{Lu}/u.test(word)) || (more.length && cities.some((one) => namesPlace(label, one)))) return null;
  const city = cities.find((one) => namesPlace(label, one)) ?? (namesAnother(label, company) ? undefined : cities.find((one) => namesPlace(place, one)));
  if (!city) return { note: `You told me about an office in ${offices}. I cannot tell whether this one is there.` };
  const [asked, most] = [daysIn(label) ?? daysIn(place), Number(limit ?? 5)];
  if (most === 5 || (asked && asked <= most)) return { value: "Yes", note: `You told me an office in ${city} suits you${most === 5 ? "" : `, for at most ${days(most)} a week`}.` };
  return { note: `You told me at most ${days(most)} a week in an office. ${asked ? `They ask for ${asked}.` : "They do not say how many."}` };
}

/** About the notice period, and not how long it is: "Can your notice period be bought out?" */
const NOT_HOW_LONG = /^\W*(?:are|can|could|do|does|has|have|is|will|would)\b|\b(?:buy|bought|negotia|serving|shorten|waive)/i;
export const asksNotice = (question) => /notice period/i.test(question) && !NOT_HOW_LONG.test(question);
const ASKS_START = /\b(?:how soon|when) (?:can|could|would) you (?:be able to )?(?:start|join)\b|\bearliest (?:possible )?(?:start|joining)\b|\bdate you can (?:start|join)\b|^\W*(?:start|joining) date\b/i;
/** Another start than theirs in this job, or one that hangs on something. */
const ANOTHER_START = /\b(?:interview\w*|buy|bought|current|previous|recent|last|past|employer|school|degree)\b/i;

const IN_DAYS = { day: 1, week: 7, month: 30 };
/** The days that one choice of a list stands for: "15 to 30 days", "More than 2 months", "Immediately". */
function daysOf(option) {
  const [, low, high, plus, unit] = option.match(new RegExp(`(\\d+|${COUNT})\\s*(?:(?:-|–|to)\\s*(\\d+|${COUNT}))?\\s*(\\+)?\\s*(day|week|month)`, "i")) ?? [];
  if (!unit) return /immediate|right away|\bnow\b|^\W*(?:none|no notice)\b/i.test(option) ? [0, 0] : null;
  const [from, to] = [low, high ?? low].map((n) => count(n) * IN_DAYS[unit.toLowerCase()]);
  if (plus || /\b(?:more than|over|above|or more|at least)\b/i.test(option)) return [/more than|over|above/i.test(option) ? from + 1 : from, Infinity];
  if (/\b(?:less than|under|below|up to|within|or less|or fewer|at most|immediate\w*)\b/i.test(option)) return [0, /less than|under|below/i.test(option) ? to - 1 : to];
  return [from, to];
}

/** @param {{ label: string, type: string, options?: string[] }} field @param {object} profile @param {string} today */
export function noticeAnswer({ label, type, options = [] }, profile, today) {
  const start = ASKS_START.test(label) && !ANOTHER_START.test(label);
  if (!start && !asksNotice(label) && !/^\W*notice\W*$/i.test(label)) return null;
  const notice = Number.parseInt(profile?.cover_letter?.notice_period_days, 10);
  const from = words(profile?.cover_letter?.start_from); // a month, from someone who studies
  if (!(notice >= 0)) return !from ? { note: "You have not told me your notice period." } : options.length || type !== "text" || /\bin days\W*$/i.test(label) ? { note: `You told me when you can start: ${from}.` } : { value: from };
  const permitFirst = notice === 0 && profile?.location?.needs_visa_in?.length > 0; // nobody starts now where a permit comes first
  if (options.length) {
    const fits = options.map((option) => [option, daysOf(option)]).filter(([, range]) => range && range[0] <= notice && notice <= range[1]);
    const [option] = fits.find(([, [from, to]]) => from === to) ?? fits[0] ?? [];
    return option ? { value: option } : { note: `None of their choices fits your notice of ${days(notice)}.` };
  }
  if (type === "date") return { suggestion: new Date(Date.parse(today) + notice * 86_400_000).toISOString().slice(0, 10), note: `This is today and your ${days(notice)} of notice.` };
  if (type === "number") {
    const inUnit = notice / (/\bweeks?\b/i.test(label) ? 7 : /\bmonths?\b/i.test(label) ? 30 : 1);
    return Number.isInteger(inUnit) ? { value: String(inUnit) } : { note: `Your notice is ${days(notice)}.` };
  }
  if (start && permitFirst) return { note: "You need a permit before you can start." };
  if (start) return { value: notice ? `After my notice period of ${days(notice)}` : "I can start now" };
  return { value: /\bin days\W*$/i.test(label) ? String(notice) : notice ? days(notice) : permitFirst ? "None" : "None, I can start now" };
}

/** They ask for the figure itself: a year's pay. "Does our range work for you?", "Equity expectations" and "The least you would accept" want another answer. */
const ASKS_FIGURE = /\b(?:expect\w*|desired|target\w*|asking|requirements?|looking for)\b/i;
const ANOTHER_FIGURE = /^\W*(?:are|is|do|does|can|could|will|would|have|has)\b|\b(?:equity|stock|bonus|variable|hourly|daily|weekly|monthly|per (?:hour|day|week|month)|(?:hour|day) rate|net|in[- ]hand|take[- ]home|thousands?|minimum|lowest|least|why)\b|\(k\)/i;
export const asksFigure = (question) => ASKS_FIGURE.test(question) && !ANOTHER_FIGURE.test(question);

/** Their figure as this field takes it, or null when it cannot, or when I would have to guess the unit. */
function payFor({ label, type, options = [] }, said, home) {
  if (!asksFigure(label)) return null;
  const pay = readPay(said, { home, own: true });
  const wants = currencyIn(label, home) ?? currencyIn(label); // the second knows that "CTC" is India's word
  if (wants && pay && pay.currency !== wants) return null;
  if (options.length) {
    const holds = options.filter((option) => { const range = readPay(option, { home, own: true }); return pay?.low && range?.low && range.low <= pay.low && pay.low <= (range.open ? Infinity : range.high); });
    return holds.length === 1 ? holds[0] : null;
  }
  if (type !== "number") return said;
  if (!pay?.low || pay.per !== "year") return null;
  if (pay.currency !== "INR" || /\b(?:inr|rupees)\b|₹/i.test(label)) return String(/\b(?:lakhs?|lacs?|lpa)\b/i.test(label) ? pay.low / 1e5 : pay.low);
  return /\b(?:lakhs?|lacs?|lpa)\b/i.test(label) ? String(pay.low / 1e5) : null; // rupees or lakhs, and the form does not say
}

/**
 * The pay to ask for. What they wrote to this company goes in. What they told me when we met goes in too, unless this job may pay more: then they choose.
 * @param {{ label: string, type: string, options?: string[] }} field @param {object} profile
 * @param {{ answers: object[], asks?: string | null }} job `answers`: those to a question about pay. `asks`: what I told them to ask this company for
 */
export function payAnswer(field, profile, { answers, asks = null }) {
  const { target_range: goal, currency: home } = profile?.compensation ?? {};
  const read = (said) => { const pay = readPay(words(said), { home, own: true }); return pay?.low ? pay : null; };
  const same = answers.filter((a) => asksFigure(a.question)); // the least they would take, or an hour's rate, is no answer to this
  const mine = same.find((a) => a.from_you && a.answer);
  if (mine) {
    const value = payFor(field, mine.answer, home);
    return value ? { value, from: "you", matched: mine.question } : { suggestion: mine.answer, note: "This is what you wrote to them. I cannot tell how this form wants it." };
  }
  const told = same.find((a) => a.answer)?.answer || (read(goal) ? words(goal) : "");
  const [ask, wish] = [read(asks), read(told)];
  const [more, note] = [ask && (!wish || ask.currency !== wish.currency || ask.low > wish.low), same.find((a) => a.note)?.note];
  if (more || note) return { suggestion: more ? payFor(field, asks, home) ?? asks : undefined, note: note ?? `You told me ${told || "no figure"}. From what I found about this job, I would ask for this.` };
  if (!told) return { note: "You have not told me what pay you want." };
  const value = payFor(field, told, home);
  return value ? { value } : { suggestion: told, note: "This is the pay you told me you want. I cannot tell how this form wants it." };
}
