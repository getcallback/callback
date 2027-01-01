/** What an offer is really worth: what reaches the bank each month, what is only counted in the total, and the dates of leaving one job for another. Claude finds and quotes the figures, and the sums are done here. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAllIn } from '../engine/all-in-comp.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { askClaude } from './claude.mjs';
import { inDigits, moneyIn, namesPay, partsOf, sayMoney } from '../web/src/lib/money.mjs';
import { restIsSame } from '../web/src/lib/offers.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';
import { whoHires } from './companies.mjs';
import { flat, inventedQuote, plainPauses, problems, sharedWords, within } from './grounding.mjs';
import { marketRules } from './market.mjs';
import { list, shape } from './schema.mjs';
import { dates } from './settle.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'ctc.md');

const text = (description) => ({ type: 'string', description });
const maybe = (schema) => ({ anyOf: [{ type: 'null' }, schema] });
const number = (description) => ({ type: ['number', 'null'], description });
const yes = (description) => ({ type: 'boolean', description });
const quote = text('The words of the offer that say it, copied exactly, with the figure in them');
const copied = (what) => ({ type: ['string', 'null'], description: `The words of the offer that say ${what}, copied exactly. Null when it does not say` });
const inTotal = yes('Whether the yearly total already includes it');

const PACKAGE_SCHEMA = shape({
  currency: { type: ['string', 'null'], description: 'Three letter code, such as INR' },
  total: maybe(shape({ amount: { type: 'number', description: 'The yearly figure the offer calls the whole package, such as the CTC' }, quote })),
  lines: list(20, shape({
    kind: { enum: ['basic', 'allowance', 'fixed', 'employer_pf', 'gratuity', 'insurance', 'benefit'], description: 'basic and allowance are salary paid every month. fixed is one figure for all the fixed pay. The others are paid for you or kept for later. employer_pf is only the share an employer in India pays into the provident fund: a pension or a 401(k) payment elsewhere is a benefit' },
    name: text('What the offer calls it'), amount: number('As stated'), per: { enum: ['month', 'year'] },
    counted: { enum: ['in fixed', 'in total', 'on top'], description: 'in fixed: part of the fixed pay figure. in total: beside the fixed pay, inside the yearly total. on top: in neither' }, quote,
  })),
  variable: maybe(shape({ amount: number('For a year, at target. 0 when the offer says there is none'), percent_of_fixed: number('When it is stated as a share of the fixed pay'), in_total: inTotal, promised: yes('True only when the offer guarantees it'), paid: { type: ['string', 'null'], description: 'When it is paid, such as "every March"' }, depends_on: { type: ['string', 'null'], description: 'What decides how much is paid, as a phrase that follows "it depends on"' }, quote })),
  once: list(5, { ...shape({ name: text('Such as Joining bonus'), amount: number('As stated, in the currency its quote names'), in_total: inTotal, back: { type: ['string', 'null'], description: 'What is paid back and when, in one sentence' }, quote }), description: 'Money that is theirs once, such as a joining bonus. Leave out what only pays back a cost they had, such as a notice buyout or a move' }),
  stock: maybe(shape({ what: text('What it is, such as "2,000 stock options at ₹10 each"'), amount: number('The value of the whole grant, only when the offer states one, in the currency its quote names'), in_total: inTotal, years: number('Years until all of it is theirs'), first_months: number('Months until the first part is theirs'), leaving: { type: ['string', 'null'], description: 'What happens to it when they leave, in one sentence' }, quote,
    options: yes('True when they have to buy the shares, as with stock options. False when they are given them, as with stock units'), listed: yes('True only when the shares trade on a stock exchange: the offer names the exchange, a ticker or a closing price, or you know it for certain of this company'),
    of_all: copied('how many shares the company has in all, or what part of the company these are'), price: copied('what they pay for each share'), last_price: copied('what one share was worth when it was last priced, such as in the last round of funding'),
  })),
  salaries_a_year: { type: ['integer', 'null'], description: 'How many monthly salaries the offer pays in a year, such as 13 or 14, only when it says so' },
  start_on: { type: ['string', 'null'], description: 'The joining date as YYYY-MM-DD' },
  answer_by: { type: ['string', 'null'], description: 'The last day to accept, as YYYY-MM-DD. When the offer counts days from another date, count them on the calendar before you answer' },
  notice: maybe(shape({ days: { type: 'integer', description: 'Notice they must give this company, in days. A month is 30' }, quote })),
  probation: maybe(shape({ months: { type: 'number' }, says: text('What is different while it lasts, in one sentence'), quote })),
  place: maybe(shape({ says: text('Where they work and how many days in the office, in under ten words, such as "Pune, two days a week in the office"'), quote })),
  check: maybe(shape({ days: { type: 'integer', description: 'The most working days that a background check, or another step the offer names, takes after they sign and before the company files for a visa or they can start, as the offer states it. A week is 5' }, quote })),
  bond: maybe(shape({ says: text('What they must stay for or pay back, how much and for how long, in one sentence'), quote })),
});

/** Every amount a quote can state, read as "1,25,000", "42.5 LPA" or "€28.000" are meant. A small number alone can be in lakhs, as a table's heading says. */
const amountsIn = (words) => [words, inDigits(words)].flatMap((form) => moneyIn(form)).flatMap(({ low, high, bare, could }) => [low, high, ...(bare && low < 1000 ? could : [])]);
/** The words for 13 and 14 salaries a year that `inDigits` leaves as they are, in the languages of the places that pay them. */
const SALARIES = { 13: '|thirteenth|dreizehn|treiz|tredic|trece|d[eé]cimo terceir|dertien|annual wage supplement', 14: '|fourteenth|vierzehn|quatorz|quattordic|cator[cz]e|veertien' };
const NONE = /\b(?:no|none|nil|zero|not|without)\b/i;

export function checkPackage(data, offer) {
  const parts = [data.total, ...data.lines, data.variable, ...data.once, data.stock].filter(Boolean);
  // "There is no variable pay" is an amount too, and it has no figure in it.
  const isIn = ({ amount, quote: words }) => amountsIn(words).some((n) => Math.abs(n - amount) < 1) || (amount === 0 && NONE.test(words));
  const off = parts.find((part) => part.amount !== null && !isIn(part));
  const { salaries_a_year: salaries } = data;
  return problems(
    inventedQuote([...[...parts, data.notice, data.probation, data.place, data.check, data.bond].filter(Boolean).map((part) => part.quote), data.stock?.of_all, data.stock?.price, data.stock?.last_price], offer)?.replace('in the post', 'in the offer'),
    off && `the amount ${off.amount} is not in its quote "${off.quote}". Quote the words with that figure, as the offer states it, or use null.`,
    salaries && !(salaries >= 12 && salaries <= 16 && new RegExp(`(?<!\\d)${salaries}(?!\\d)${SALARIES[salaries] ?? ''}`, 'i').test(inDigits(offer))) && `\`salaries_a_year\` is ${salaries}, and the offer does not say that. Use null.`,
    [data.start_on, data.answer_by].some((day) => day && !isDay(day)) && '`start_on` and `answer_by` must be real days, written YYYY-MM-DD, or null.',
  );
}

export async function readPackage({ company, title, offer, today = localToday(), ask = askClaude }) {
  const data = await ask({
    task: 'offer', schema: PACKAGE_SCHEMA, system: `${readFileSync(PROMPT, 'utf8')}\n\n${marketRules('offer')}`,
    prompt: `${title} at ${whoHires(company)}. Today is ${today}.\n\n${within('offer', offer)}`,
    check: (made) => checkPackage(made, offer),
  });
  return JSON.parse(JSON.stringify(data), (key, value) => (typeof value === 'string' && key !== 'quote' ? plainPauses(value) : value));
}

/**
 * Income tax on a salary in India for one tax year, in the new regime, and what PF asks at least. Slabs, surcharge, rebate and cess: incometax.gov.in's page for salaried people, for the year to March 2026.
 * Tax guides say that Budget 2026 kept them, and give the ₹75,000 taken off a salary first. PF wage ceiling: the gazette notification of 17 September 2026.
 * shortcut: one year's rates, put in the next ones each April. Outside these days no monthly figure is shown.
 */
const INDIA = {
  from: '2026-04-01', until: '2027-03-31', free: 75_000,
  slabs: [[4e5, 0.05], [8e5, 0.1], [12e5, 0.15], [16e5, 0.2], [20e5, 0.25], [24e5, 0.3]],
  no_tax_to: 12e5, surcharge: [[50e5, 0.1], [1e7, 0.15], [2e7, 0.25]], cess: 0.04,
  pf: 0.12, least_pf: 0.12 * 25_000 * 12, professional_tax: 2_500,
};

export function indiaTax(salary) {
  const taxable = Math.max(0, salary - INDIA.free);
  const before = (sum) => INDIA.slabs.reduce((tax, [above, rate], i) => tax + rate * Math.max(0, Math.min(sum, INDIA.slabs[i + 1]?.[0] ?? Infinity) - above), 0);
  if (taxable <= INDIA.no_tax_to) return 0;
  const at = INDIA.surcharge.findLastIndex(([above]) => taxable > above);
  let tax = Math.min(before(taxable), taxable - INDIA.no_tax_to);
  // Just past a line, the extra tax is never more than the extra pay.
  if (at >= 0) tax = Math.min(tax * (1 + INDIA.surcharge[at][1]), before(INDIA.surcharge[at][0]) * (1 + (INDIA.surcharge[at - 1]?.[1] ?? 0)) + taxable - INDIA.surcharge[at][0]);
  return tax * (1 + INDIA.cess);
}

const add = (amounts) => amounts.reduce((sum, n) => sum + (n ?? 0), 0);
const KEPT = ['employer_pf', 'gratuity', 'insurance', 'benefit'];
const CODES = new Set(Intl.supportedValuesOf('currency'));
/** The currency a part is stated in, from the words it quotes, also one I have no names for, or that of the salary when they name none. */
function currencyOf({ amount, quote: words }, salary) {
  const known = amount && moneyIn(words ?? '').find(({ low, high }) => low === amount || high === amount)?.currency;
  const beside = (words ?? '').match(/\b[A-Z]{3}(?=\s?\d)|(?<=\d\s?)[A-Z]{3}\b|\p{Sc}(?=\s?\d)|(?<=\d\s?)\p{Sc}/gu) ?? [];
  return known || (amount && beside.find((name) => CODES.has(name) || /[^\w$€£₹¥]/.test(name))) || salary;
}

/** The yearly sums of an offer, and what it leaves in the bank each month. `sure`: the year without the part they may decide not to pay, which is `unsure`. */
export function packageSums(offer, today = localToday()) {
  // A salary can be paid 13 or 14 times a year. What they pay for you beside it is counted by the month.
  const yearly = ({ kind, amount, per }) => (amount === null ? null : per === 'month' ? amount * (KEPT.includes(kind) ? 12 : offer.salaries_a_year ?? 12) : amount);
  const only = (...kinds) => offer.lines.filter((line) => kinds.includes(line.kind));
  const fixed = yearly(only('fixed')[0] ?? { amount: null });
  const split = add(only('basic', 'allowance').map(yearly));
  const said = add(only('basic').map(yearly));
  const basic = said || (fixed ?? (split || offer.total?.amount) ?? 0) / 2;
  // "12% of basic" beside a basic pay is a figure. "PF" alone is not, so its amount is a guess.
  const guess = ({ kind, amount, quote: words }) => kind === 'employer_pf' && amount === null && !(said && /\b12\s?%/.test(words));
  // The 12% is the rule in India. Elsewhere a share without a figure stays out of the sums.
  const kept = only(...KEPT).map((line) => ({ ...line, yearly: yearly(line) ?? (line.kind === 'employer_pf' && offer.currency === 'INR' ? basic * INDIA.pf : null), guess: guess(line) }));
  const keptIn = (...where) => add(kept.filter((line) => where.includes(line.counted)).map((line) => line.yearly));
  // Another currency never goes into a sum of this one. The page shows it beside the sum.
  const here = (part) => currencyOf(part, offer.currency) === offer.currency;
  const stock = offer.stock?.amount && here(offer.stock) ? offer.stock.amount / (offer.stock.years || 1) : null;
  const apart = keptIn('in total') + add(offer.once.filter((one) => one.in_total && here(one)).map((one) => one.amount)) + (offer.stock?.in_total ? stock ?? 0 : 0);
  const { percent_of_fixed: share, in_total: inside } = offer.variable ?? {};
  // Shares or a bonus inside the total without a figure in its currency: nobody can say what the total leaves for the pay.
  const unpriced = (offer.stock?.in_total && stock === null) || offer.once.some((one) => one.in_total && (one.amount === null || !here(one)));
  // A "base salary" is the whole of the fixed pay in most countries. With only a total, the fixed pay and its share fill what the other parts leave.
  const ofFixed = fixed ?? (split && split >= (offer.total?.amount ?? 0) * 0.6 ? split + keptIn('in fixed') : inside && offer.total && !unpriced ? (offer.total.amount - apart) / (1 + share / 100) : null);
  const variable = offer.variable && (offer.variable.amount ?? (share && ofFixed ? (ofFixed * share) / 100 : null));
  const beside = apart + (inside ? variable ?? 0 : 0);
  // The lines of a salary table when they cover the fixed pay; a letter that names only basic does not.
  const byLine = split > 0 && split >= (fixed ?? 0) * 0.6;
  const paid = byLine ? split : fixed !== null ? fixed - keptIn('in fixed') : offer.total && !unpriced && !(inside && variable === null) ? offer.total.amount - beside : null;
  const missing = paid !== null && offer.total ? offer.total.amount - paid - keptIn('in fixed') - beside : 0;
  const pf = add(kept.filter((line) => line.kind === 'employer_pf').map((line) => line.yearly));
  // "Employer PF, gratuity and insurance: 3,00,000" has their share in it, without saying how much of it.
  const pfInside = !pf && kept.some((line) => /\bE?PF\b|provident fund/i.test(`${line.name} ${line.quote}`));
  // Shares that nobody can sell are worth nothing in a year's pay, whatever the offer says of them.
  const whole = paid ? computeAllIn({ base: paid, bonusPct: (100 * (variable ?? 0)) / paid, matchPct: (100 * pf) / paid, health: add(kept.map((line) => line.yearly)) - pf, ptoDays: 0, equity: (offer.stock?.listed && stock) || 0 }).allIn : null;
  const unsure = offer.variable?.promised ? 0 : variable ?? 0;
  return {
    paid, fixed: fixed ?? (paid && byLine ? paid + keptIn('in fixed') : paid), kept, variable, stock, whole, sure: whole && whole - unsure, unsure, missing: offer.total && Math.abs(missing) > offer.total.amount * 0.01 ? missing : 0,
    month: inTheBank({ offer, paid, basic, said, pf, pfInside, guessed: kept.find((line) => line.guess), variable, byLine }, today),
  };
}

/** Each month after tax and PF. Two figures when the offer gives no figure for PF. */
function inTheBank({ offer, paid, basic, said, pf, pfInside, guessed, variable, byLine }, today) {
  if (offer.currency !== 'INR' || !paid || today < INDIA.from || today > INDIA.until) return null;
  const month = (pay, own) => (pay - own - indiaTax(pay) - INDIA.professional_tax) / 12;
  const share = basic * INDIA.pf;
  const least = Math.min(share, INDIA.least_pf);
  const inside = !byLine && guessed?.counted === 'in fixed'; // their share is already out of the salary
  const theirsApart = byLine || pfInside || (guessed && !inside); // it is not taken from the fixed pay
  const [low, high] = guessed ? [month(paid, share), month(paid + (inside ? share - least : 0), least)] : pf ? [month(paid, pf), month(paid, pf)] : [month(paid - (theirsApart ? 0 : share), share), month(paid, least)];
  return {
    low, high, more: variable ? variable - indiaTax(paid + variable) + indiaTax(paid) : null,
    assumed: [
      "The new tax regime at this year's rates, for a full year with no other income.",
      pf && !guessed ? 'You pay as much into PF as they do.' : `${guessed ? 'The offer names PF and gives no figure for it.' : pfInside ? 'The offer gives PF together with other benefits, and no figure for PF alone.' : 'The offer does not mention PF.'} The lower figure takes 12% of basic pay from you${theirsApart ? '' : ' and the same again for their share'}. The higher one takes only the least that PF asks for, ₹3,000 a month.`,
      ...(said || (pf && !guessed) ? [] : ['Basic pay is half of the fixed pay, because the offer gives no figure.']),
      'Professional tax of ₹2,500 a year, the most a state can take.',
    ],
  };
}

/** A clause that limits work of their own, when they have a project of their own and neither the offer nor my reading speaks of it. A clause that says what they build is theirs limits nothing. For the page. @param {string[]} projects */
export function ownProject(offer, projects) {
  const [name] = projects;
  const { own_work: says } = termsOf(offer.clauses, []);
  const known = [offer.text, ...(offer.settle ?? []).map(({ what, why }) => `${what} ${why}`), ...(offer.promised ?? []).map(({ promise, note }) => `${promise} ${note}`)].join('\n').toLowerCase();
  return says && !/\byours\b|\byou (?:also )?keep\b/i.test(says) && name && !projects.some((one) => known.includes(one.toLowerCase())) ? { what: `Your own project, ${name}`, why: `${says} Ask for their yes to ${name} in writing before you sign.` } : null;
}

/** Leaving the job they have: the last day if they resign today, and how that meets the new start date. `mine`: their notice period in days. `gone`: the day they resigned and their last day, once they have. */
export function leaving(start, mine, today = localToday(), country = null, gone = null) {
  if (!mine && !gone) return null;
  const { last_day, resign_by, gap } = dates({ country, today, days: mine, start, resigned: gone?.resigned_on, agreed: gone?.last_day });
  if (gone && last_day < today) return null;
  return { mine, last_day, resign_by, short_by: Math.max(0, -(gap ?? 0)), ...(gone && { resigned: true }) };
}

/** An old offer has only its yearly figures. */
const fromPay = ({ currency, fixed, variable, joining, benefits, equity }) => {
  const plain = (amount) => ({ amount, in_total: false, quote: '' });
  return {
    currency, total: null, start_on: null, answer_by: null, notice: null, probation: null, place: null, bond: null,
    lines: [fixed && { kind: 'fixed', name: 'Fixed pay', amount: fixed, per: 'year', counted: 'in total' }, benefits && { kind: 'benefit', name: 'Benefits', amount: benefits, per: 'year', counted: 'on top' }].filter(Boolean),
    variable: typeof variable === 'number' ? { ...plain(variable), percent_of_fixed: null, promised: false, paid: null, depends_on: null } : null,
    once: joining ? [{ ...plain(joining), name: 'Joining bonus', back: null }] : [],
    stock: equity ? { ...plain(null), what: equity, years: null, first_months: null, leaving: null } : null,
  };
};

/** What an offer ties them to beside its pay, found among its clauses by the words people use for it. */
const TERMS = {
  compete: /\bnon-?\s?compet|\bcompetitors?\b|\bcompeting\b|\bafter\b[^.]{0,80}\b(?:may|shall|will) not (?:work|be employed)\b|wettbewerb/i,
  on_call: /\bon[- ]?call\b|\bstand-?by\b|rufbereitschaft/i,
  own_work: /\bopen[- ]source\b|\b(?:side|outside|other|additional|secondary) (?:paid )?(?:work|jobs?|employment|projects?|activit\w+)\b|\b(?:your|their) own projects?\b|nebent(?:ä|ae)tigkeit/i,
};
/** @param {string[]} projects the names of their own projects, because a clause can be about one of them by its name */
function termsOf(clauses = [], projects) {
  const about = (words) => projects.some((name) => words.toLowerCase().includes(name.toLowerCase()));
  return Object.fromEntries(Object.entries(TERMS).map(([id, words]) => [id, clauses.find((clause) => { const said = `${clause.about} ${clause.quote}`; return words.test(said) || (id === 'own_work' && about(said)); })?.says ?? null]));
}

/** Everything the page and the comparison show about the money, the dates and the ties. `offer`: as saved on the application. */
export function offerFigures(offer, { mine = null, gone = null, today = localToday(), country = null, projects = [] } = {}) {
  const parts = offer.package ?? fromPay(offer.pay);
  const { stock, currency } = parts;
  return {
    ...parts, ...packageSums(parts, today), once: parts.once.map((one) => ({ ...one, currency: currencyOf(one, currency) })),
    variable_terms: parts.variable, stock_terms: stock && { ...stock, value: stock.amount ? { amount: stock.amount, currency: currencyOf(stock, currency) } : null },
    // An old offer has the place only among its clauses.
    place: parts.place?.says ?? offer.clauses?.find(({ about }) => /\b(?:place|location|office|remote)\b/i.test(about))?.says ?? null,
    leaving: leaving(parts.start_on, mine, today, country, gone), terms: termsOf(offer.clauses, projects),
  };
}

const counted = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const longDay = (day) => new Date(`${day}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const STATES = ['Better', 'New', 'Worse', 'Gone', 'Different', 'New words', 'Still missing'];

/**
 * What a new version of an offer changes, from the two readings: better, worse, only different, and what neither version says.
 * A figure is held against the same figure. Of new words I only say that they are new, because no rule here can tell which are better.
 * @param {object} before @param {object} now two offers as saved on the application
 * @returns {{ what: string, why: string, state: string }[]}
 */
export function offerChanges(before, now) {
  const [was, is] = [before, now].map((offer) => { const parts = offer.package ?? fromPay(offer.pay); return { ...parts, ...packageSums(parts), stock_terms: parts.stock, variable_quote: parts.variable?.quote }; });
  const changes = [];
  const told = []; // the words of the offer behind each figure below
  const add = (what, why, state, words = []) => { changes.push({ what, why, state }); told.push(...words); };
  /** One thing both may name. `more`: whether more of it is better, null when only they can say. `asked`: it is missing when neither names it. */
  const hold = (what, [a, b], { say, gap = say, up = 'more', down = 'less', more = true, asked = false }, words) => {
    if (a === null && b === null) { if (asked) add(what, 'Neither version says.', 'Still missing'); }
    else if (b === null) add(what, `It was ${say(a)}, and this version does not say.`, 'Gone');
    else if (a === null) add(what, `${say(b)}. The last version did not say.`, 'New', words);
    else if (a !== b) add(what, `${say(b)}. It was ${say(a)}, so that is ${gap(Math.abs(b - a))} ${b > a ? up : down}.`, more === null ? 'Different' : (b > a) === more ? 'Better' : 'Worse', words);
  };
  const both = (read) => [read(was) ?? null, read(is) ?? null];
  const fixed = ({ lines, paid, salaries_a_year: salaries }) => { const line = lines.find(({ kind }) => kind === 'fixed'); return line?.amount ? line.amount * (line.per === 'month' ? salaries ?? 12 : 1) : paid; };
  const once = (offer) => (offer.once.some(({ amount }) => amount) ? offer.once.reduce((sum, { amount }) => sum + (amount ?? 0), 0) : null);
  /** Where a part names another currency than the pay, both amounts side by side, with a verdict only when the two share one. False when all are in the pay's own. */
  const apart = (what, read) => {
    const [a, b] = [was, is].map((offer) => read(offer).filter((part) => part?.amount).map((part) => ({ ...part, currency: currencyOf(part, offer.currency) })));
    if ([...a, ...b].every(({ currency }) => currency === is.currency)) return false;
    const say = (list) => list.map(({ amount, currency, years }) => `${sayMoney(amount, currency)}${years ? ` over ${years} years` : ''}`).join(' and ');
    const one = new Set([...a, ...b].map(({ currency }) => currency)).size === 1;
    const [before, now] = [a, b].map((list) => list.reduce((sum, { amount, years }) => sum + amount / (years || 1), 0));
    if (say(a) !== say(b)) add(what, `${b.length ? say(b) : 'This version does not say'}. ${!a.length ? 'The last version did not say.' : `It was ${say(a)}.${b.length && !one ? ' They are in two currencies, so I do not say which is more.' : ''}`}`, !a.length ? 'New' : !b.length ? 'Gone' : !one || before === now ? 'Different' : now > before ? 'Better' : 'Worse', b.map(({ quote }) => quote));
    return true;
  };
  if (was.currency === is.currency) {
    const pay = { say: (amount) => sayMoney(amount, is.currency) };
    hold('Fixed pay, a year', both(fixed), { ...pay, asked: true }, is.lines.filter(({ kind }) => !KEPT.includes(kind)).map(({ quote }) => quote));
    hold('Variable pay, a year', both((offer) => offer.variable), pay, [is.variable_quote]);
    if (!apart('Paid once', (offer) => offer.once)) hold('Paid once', both(once), pay, is.once.map(({ quote }) => quote));
    hold('The whole package', both(({ total }) => total?.amount), pay, [is.total?.quote]);
    if (!apart('What the stock is worth', (offer) => [offer.stock_terms])) hold('What the stock is worth', both(({ stock }) => stock), { ...pay, asked: Boolean(is.stock_terms) });
  }
  const day = { say: (n) => longDay(new Date(n * 86_400_000).toISOString().slice(0, 10)), gap: (n) => counted(n, 'day'), up: 'later', down: 'earlier', asked: true };
  const inDays = (date) => date && Date.parse(date) / 86_400_000;
  const dated = (date) => (date ? now.clauses.map(({ quote }) => quote).filter((quote) => flat(quote).includes(flat(longDay(date)))) : []);
  hold('The day they want your answer', both(({ answer_by: by }) => inDays(by)), day, dated(is.answer_by));
  hold('The day you start', both(({ start_on: on }) => inDays(on)), { ...day, more: null }, dated(is.start_on));
  hold('Your notice to leave them', both(({ notice }) => notice?.days), { say: (n) => counted(n, 'day'), up: 'longer', down: 'shorter', more: null, asked: !/\bat[- ]will\b/i.test(now.text ?? '') }, [is.notice?.quote]); // at will means that there is none
  hold('Probation', both(({ probation }) => probation?.months), { say: (n) => counted(n, 'month'), up: 'longer', down: 'shorter', more: false }, [is.probation?.quote]);
  const [old, text, said] = [flat(before.text), flat(now.text), told.filter(Boolean).map(flat)];
  const letter = flat(partsOf(before.text).at(-1)); // what stood only in an email about it is no part of the letter that is gone
  const isTold = (quote) => said.some((one) => one.includes(quote) || quote.includes(one));
  for (const { about, says, quote } of now.clauses) if (!old.includes(flat(quote)) && !isTold(flat(quote))) add(about, says, 'New words');
  // The two lines above have said already that the notice or the probation is gone.
  const saidGone = [[was.notice, is.notice], [was.probation, is.probation]].flatMap(([then, now]) => (then?.quote && !now ? flat(then.quote) : []));
  for (const { about, quote } of before.clauses) if (!saidGone.some((one) => one.includes(flat(quote)) || flat(quote).includes(one)) && letter.includes(flat(quote)) && !text.includes(flat(quote)) && !now.clauses.some((clause) => flat(clause.about) === flat(about)) && !namesPay(quote)) {
    // Three words that say something in common: the clause they asked to change. That it is gone is what they wanted.
    const wanted = (before.settle ?? []).some(({ what, why }) => sharedWords(`${what} ${why}`, `${about} ${quote}`) > 2);
    add(about, `${wanted ? 'You asked for this. ' : ''}I do not find these words in it any more: \u201c${quote.replace(/\.$/, '')}\u201d.`, wanted ? 'Better' : 'Gone');
  }
  for (const { promise, state } of now.promised) if (state === 'missing' && !restIsSame(promise)) add(promise, 'They promised it, and this version does not have it.', 'Still missing');
  return changes.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state));
}
