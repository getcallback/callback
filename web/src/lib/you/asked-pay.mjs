/** The pay I ask for and the lowest they take. They answer both on one page, so the page works these out while they answer, and the agent once they have. */
import { homeCurrency, inDigits, moneyIn, moneyOf, readPay, sayMoney } from "../money.mjs";

/** What a number counts when it is no pay: "1,000 people", "3 days". */
const COUNTED = String.raw`(?!\s*(?:%|percent|people|persons?|employees|engineers|developers|colleagues|users|customers|companies|offices|days?|hours?|minutes?|weeks?|months?|years?|times|km|miles|mitarbeiter|tage?|stunden)\b)`;
/** 65.000, 90,000 and 2600000, but no year and no date. */
const THOUSANDS = new RegExp(String.raw`(?<![\p{L}\d.,/-])(?!(?:19|20)\d\d(?![\d.,'’\u00a0]*\d))(?:\d{1,3}(?:[.,'’\u00a0 ]\d{2,3})*[.,'’\u00a0 ]\d{3}|\d{4,})(?![.,/-]?\d)${COUNTED}`, "iu");
const A_TIME = /\d\s*(?:k\s*)?(?:\/|\b(?:an?|per|each|every|im|pro|par|al|por)\b)\s*(?:years?|annum|months?|jahr|monat|an|mois|año|mes|hour|day|stunde|tag)\b|\d\s*k?\s+(?:yearly|monthly|annually|jährlich|monatlich)\b/iu;
/** With one of these, any number can be what they earn or would take. */
const EARNS = /\b(?:earn(?:s|ed|ing)?|go(?:ing)? (?:down|as low)|down to|even (?:for|at)|settle (?:for|at)|as (?:low|little) as|verdien\w*|gagn\w*)\b/iu;
const LEAST = /\b(?:at least|minimum|no less than|(?:not|never|nothing) (?:go )?(?:below|under|less)|lowest|my (?:ctc|pay|salary|package)|(?:go|come|work|join|move|do it|take it)\b.{0,30}\bfor|(?:am|was|get|getting) paid|i(?: am|['’]m)? (?:now |currently )?(?:on|make|making|get|getting))\b/iu;
/** Beside one of these a number that counts nothing is pay too: "They pay me 24", "underpaid at 24", "22 is enough for me". */
const ABOUT_PAY = /\b(?:ctc|salary|package|pays?|paying|(?:under)?paid|hike|in[- ]?hand|take[- ]?home|min|mindestens|gehalt|brutto|netto|aktuell|currently|stuck (?:at|on)|live with|fine with|enough for me|would (?:do|take)|what i (?:have|get|make|draw)|(?:get|got|getting|gives?|gave) (?:me )?(?:only|just|barely)|(?:took|taken?|taking|accept\w*) (?:a |the )?(?:\w+ )?cut to|(?:double|twice|above|more than) my|now\b.*\d.*\bwant \d+)\b/iu;
const BARE = /(?<![\p{L}\d.,/-]|\b(?:of|top|level|version|grade)\s)(?:\d{2,3}|\d[.,]\d{1,2})(?=\s*(?:$|[.,;:!?)]|(?:ctc|fixed|gross|net|brutto|netto|base|now|today|already|after|since|for|and|but|is|would|figures)\b))/iu;
/** "140 base", "CTC-24" and "I need 22 to live" are pay whatever stands around them. */
const PAY_ITSELF = /\bctc\W{0,3}\d|\bneed \d+ to (?:pay|live)\b|\b\d{2,3}k? base(?=\s*(?:$|[.,;:!?)+]|(?:salary|pay|plus|and|now|today)\b))/iu;
/** As figures, with "one forty" as the 140 thousand it is where it is no time of the day, "140ish" as 140, and "six figures" as a number of its own. @param {string} sentence */
const asSpoken = (sentence) => inDigits(sentence).replace(/(\d)-?ish\b/gi, "$1").replace(/\b[5-7][- ]figures?\b/gi, "100 figures")
  .replace(new RegExp(String.raw`(?<!(?:[\d.:,]|\b(?:at|by|until|till?|from|before|after|around|the|that|this|only|no|any|each))\s?)\b1 ([1-9]0)\b(?!-|\s?[ap]\.?m\b)${COUNTED}`, "giu"), "1$1k");
/** Can this sentence give away what they earn or would take? One too many is better than one too few, because these notes are read by whoever writes for them. @param {string} sentence @param {string} country */
const namesTheirs = (sentence, country) => {
  const said = asSpoken(sentence);
  return moneyIn(said, homeCurrency(country)).some((one) => one.sign || one.unit) || THOUSANDS.test(said) || A_TIME.test(said) || (EARNS.test(said) && /\d/.test(said)) || (LEAST.test(said) && new RegExp(String.raw`\b\d{2,}\b${COUNTED}`, "iu").test(said)) || (ABOUT_PAY.test(said) && BARE.test(said)) || PAY_ITSELF.test(said);
};
/** What they said without the sentences that can name a pay, for notes that every reader sees. @param {string} words @param {string} country */
export const noPay = (words, country) => words.split(/(?<=[.!?])\s+|\n+/).filter((part) => !namesTheirs(part, country)).join(" ");
/** The pay in their answer, for a year. Null when there is none, or when I cannot tell what it comes to. @param {string | undefined | null} words @param {string} country */
export const payIn = (words, country) => { const pay = words ? readPay(words, { home: homeCurrency(country), own: true }) : null; return pay?.low ? pay : null; };
/** Is the first pay under the second one? @param {string | undefined} pay @param {string | undefined} other @param {string} country */
export const under = (pay, other, country) => { const [a, b] = [pay, other].map((words) => payIn(words, country)); return Boolean(a && b && a.currency === b.currency && a.low < b.low); };

/** A figure in the words I ask with. Without "fixed", an employer in India takes one for the whole package. @param {number} amount @param {string} currency @param {string | null | false} [covers] */
const figure = (amount, currency, covers) => `${sayMoney(amount, currency)}${covers === "fixed" ? " fixed" : ""}`;
/** They wrote something else where I need an amount, and it is no question to me either. @param {string} said */
export const noFigure = (said) => said.trim() !== "" && !/\d/.test(inDigits(said)) && !/[?\uff1f]|^\s*(?:what|how|which|is|are|do|does)\b/i.test(said);
/** "I do not know, whatever is normal" and "as per company norms" ask me what is usual, so they get a figure to tap and no error. @param {string} said */
export const leavesPayToMe = (said) => noFigure(said) && /\b(?:(?:do ?n['’]?t|do not|not|never) (?:really |exactly )?(?:know|sure)|(?:un|not) ?sure|no (?:idea|clue)|dunno|normal|usual|standards?|norms?|market|industry|average|whatever|negotiable|up to you|you (?:decide|choose|suggest|tell me|think)|weiß (?:ich )?nicht|keine ahnung|üblich\w*)/iu.test(said);
/** Is this a pay I can go by, tapped or typed? @param {string[]} picked @param {string} said */
export const namesPay = (picked, said) => picked.length > 0 || (said.trim() !== "" && !noFigure(said));
export const NO_FIGURE = "I need a figure here, such as 45 LPA or 95,000. Leave it empty if you do not know yet.";
/** Their pay as they gave it for the share of 1, and round figures for the others: never above it when they are to be less, and never under it when they are to be more. @param {{ low: number, currency: string, covers?: string | null }} pay @param {number[]} parts */
export const shares = ({ low: amount, currency, covers }, parts) => {
  const whole = currency === "INR" ? 1e5 : 1e3;
  const step = amount < 10 * whole ? whole / 10 : whole;
  return [...new Set(parts.map((share) => figure(share === 1 ? amount : (share < 1 ? Math.floor : Math.ceil)(Number(((amount * share) / step).toFixed(6))) * step, currency, covers)))];
};
/** One of my guesses, in the words I offer it with. @param {number} amount @param {string} country */
export const payGuess = (amount, country) => { const currency = homeCurrency(country); return figure(amount, currency, currency === "INR" && "fixed"); };

/** Three figures at and under the pay they asked for. `had`: the lowest they gave before, which stays one of them until it is above that pay. @param {ReturnType<typeof payIn>} goal @param {string} [had] */
export const lowestPicks = (goal, had = "") => {
  const own = goal ? shares(/** @type {any} */ (goal), [1, 0.9, 0.8]) : [];
  const before = goal && readPay(had, { home: goal.currency, own: true });
  const stays = had && !own.includes(had) && !(before?.low && before.currency === goal?.currency && before.low > /** @type {any} */ (goal).low);
  return [...own, ...(stays ? [had] : [])].map((words) => ({ value: words, name: words === own[0] ? `${words}, no less` : words, about: "" }));
};

/** Above my highest guess by more than this, the pay they ask for is one that few jobs reach. */
const FAR_ABOVE = 1.25;
/** Someone paid too little asks for too little, and someone new can ask for more than anyone pays. They hear it once, beside the figure, and the choice stays theirs. @param {string} goal @param {number[]} guesses mine for their work and years there @param {string} country */
export function aboutGoal(goal, guesses, country) {
  const pay = payIn(goal, country);
  if (!pay || !guesses.length || pay.currency !== moneyOf(country)) return "";
  const [least, most] = [Math.min(...guesses), Math.max(...guesses)];
  const said = pay.low < least ? `I guessed ${payGuess(least, country)} or more, so you may be asking for too little.`
    : pay.low > most * FAR_ABOVE ? `I guessed ${payGuess(least, country)} to ${payGuess(most, country)}, so many jobs may pay less than you ask for.` : "";
  return said && `For your years and place ${said} Your number stays.`;
}

export const LOWEST_WHY = "I skip jobs that pay less. I never tell an employer.";
export const CROSSED = "The lowest you would take is more than the pay I ask for. Change one of the two.";
