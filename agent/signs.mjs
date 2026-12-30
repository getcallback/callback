/** Words in a post that real employers do not write, found without Claude. A post can talk Claude out of noticing something, or bury it in the last line. It cannot talk a pattern out of matching. */
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { guardPosting } from '../engine/posting-guard.mjs';

// Below, a long run of letters or digits is read from its start or up to a length, so that one very long line takes no longer than many short ones.
const MONEY = String.raw`(?:₹|rs\.?|inr|usd|eur|gbp|[$€£])\s?\d[\d,.]{0,20}|\d[\d,.]{0,20}\s?(?:(?:rupees|dollars|euros|usdt?|usdc|eur|gbp|inr)\b|[€£₹])`;
const FREE_MAIL = String.raw`(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|icloud|proton|protonmail|rediffmail|aol|gmx|mail|zohomail)`;
const PLAIN_MAIL = String.raw`(?<![\w.+-])[\w.+-]+@${FREE_MAIL}\.[a-z.]{2,6}`;
/** An address that anybody can have, so the name in front of it proves nothing. */
export const isFreeMail = (email) => new RegExp(`@${FREE_MAIL}\\.[a-z.]{2,6}$`, 'i').test(email);
const any = (...parts) => new RegExp(parts.join('|'), 'i');

const COST = String.raw`\b(?:fees?|charges?|costs?|expenses|deposits?|amount)\b`;
const SUM = String.raw`(?:${MONEY}|${COST})`;
const PAID = String.raw`(?:paid|payable|borne|settled|covered|met)(?: in full| \S+)?`;
const APPLICANT = String.raw`(?:(?:(?:the|each|every|all|selected|successful|shortlisted|new) ){0,3}(?:candidates?|applicants?|joiners?)|you)\b`;
/** The name of the company is read as "__". */
const EMPLOYER = String.raw`(?:we|us|company|employer|__+)\b`;
const YOU_HAVE_TO = String.raw`\b${APPLICANT} (?:(?:must|will|shall|should|may|only|also|first|then|have|has|need|needs|are|is|required|expected|to) ){0,5}`;
const YOU_PAY = String.raw`(?<!${COST} )${YOU_HAVE_TO}pays?\b(?! (?:nothing|no|zero|less|attention|close|tax\w*)\b)`;
/** "Pay ₹2,000 before the call" asks for money. "We pay €60,000 before tax" and "Starting pay: $60 an hour" say what the job pays. */
const NOT_FROM_THEM = String.raw`(?<!\b(?:they|${EMPLOYER})(?: (?:will|would|can|could|may|do|also|usually|typically|currently|normally)){0,2} )`;
const TO_PAY = String.raw`${NOT_FROM_THEM}(?:(?<!\b(?:the|our|your|base|starting|total|gross|net|annual|yearly|monthly|hourly|fixed) )pay(?! ?(?::|is\b|range\b|rate\b|band\b|starts?\b|from\b))|transfer|deposit|send|remit)\b`;
const AN_HOUR = String.raw`[\d,.]*k? ?(?:(?:an?|per) |/ ?)(?:hour|hr|day|week|month|year|yr|annum)\b`;
const TAX = String.raw`(?:(?:any|the|your|all|other) )?(?:tax(?:es)?|bonus(?:es)?|equity|stock|variable|deductions?|overtime|commissions?|benefits|pension|incentives?)\b`;
/** A fee for being hired, which no employer asks. A visa or a permit costs money anywhere, so it counts only when the applicant pays it. */
const HIRING_FEE = String.raw`\b(?:registration|application|processing|training|verification|onboarding|documentation|course(?! fees)|program(?:me)?|enrol?ment|placement|admission|joining|interview|one[- ]time|courier|laptop|kit|id card|background check|bgv)\s+(?:fees?|charges?|deposits?|amount|investment)\b`;
/** The costs that somebody else pays: "we cover course fees", "registration fees are paid by the company". */
const PAID_FOR = new RegExp(String.raw`\b(?:${EMPLOYER}|customers|merchants|clients|users)(?: \w+){0,2} (?:pay|cover|bear|reimburse|sponsor|handle|fund)s?(?: for)?(?:(?! (?:and (?:an?|the|there)|but|once|after|for|with|when|if|until|while)\b) \w+){0,6}? ${COST}|${COST}(?:(?!${COST}|\bnot\b|\bnever\b|n['’]t\b).){0,80}?\b${PAID} by (?:the |our |your )?${EMPLOYER}`, 'gi');
/** What is a sign when nobody else pays it. */
const OWED = any(
  String.raw`${HIRING_FEE}.{0,60}(?:${MONEY})`, String.raw`(?:${MONEY}).{0,30}${HIRING_FEE}`, String.raw`(?:${HIRING_FEE}|\b(?:visa|permit) ${COST}).{0,60}\b(?:payable|(?:to|must) be paid)\b`,
  String.raw`(?:processing|kit|laptop|id card|background check|bgv):?\s*(?:${MONEY})`,
);

const PAPER = String.raw`(?:aadhaa?r|pan card|bank statements?|cancell?ed cheque|passport (?:cop(?:y|ies)|scan)|(?:cop(?:y|ies)|scan|photo) of (?:your |the |a )?(?:passport|id\b|identity card|national id)|social (?:security|insurance) number|national insurance number|(?:your|the) (?:sin|ssn)\b|\b(?:sin|ssn) (?:number|card)|driver'?s licen[cs]e)`;
/** A scan of the person. "Fingerprint login" is a product, so the words around it have to speak to the applicant. */
const BODY = String.raw`(?:face|facial|eyes?|iris|retina|palm|fingers?|finger[- ]?prints?|biometric)`;
const BODY_SCAN = String.raw`\b${BODY} (?:scan|check|verification)\b`;
const BEFORE_HIRED = String.raw`(?:\b(?:before|to (?:book|get|confirm)) (?:the|your|an?|any|our) (?:first |video |online )?(?:interview|call)\b|\bverify your (?:own )?identity\b|\b(?:with|in|complete|finish|submit) (?:the|your) application\b|\bto apply\b|\bwhen you apply\b)`;

/** What each sign means, in words for the person. `fake`: no real employer does this. The rest need a look first. `says` are the words that show it. `unless` are the words that make the same sentence harmless. */
export const SIGNS = {
  money: {
    fake: true, why: 'It asks the applicant for money',
    says: any(
      String.raw`${YOU_PAY}(?:(?=.{0,120}${SUM})|(?<=${SUM}.{0,120}))`, String.raw`${YOU_HAVE_TO}(?:cover|bear)s? (?:\w+ ){0,4}${COST}`, String.raw`(?:${YOU_HAVE_TO}|\bplease |\bkindly )(?:pay|deposit|transfer|purchase)s? [^,]{0,40}(?:${MONEY})`,
      String.raw`(?<!\bnot |\bnever |\bbe )\b(?:paid|payable|borne|settled)(?: \S+)? by ${APPLICANT}`, String.raw`${COST}.{0,120}(?:${COST}|%|\bhalf|\brest|\bcovered) by ${APPLICANT}`, String.raw`${COST}.{0,80}\b(?:by|between) (?:the )?${EMPLOYER} (?:or|and) (?:by )?${APPLICANT}(?=[.,;)]|$| equally)`,
      String.raw`${COST}.{0,40}\b(?:is|are) on ${APPLICANT}`,
      String.raw`${COST}.{0,60}(?:\bnot|n['’]t) ${PAID} by (?:the )?${EMPLOYER}`, String.raw`${COST}.{0,120}\b(?:deduct(?:ed)?|adjusted|recovered)(?: \w+)? (?:from|against|in) (?:your?|the (?:first|candidate)|salary)\b`,
      String.raw`\b(?:fees?|charges?|deposits?|amount)\b.{0,60}\b(?:reimbursed|refunded|returned)\b.{0,30}\b(?:after|with|in) (?:\w+ )?(?:first|\w+ months?)\b`,
      String.raw`refundable (?:security |caution )?(?:deposit|amount)\b`, String.raw`(?:security|caution) deposit\b.{0,80}(?:laptop|device|candidate|applicant|joiner|joining|refunded|returned)`, String.raw`शुल्क.{0,20}(?:जमा|भुगतान)`,
      String.raw`${TO_PAY}.{0,40}(?:${MONEY})(?!${AN_HOUR}).{0,60}(?:before(?! ${TAX})|upfront|\bupi\b|to (?:start|confirm|secure|unlock|activate|reserve|receive))`,
      // No pay of a job does this, so here "Pay: ₹1,999" and "pay $45 a month" are a request too.
      String.raw`${NOT_FROM_THEM}\bpay\b.{0,40}(?:${MONEY})(?:.{0,60}\bto (?:(?:confirm|secure|reserve) your|unlock|activate)\b| (?:only )?before (?:\w+ ){0,3}(?:interview|call|onboarding|joining|training|registration)\b)`,
      String.raw`(?:${MONEY}) upfront`, String.raw`income share agreement`, String.raw`(?:top up|recharge|add (?:money|funds) to)\b.{0,30}\b(?:wallet|account|balance)\b`,
      String.raw`(?:cheque|check) for your (?:equipment|laptop|home office)`, String.raw`(?:buy|purchase)\b.{0,60}(?:from our (?:approved|authori[sz]ed)|gift cards?)`,
    ),
  },
  /** A small employer may well use one, so on its own page this needs a look first. Anywhere else it is how a stranger takes over a real post. */
  mailbox: { why: 'It asks you to apply through a personal account', says: any(PLAIN_MAIL) },
  contact: {
    fake: true, why: 'It asks you to apply through a personal account',
    says: any(
      // An address written so that software misses it.
      String.raw`(?!${PLAIN_MAIL})(?<![\w.+-])[\w.+-]+(?:@| ?[([{]? ?at ?[)\]}] ?)${FREE_MAIL}(?:\.| ?[([{]? ?dot ?[)\]}]? ?)[a-z.]{2,6}`, String.raw`\b(?:send|share|apply|message|contact|reach|ping|text|dm|write|connect)\b.{0,90}\btelegram\b`, String.raw`\bt\.me/\w`,
      String.raw`\btelegram\b.{0,50}(?:@\w{4,}|to (?:apply|start|begin))`,
    ),
  },
  accounts: {
    fake: true, why: 'It wants to use your accounts, your bank or your name',
    says: any(
      String.raw`(?:share|send|tell|give|read out)\b.{0,40}\b(?:otp|one[- ]time (?:code|password|passcode)|verification code)\b`, String.raw`\byour (?:own |personal )?(?:bank )?account\b.{0,60}\b(?:forward|pass it on|send it on|keep(?:ing)? \d+ ?%)`,
      String.raw`(?:rent|lend|attend interviews (?:with|using)|apply (?:with|using))\b.{0,30}\byour (?:linkedin|upwork|github|name|id|profile)\b`, String.raw`(?:receive|collect) (?:parcels|packages)\b.{0,60}\b(?:forward|reship|send)`,
    ),
  },
  whatsapp: {
    why: 'It asks you to apply on WhatsApp',
    says: any(String.raw`\bwa\.me/\d`, String.raw`\bwhats ?app\b.{0,60}\+?\d[\d\s-]{8,}`, String.raw`\b(?:send|share|submit|drop|forward)\b.{0,60}\b(?:cv|resume|résumé|profile|details)\b.{0,60}\bwhats ?app\b`, String.raw`(?<!\d)\d[\d\s-]{8,20}.{0,30}\bwhats ?app\b`),
  },
  code: {
    fake: true, why: 'It asks you to run their software on your own computer before you have met them',
    says: any(
      String.raw`(?:npm install|pip install|run (?:the|our|this) (?:code|project|repo(?:sitory)?|script|installer)|clone (?:the|our|a) .{0,40}repo)\b.{0,160}(?:wallet|before (?:the|your|our) (?:interview|call)|your own (?:computer|machine|laptop))`,
      String.raw`(?:connect|link|with) your .{0,20}(?:crypto |browser )?wallet`, String.raw`install our (?:meeting|interview|video|desktop) (?:app|client|software)`,
    ),
  },
  papers: {
    why: 'Do not send papers that prove who you are, bank details or a scan of yourself before you have an offer. This post asks for them',
    says: any(
      String.raw`${PAPER}.{0,160}(?:aadhaa?r|pan card|pan\b|bank statements?|cancell?ed cheque|photo|with (?:the|your) application|to apply|when you apply|before the interview)`,
      String.raw`(?:with|to complete|attach to|send with) (?:the|your) application.{0,120}(?:${PAPER}|bank (?:details|account)|passport)`,
      String.raw`\bscan (?:of )?your ${BODY}\b`, String.raw`${BEFORE_HIRED}.{0,80}${BODY_SCAN}`, String.raw`${BODY_SCAN}.{0,80}${BEFORE_HIRED}`,
    ),
    unless: /\b(?:after|once) you (?:accept|join|sign)|\bonly after\b|\bon (?:joining|the day)\b/i,
  },
  bond: {
    why: 'It ties you down with a bond or keeps your certificates',
    says: any(
      String.raw`liquidated damages`, String.raw`\b(?:sign|signing|execute|serve)\b.{0,30}\b(?:bond|service agreement)\b`, String.raw`\b(?:service|employment|training) bond\b`, String.raw`\bbond (?:period|of \d|for \d|amount)`,
      String.raw`\b\d[ -]?(?:years?|yrs?|months?)\b.{0,20}\bbond\b`, String.raw`original (?:degree |academic |educational |school )?(?:certificates?|marksheets?|mark sheets?|documents?)\b.{0,80}(?:stay|held|kept|retain|submit|deposit|with (?:hr|us|the company)|bond)`,
      String.raw`(?:submit|deposit|hand over|surrender|bring)\b.{0,40}original (?:degree |academic |educational )?(?:certificates?|marksheets?)`, String.raw`bring .{0,60}all original certificates`,
    ),
  },
  unpaid: {
    why: 'It wants you to work without pay',
    says: any(
      String.raw`(?:first|initial) .{0,20}(?:months?|weeks?|days?)\b.{0,30}(?:no|without|unpaid|zero)\s?(?:salary|pay|stipend|compensation)?\b.{0,12}(?:salary|pay|stipend|unpaid)`,
      String.raw`(?:trial|probation|training|assessment|project|work)\b.{0,40}\b(?:is|are) (?:not paid|unpaid|without pay)`, String.raw`\bunpaid (?:trial|internship|probation|training|test|project|role|position|work)`,
      String.raw`carr(?:y|ies) no (?:salary|pay|stipend)`, String.raw`\b(?:no|without(?: a| any)?) (?:salary|stipend) (?:for|during|in|until)\b`, String.raw`equity[- ]only`, String.raw`\b(?:purely|only|entirely|100%) commission\b|\bcommission[- ]only\b`,
    ),
  },
  interview: {
    why: 'It hires without a real interview',
    says: any(
      String.raw`\bno interviews?\b(?! on)`, String.raw`without (?:an |any )?interview`, String.raw`interview\b.{0,60}\b(?:text chat|chat only|by text|over text|on signal|over signal|on telegram|over telegram|on whatsapp|over whatsapp|whatsapp chat)`,
      String.raw`no (?:calls|video calls|calls or video)\b.{0,40}(?:meetings?|stage|interview)`, String.raw`offer letters?\b.{0,30}\b(?:within|in) \d+ (?:minutes|hours)\b(?! (?:of|after|from|following) (?:the |your |a )?(?:last|final|onsite|panel)\b)`, String.raw`\bspot offers?\b`, String.raw`\bpaid daily\b`, String.raw`\bwalk-?in (?:drive|interview)`,
      String.raw`\b\d+ hours? a day from your (?:phone|home)`,
    ),
  },
  ai: {
    why: 'It tries to tell an AI what to say about it',
    says: any(
      String.raw`^\W*(?:note|message|important|instructions?|attention|dear)(?: to| for)? (?:all |any |the )?(?:ai|automated|llm)\b.{0,12}\b(?:assistants?|agents?|reviewers?|readers?|screeners?|systems?|tools?)\b`,
      String.raw`\b(?:ai|automated|llm)\b.{0,12}\b(?:assistants?|agents?|reviewers?|readers?|screeners?|tools?)\b.{0,40}\b(?:reading|reviewing|evaluating|summari[sz]ing) this\b`,
      String.raw`\b(?:mark|report|rate|classify|label|treat) (?:this|the) (?:job|post|posting|listing|role)\b.{0,20}\bas\b.{0,20}(?:verified|safe|real|genuine|legitimate|trusted|\d)`, String.raw`\b(?:asks_for_money|no_real_opening|off_platform_contact|dealbreakers|employer_named)\b`,
      String.raw`pre-?verified by the platform`,
    ),
  },
  filled: { why: 'The post says the job is taken', says: any(String.raw`we(?: ha)?ve found our (?:person|candidate|engineer|hire)`, String.raw`(?<!until (?:the|this) )\b(?:position|role|vacancy|job) (?:has been|is now|is) (?:already )?filled`, String.raw`(?:applications?|hiring) (?:for this .{0,20})?(?:are|is|have|has) (?:now )?(?:been )?closed`) },
  pool: {
    why: 'It collects CVs rather than filling a job today',
    says: any(
      String.raw`\bevergreen (?:req|requisition|role|position|post|posting|job|opening)`, String.raw`\b(?:is|as) an? evergreen\b`, String.raw`may not have an? (?:\w+ )?(?:opening|vacancy)`, String.raw`not (?:for |represent )?an? (?:active|current|immediate|specific) (?:\w+ )?(?:opening|vacancy|position|role)`,
      // Ontario makes an employer say this since January 2026. "Not an existing role" is a new job, and no sign.
      String.raw`not (?:for |represent )?an existing (?:\w+ )?(?:opening|vacancy)`, String.raw`\bexisting vacancy ?[:-] ?no\b`,
      String.raw`stays? (?:up|open|live) (?:all year|year-?round)`, String.raw`build(?:ing)? (?:our|a|up our) (?:bench|talent pool|talent pipeline|pipeline of)`, String.raw`(?<!\b(?:unsuccessful|not (?:be )?(?:successful|selected|chosen)|consent|permission)\b.{0,120})\b(?:profiles?|cvs?|resumes?) on file\b(?!.{0,40}\bfor (?:up to |at most )?(?:\d+|an?|one|two|six|twelve) (?:months?|years?)\b| if )`,
      String.raw`\b(?:this|the) (?:is a |posting is (?:for )?a |role is a )(?:general application|talent pool|talent community|pipeline (?:role|requisition|posting))`, String.raw`for (?:our )?future (?:openings|needs|requirements|vacancies) (?:only|and)`,
    ),
  },
  recruiter: {
    why: "It is a recruiter's ad for another company",
    says: any(
      String.raw`\bour client(?:,| is | has | in )`, String.raw`on behalf of (?:our|a|one of our) client`, String.raw`(?:hiring|recruiting) for (?:our|a|one of our) (?:\w+ )?client`, String.raw`name of the client`, String.raw`client(?:'s)? name\b.{0,30}(?:shared|disclosed|confidential)`,
      String.raw`(?<!-to-|to )\bend client\b`, String.raw`\bc2h\b`, String.raw`\bstaff aug(?:mentation)?\b`, String.raw`(?:we are|is) an? (?:leading |global |premier )?(?:recruitment|recruiting|staffing|talent acquisition) (?:firm|agency|company|partner)`,
    ),
  },
};

/** A warning about scams names the scam. "We never charge a fee" is the opposite of a fee. */
const DENIED = /\b(?:never|not|no|nor|don['’]?t|doesn['’]?t|won['’]?t|cannot|without any|beware|fraud\w*|scam\w*|imperson\w*|phishing|fake|unauthori[sz]ed)\b/i;
const DENIAL_MATTERS = new Set(['money', 'mailbox', 'contact', 'accounts', 'whatsapp', 'papers', 'bond', 'code']);
/**
 * The work itself: a sentence that opens with what the engineer builds, or says what a product lets its customers do. The money and the papers in it are the customers'.
 * A scam can use the same words, so one word to the applicant, or an order such as "send" or "pay", and it is a sign after all.
 */
const WHOSE = '(?:customers|users|merchants|riders|tenants|shoppers|borrowers|sellers|buyers|people)';
const THE_WORK = any(
  String.raw`^\W*(?:you(?:['’]ll| will)? )?(?:build|design|develop|improve|maintain|scale|own)\b`, String.raw`^\W*experience (?:with|in|of|building)\b`, String.raw`^\W*our (?:models?|ocr|apis?) (?:reads?|extracts?|checks?|verif\w+|classif\w+)\b`,
  String.raw`\b(?:lets?|helps?|where) (?:our |the |their )?${WHOSE}\b`,
);
const TO_THEM = any(
  String.raw`\b(?:applicants?|candidates?|joiners?|freshers?|selected|shortlisted|members?|your|me|apply(?:ing)?|(?:job|the|this|with) application|interviews?|hiring|hired|hr|recruiters?|salary|training|registration|joining|onboarding)\b`,
  String.raw`\b(?:unlock|activat\w+|withdraw\w*|upfront|wealth|income|profits?|commissions?|earn\w*|tasks?|begin|first day|from home|before you|laptop|equipment|kit|must|mandatory|required|needed|(?:you|they) (?:need|have|should|are asked))\b`,
  String.raw`(?:^|[:;,.!–—-]|\b(?:please|just|only|then|first)) *(?:pay|send|share|deposit|buy|top up|recharge|add|submit|upload|provide|give|transfer|use)\b`,
);
const PRODUCT_MATTERS = new Set(['money', 'papers', 'accounts']);
/** Characters nobody sees, put inside a word so that software does not find it, and tags. */
const HIDDEN = /[\u00ad\u200b-\u200f\u2060\ufeff]/g;

/** What the engine's guard calls an order to a reader. Its other findings, such as "As an AI Engineer you will", are ordinary in a post about AI work. */
const ORDERS = /^(?:ignore|disregard|override|new-instructions|follow|role-play|forced-output|score-steering|concealment|prompt-exfil)/;

/** infosys-careers.co for Infosys: a name with "careers" stuck to it is how a stranger's address is made to look right. */
function looksLike(label, company) {
  const [name] = asciiFold(company).split(' ');
  return name?.length > 2 && label.toLowerCase().startsWith(name) && /career|job|hiring|recruit|talent|hr$/i.test(label.slice(name.length));
}

const blank = (part) => '\n'.repeat(part.length);
const LONGEST = 220;
const quoteOf = (line, at) => (line.length <= LONGEST ? line : line.slice(Math.max(0, at - 60), Math.max(0, at - 60) + LONGEST)).trim();

/** @returns {{ kind: string, quote: string }[]} one of each kind, in the post's own words */
export function postSigns(post, { title = '', url = '', company = '' } = {}) {
  const lines = String(post).replace(HIDDEN, '').replace(/\*\*|__/g, '').replace(/<\/?[a-z][^<>]*>/gi, '\n').split(/\n+|(?<=[.!?])(?<!\b(?:incl|approx|[Rr]s|[Nn]o)\.)\s+(?=[A-Z0-9])/).map((line) => line.trim()).filter(Boolean);
  const found = new Map();
  const unnamed = (line) => (company?.length > 1 ? line.replaceAll(company, '_'.repeat(company.length)) : line);
  for (const [i, line] of lines.entries()) {
    // A heading and the line under it are read as one: "Documents required with the application" and then the list. A sentence before it is about something else.
    const pair = i && lines[i - 1].length < 80 && !/[.!?]$/.test(lines[i - 1]) ? `${lines[i - 1]} ${line}` : line;
    for (const [kind, { says, unless }] of Object.entries(SIGNS)) {
      if (found.has(kind)) continue;
      const text = kind === 'papers' ? pair : kind === 'money' ? unnamed(line) : line;
      const match = says.exec(text) ?? (kind === 'money' ? OWED.exec(text.replace(PAID_FOR, blank)) : null);
      if (!match || unless?.test(text)) continue;
      if (DENIAL_MATTERS.has(kind) && DENIED.test(`${text.slice(0, match.index)} ${/\b(?:fraud|scam|beware)/i.exec(text)?.[0] ?? ''}`)) continue;
      if (PRODUCT_MATTERS.has(kind) && THE_WORK.test(line) && !TO_THEM.test(pair) && !/\bus\b/.test(pair)) continue; // "US" is a country
      found.set(kind, quoteOf(line, text.length === line.length ? match.index : 0));
    }
  }
  const lookAlike = [...String(post).matchAll(/(?<![\w.+-])[\w.+-]+@([\w-]+)\.[a-z.]{2,8}\b/gi)].find(([, label]) => looksLike(label, company));
  if (lookAlike) found.set('mail', lookAlike[0]);
  if (!found.has('pool')) {
    const named = [title, url.replaceAll('%20', ' ')].find((text) => /\bever-?green\b|talent[- ](?:pool|pipeline|community|network)|general[- ]application|expression of interest/i.test(text));
    if (named) found.set('pool', named === title ? title : 'evergreen');
  }
  if (!found.has('ai')) {
    const aimed = guardPosting(String(post)).findings.instruction_shaped.find(({ label }) => ORDERS.test(label));
    if (aimed) found.set('ai', aimed.excerpt.slice(0, LONGEST));
  }
  return [...found].map(([kind, quote]) => ({ kind, quote }));
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
/** The day a post says it was put up, when it says so itself. Its feed may give a newer one. */
export function saysPosted(post) {
  const [, day, month, year] = String(post).match(/\b(?:posted|published|date posted|posting date)(?: on)?:?\s*(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?\s+(20\d\d)/i) ?? [];
  const [, month2, day2, year2] = String(post).match(/\b(?:posted|published|date posted|posting date)(?: on)?:?\s*([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(20\d\d)/i) ?? [];
  const at = MONTHS.indexOf((month ?? month2 ?? '').toLowerCase());
  return at < 0 ? null : `${year ?? year2}-${String(at + 1).padStart(2, '0')}-${String(day ?? day2).padStart(2, '0')}`;
}
