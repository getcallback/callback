/**
 * What they told me once, held against a question on a form: the office they would work from, their notice and the pay they want.
 * `value` is written the way this field takes it. Without one, `note` says in a few words why it is still theirs. Null when the question is about something else.
 */
import { currencyIn, namesOthers, readPay } from "../money.mjs";

const words = (value) => (typeof value === "string" ? value.trim() : "");
const COUNT = "\\d|one|two|three|four|five";
const count = (word) => (/^\d+$/.test(word) ? Number(word) : ["one", "two", "three", "four", "five"].indexOf(word.toLowerCase()) + 1);
const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;

export const namesPlace = (text, place) => new RegExp(`(?<![\\p{L}\\d])${String(place).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "iu").test(text);
/** A capital letter inside a question is most likely the name of a place, and then not of the place I had in mind. Their own name is none. */
export const namesAnother = (label, company) => /[^\s.?!:]\s+\(?(?!I\b)\p{Lu}/u.test(company ? label.replaceAll(company, "they") : label);

const PLAIN = /** @type {Map<string, Set<string>>} */ (new Map()); // a page asks this of every answer on every form
/**
 * The words of a question that are not among the plain ones it can be asked with. One is enough to leave the question to them:
 * a list of wordings to refuse is never complete, and a wrong answer goes to an employer.
 * @param {string} label @param {string} plain words, with spaces between them @param {(string | undefined)[]} [names] what it may name besides
 */
export const othersIn = (label, plain, names = []) => {
  const known = PLAIN.get(plain) ?? new Set(plain.split(/\s+/));
  PLAIN.set(plain, known);
  return names.filter(Boolean).reduce((left, name) => left.replaceAll(name, " "), label).match(/[\p{L}\d]+/gu)?.filter((word) => word === "US" || !known.has(word.toLowerCase())) ?? []; // "US" is a country, and "us" is them
};

const OFFICE = /\b(?:on-?site|office|in[- ]person|hybrid)\b/i;
const CAN_THEY = /^\W*(?:are you (?:\S+ and )?(?:able|willing|comfortable|available|open|happy|ok|okay|prepared|ready)|(?:can|could) you|(?:will|would) you be (?:able|willing|comfortable|available|open|happy))\b/i;
/** The words of a question that asks which office and how often, and nothing else: no sixth day, no bond, no start date. */
const OFFICE_WORDS = "are is be you your able willing comfortable available open happy ok okay prepared ready can could will would and to work working come coming commute commuting from in into on at of for with as the our a an this that these those they their role job position it office offices onsite site person hybrid schedule model basis setup set up arrangement policy environment mode pattern location located based day days week weeks weekly per each every everyday full time daily least most minimum maximum about around require requires required requirement expected needed 1 2 3 4 5 one two three four five";
const EVERY_DAY = /\b(?:every ?day|each day|daily|full[- ]time)\b/i;
const HOW_OFTEN = new RegExp(`\\b(${COUNT})\\b\\+?(?:\\s*(?:-|–|to)\\s*(${COUNT})\\b)?(?:\\s+\\w+)?\\s+days?\\b`, "i");
const daysIn = (text) => { const [, low, high] = text.match(HOW_OFTEN) ?? []; return EVERY_DAY.test(text) ? 5 : low ? count(high ?? low) : null; };

/** @param {{ label: string }} field @param {object} profile @param {{ place?: string, company?: string }} job `place`: what the post says about where the job is */
export function officeAnswer({ label }, profile, { place = "", company = "" } = {}) {
  if (!OFFICE.test(label) || !CAN_THEY.test(label)) return null;
  const where = words(profile?.compensation?.location_flexibility);
  if (!/\ban office in /i.test(where)) return { note: /^remote\b/i.test(where) ? "You told me you want to work remotely." : "You have not told me which office suits you." };
  // Only the sentence I write myself is a plain yes. They can change it by hand: "no more than 2 days a week", "never an office in Pune".
  const [, offices = "", limit] = where.match(/^(?:remote\b.*?,? or )?an office in (.+?)(?:, at most (\d) days? a week in the office)?\.?$/i) ?? [];
  const cities = offices.split(/ or |, /);
  // A dot ends a sentence, but not in "St. Gallen". A city without a capital letter is one they picked.
  const picked = words(profile?.location?.city).split(" and ");
  if (!cities.every((city) => (city && picked.includes(city)) || /^(?:anywhere in )?(?:the )?\p{Lu}(?:[^\d.]|(?<!\p{L}{3})\.)*$/u.test(city))) return { note: `You told me: “${where}”. I cannot tell if that is a yes to this.` };
  const more = othersIn(label, OFFICE_WORDS, [company, words(profile?.location?.country), ...cities]);
  if (more.some((word) => !/^\p{Lu}/u.test(word)) || (more.length && cities.some((one) => namesPlace(label, one)))) return null;
  const city = cities.find((one) => namesPlace(label, one)) ?? (namesAnother(label, company) ? undefined : cities.find((one) => namesPlace(place, one)));
  if (!city) return { note: `You told me about an office in ${offices}. I cannot tell whether this one is there.` };
  const [asked, most] = [daysIn(label) ?? daysIn(place), Number(limit ?? 5)];
  if (most === 5 || (asked && asked <= most)) return { value: "Yes", note: `You told me an office in ${city} suits you${most === 5 ? "" : `, for at most ${days(most)} a week`}.` };
  return { note: `You told me at most ${days(most)} a week in an office. ${asked ? `They ask for ${asked}.` : "They do not say how many."}` };
}

/** The words that ask how long their notice is or when they can start, and nothing else: no buying out, no other job, no year alone. */
const START_WORDS = "what is s your the a an my current currently official standard contractual total notice period duration length how long much many in of days weeks months day week month number require required requires do does you need give have to must with at from for and or if when soon can could would will be able start starting join joining date earliest possible available availability expected anticipated preferred ideal desired tentative approximate approximately please specify mention state enter provide share tell us our team company employer organization organisation role position job this new selected offered hired offer accepted earlier";
/** Asked for a yes or no: "Do you have a notice period?" */
const YES_OR_NO = /^\W*(?:are|can|could|do|does|has|have|is|will|would)\b/i;
const plainly = (question) => !YES_OR_NO.test(question) && !othersIn(question, START_WORDS).length;
export const asksNotice = (question) => /notice period/i.test(question) && plainly(question);
const ASKS_START = /\b(?:how (?:soon|early|quickly)|when) (?:(?:can|could|would) you|you (?:can|could|would)) (?:be able to )?(?:start|join)\b|\bearliest (?:possible )?(?:start|joining)\b|\bdate you can (?:start|join)\b|^\W*(?:start|joining) date\b|^\W*available to (?:start|join)\b/i;
/** The day they started where they are now. */
const ANOTHER_START = /\bcurrent|\bemployer\b/i;

const IN_DAYS = { day: 1, week: 7, month: 30 };
/** The days that one choice of a list stands for: "15 to 30 days", "More than 2 months", "Immediately". */
function daysOf(option) {
  const [, low, high, plus, unit] = option.match(new RegExp(`(?<![\\d.,/])(\\d+|${COUNT})\\s*(?:(?:-|–|to)\\s*(\\d+|${COUNT}))?\\s*(\\+)?\\s*(day|week|month)`, "i")) ?? [];
  if (!unit) return /immediate|right away|\bnow\b|^\W*(?:none|no notice)\b/i.test(option) ? [0, 0] : null;
  const [from, to] = [low, high ?? low].map((n) => count(n) * IN_DAYS[unit.toLowerCase()]);
  if (plus || /\b(?:(?:more|longer|greater) than|over|above|or more|at least)\b|>|≥/i.test(option)) return [/than|over|above|>(?!=)/i.test(option) ? from + 1 : from, Infinity];
  if (/\b(?:(?:less|fewer|shorter) than|under|below|up to|within|or less|or fewer|at most|immediate\w*)\b|<|≤/i.test(option)) return [0, /than|under|below|<(?!=)/i.test(option) ? to - 1 : to];
  return [from, to];
}

/** The units that a form counts in: a box for a number, a list, or "(in weeks)" behind the question. */
function unitsAsked({ label, type, options = [] }) {
  const units = [...new Set(label.toLowerCase().match(/\b(?:day|week|month)(?=s?\b)/g))];
  return units.length > 1 || type === "number" || options.length || /(?:\bin\s+|\(\s*)\w+\W*$/i.test(label) ? units : [];
}

/** @param {{ label: string, type: string, options?: string[] }} field @param {object} profile @param {string} today */
export function noticeAnswer({ label, type, options = [] }, profile, today) {
  const start = ASKS_START.test(label) && !ANOTHER_START.test(label) && plainly(label);
  if (!start && !asksNotice(label) && !/^\W*notice\W*$/i.test(label)) return null;
  const notice = Number.parseInt(profile?.cover_letter?.notice_period_days, 10);
  const units = unitsAsked({ label, type, options });
  const unit = units.length === 1 ? units[0] : null;
  const from = words(profile?.cover_letter?.start_from); // a month, or what has to happen first
  if (!from && !(notice >= 0)) return { note: "You have not told me when you can start." };
  // Their own words say more than the days of their notice. Only a list or a box for a number, about the notice itself, takes the days.
  const byDays = !start && (notice > 0 ? options.length || type === "number" || unit : notice === 0 && !options.length);
  if (from && !byDays) return options.length || type !== "text" || unit ? { note: `You told me when you can start: ${from}.` } : { value: from };
  const yours = notice ? `Your notice is ${days(notice)}.` : "You told me that you have no notice to serve.";
  const permitFirst = notice === 0 && profile?.location?.needs_visa_in?.length > 0; // nobody starts now where a permit comes first
  if (options.length) {
    const fits = options.map((option) => [option, daysOf(unit && /\d/.test(option) && !/day|week|month/i.test(option) ? `${option} ${unit}` : option)]).filter(([, range]) => range && range[0] <= notice && notice <= range[1]);
    // Of "90 days or less" and "60 days or less" both are true, and the closer one says it better.
    const [option] = fits.sort(([, a], [, b]) => (a[1] - a[0]) - (b[1] - b[0]) || 0)[0] ?? [];
    return option ? { value: option } : { note: `${yours} None of their choices fits.` };
  }
  if (units.length > 1 && type === "number" && notice) return { note: `${yours} They name more than one unit, and I cannot tell which one they want.` };
  if (type === "date") return { suggestion: new Date(Date.parse(today) + notice * 86_400_000).toISOString().slice(0, 10), note: notice ? `This is today and your ${days(notice)} of notice.` : "This is today, because you told me that you have no notice to serve." };
  if (type === "number" || (unit && !start)) {
    if (start && !unit) return { note: `${yours} I cannot tell which number they want.` };
    const inUnit = notice / IN_DAYS[unit ?? "day"];
    return Number.isInteger(inUnit) ? { value: String(inUnit) } : { note: `${yours} That does not come out in whole ${unit}s, so this one is yours.` };
  }
  if (start && permitFirst) return { note: "You need a permit before you can start." };
  if (start) return { value: notice ? `After my notice period of ${days(notice)}` : "I can start now" };
  return { value: notice ? days(notice) : permitFirst || from ? "None" : "None, I can start now" };
}

/** They ask for the figure itself: a year's pay. "Does our range work for you?", "Equity expectations", "Expected salary p.m." and "The least you would accept" want another answer. */
const ASKS_FIGURE = /\b(?:expect\w*|desired|target\w*|asking|requirements?|looking for)\b/i;
const PAY_WORDS = "what what's is are s your the a an please share state enter provide mention specify indicate tell give us me with expected expectation expectations expecting expect desired target targeted asking requirement requirements looking salary salaries compensation pay ctc package remuneration wage wages cost to company total annual annually annum yearly year per p base fixed gross before tax range figure amount number in for of and or on do you have would like be this role position job opportunity at our regarding terms currency inr usd eur gbp cad aud sgd aed chf jpy rs rupee rupees dollar dollars euro euros pound pounds lakh lakhs lac lacs lpa";
export const asksFigure = (question, company) => ASKS_FIGURE.test(question) && !YES_OR_NO.test(question) && !question.includes("%") && !othersIn(question, PAY_WORDS, [company]).length;

/** Only questions in English get here, and there "40.000 euros" is forty. */
const inEnglish = (said, home) => {
  const written = said.replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.,]*\d)/g, (n) => n.replaceAll(".", ","));
  return readPay(written, { home, own: true })?.low === readPay(said, { home, own: true })?.low ? written : said;
};

/** Asked by the month. A year's pay is no twelve of them everywhere, so this takes only what they said by the month. */
const BY_MONTH = /\b(?:(?:per|a) )?month(?:ly)?\b|\bp\.?\s?m\b\.?/gi;
const IN_LAKHS = /\b(?:lakhs?|lacs?|lpa)\b/i;
/** Their figure as this field takes it, or null when it cannot, or when I would have to guess the unit. `wrote`: they wrote it to this company, so a text box gets it as it is. */
function payFor({ label, type, options = [] }, said, home, wrote = false) {
  const plain = label.replace(BY_MONTH, " ");
  const per = plain === label ? "year" : "month";
  // A list beside "amount" says of what, and nothing says which one of two is meant: "monthly" and "a year", or "monthly" in lakhs, which are counted by the year.
  if (!asksFigure(plain) || /: amount$/i.test(label) || (per === "month" && (IN_LAKHS.test(label) || /\b(?:years?|yearly|annual(?:ly)?|annum)\b/i.test(label)))) return null;
  const pay = readPay(said, { home, own: true });
  if (per === "month" && (pay?.per !== per || options.length)) return null;
  const wants = currencyIn(label, home) ?? currencyIn(label); // the second knows that "CTC" is India's word
  if (pay && (wants ? pay.currency !== wants : namesOthers(label, home, pay.currency))) return null;
  if (options.length) {
    // "$200,000+" is no place for ₹38 lakh, and neither is a "200k+" that may be dollars.
    const holds = options.filter((option) => { const range = readPay(option, { home, own: true }); return pay?.low && range?.low && range.currency === pay.currency && range.low <= pay.low && pay.low <= (range.open ? (pay.currency === "INR" && !(wants ?? currencyIn(option)) ? 0 : Infinity) : range.high); });
    return holds.length === 1 ? holds[0] : null;
  }
  // "Expected CTC (In LPA)" is one number in lakhs, and of a range that is the one they ask for first.
  if (type !== "number" && (wrote || !IN_LAKHS.test(label) || !pay?.low || pay.currency !== "INR" || pay.per !== "year")) return inEnglish(said, home);
  if (!pay?.low || pay.per !== per) return null;
  const figure = per === "month" ? pay.said[0] : pay.low;
  if (pay.currency !== "INR" || /\b(?:inr|rupees)\b|₹/i.test(label)) return String(IN_LAKHS.test(label) ? figure / 1e5 : figure);
  return IN_LAKHS.test(label) ? String(pay.low / 1e5) : null; // rupees or lakhs, and the form does not say
}

/**
 * The pay to ask for. What they wrote to this company goes in. What they told me when we met goes in too, unless this job may pay more: then they choose, with my figure beside it.
 * @param {{ label: string, type: string, options?: string[] }} field @param {object} profile
 * @param {{ answers: object[], asks?: string | null }} job `answers`: those to a question about pay. `asks`: what I told them to ask this company for
 */
export function payAnswer(field, profile, { answers, asks = null }) {
  const { target_range: goal, currency: home } = profile?.compensation ?? {};
  const read = (said) => { const pay = readPay(words(said), { home, own: true }); return pay?.low ? pay : null; };
  const same = answers.filter((a) => asksFigure(a.question)); // the least they would take, or an hour's rate, is no answer to this
  const mine = same.find((a) => a.from_you && a.answer);
  if (mine) {
    const value = payFor(field, mine.answer, home, true);
    return value ? { value, from: "you", matched: mine.question } : { suggestion: mine.answer, note: "This is what you wrote to them. I cannot tell how this form wants it." };
  }
  const told = same.find((a) => a.answer)?.answer || (read(goal) ? words(goal) : "");
  const [ask, wish] = [read(asks), read(told)];
  const [more, note] = [ask && (!wish || ask.currency !== wish.currency || ask.low > wish.low), same.find((a) => a.note)?.note];
  const offer = ask ? payFor(field, asks, home) ?? asks : undefined;
  if (more || note) return { suggestion: offer, note: note ?? `You told me ${told || "no figure"}. From what I found about this job, I would ask for this.` };
  if (!told) return { note: "You have not told me what pay you want." };
  const value = payFor(field, told, home);
  const least = read(profile?.compensation?.minimum);
  if (value && value !== inEnglish(told, home) && !field.options?.length && wish.low < wish.high && least?.currency === wish.currency && wish.low <= least.low) return { suggestion: offer, note: "The lowest figure you told me is also the least you would take, and this form asks for one figure." };
  return value ? { value } : { suggestion: told, note: "This is the pay you told me you want. I cannot tell how this form wants it." };
}
