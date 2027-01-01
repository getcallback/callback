/** The letter as a one-page PDF in the CV's own type, for forms that want a file. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kebab } from '../engine/lib/output-names.mjs';
import { PAGE_WIDTHS } from '../engine/lib/page-format.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { byDates, noSuchDegree, saysOfWork, toSettle } from './claims.mjs';
import { factProblems, theirFiles } from './cv.mjs';
import { changeCheck, stillInvented, wrongFigures } from './figures.mjs';
import { flat, historyLines, inventedPay, isTheirTool, leakedPay, numbers, sameCount, saysMore, sentences, sharedWords, thingsIn, yearsGiven, yearsIn } from './grounding.mjs';
import { loadKit } from './kits.mjs';
import { approvedCv, paperFor, privatePay, readProfile } from './person.mjs';
import { printPdf } from './printer.mjs';
import { permitWords } from './sponsor.mjs';
import { aboutThem, didThere, theirWords } from './told.mjs';
import { tellable } from './research.mjs';
import { classifyApplyQuestion, holdsYears } from '../web/src/lib/apply/blank-unknown.mjs';
import { aroundLetter } from '../web/src/lib/apply/around-letter.mjs';
import { aboutPay, asksPresentPay, isSensitiveQuestion } from '../web/src/lib/apply/sensitive-questions.mjs';
import { shownUrl } from '../web/src/lib/cv-page/one-row.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { spacedPhone } from '../web/src/lib/you/start.mjs';

const CODE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = path.join(CODE_ROOT, 'templates', 'one-page', 'cv-template.one-page.html');
const LETTER_STYLE = 'body{line-height:1.5}.page{padding:.5in .55in}.contact{margin:.08in 0 .5in;font-size:9pt}.contact a{border:0}p{margin-bottom:.16in}.page h1{font-size:20pt;font-weight:800;line-height:1}';

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function letterHtml({ company, title, letter, letter_to: to }, { full_name: name, email, phone, linkedin, country } = {}, paper = 'a4', size = 11) {
  const style = readFileSync(TEMPLATE, 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1].replace('{{PAGE_WIDTH}}', PAGE_WIDTHS[paper]);
  // "linkedin/ada" is no address, so the whole one is behind it, as on the CV.
  const site = linkedin && `<a href="https://${escape(linkedin.replace(/^https?:\/\//i, '')).replace(/"/g, '&quot;')}">${escape(shownUrl(linkedin))}</a>`;
  const [bar, reach] = [' &nbsp;|&nbsp; ', [email && escape(email), phone && escape(spacedPhone(String(phone), country))].filter(Boolean)];
  const contact = reach.join(bar) + (site ? `<span class="last">${reach.length ? bar : ''}${site}</span>` : '');
  const { lang, subject, greeting, close } = aroundLetter({ letter, letter_to: to, company });
  const body = [title && `${subject} ${title}`, greeting, ...letter.trim().split(/\n{2,}/), `${close}\n${name ?? ''}`].filter(Boolean).map((part) => `<p>${escape(part).replace(/\n/g, '<br>')}</p>`).join('\n');
  return `<!DOCTYPE html>\n<html lang="${lang}"><head><meta charset="UTF-8"><title>${escape(name)}, letter to ${escape(company)}</title><style>${style}${LETTER_STYLE}body{font-size:${size}pt}</style></head>\n<body><div class="page"><h1>${escape(name)}</h1><div class="contact">${contact}</div>\n${body}\n</div></body></html>\n`;
}

/** Whether a question asks for their own terms. What they type there is the answer itself, and their history cannot confirm it. */
export const asksTerms = (question) => asksPresentPay(question) || /\b(?:pay|salary|ctc|compensation|remuneration|package|rate|notice|start|join|joining|availab\w*|when|hours?|time|time ?zone|how soon|timelines?|deadlines?)\b/i.test(question);

/** What to say beside an answer they typed that gives away pay they keep to themselves. They may mean to, so it only tells them. */
export function givesAway(question, answer, root = getCallbackRoot()) {
  if (asksPresentPay(question)) return null; // asked for what they earn, they say what they earn
  const [secret, least] = [privatePay(root), moneyIn(readProfile(root).compensation?.minimum ?? '').flatMap(({ could }) => could)];
  const tells = (amounts) => leakedPay(answer, amounts, aboutPay(question) ? 0 : undefined);
  return !tells(secret) ? null : tells(secret.filter((n) => least.includes(n))) ? 'This is the least you would take. They will read it.' : 'This is pay you keep to yourself, such as what you earn now. They will read it.';
}

/** Claims about themselves that their history does not hold, for them to check: what `toSettle` finds, and for numbers the CV's own fact check, which here may also lean on the post, the research and what else they told me for this one (`said`). */
export async function claimsWithoutProof(text, { kit, post = '', said = '' }, root = getCallbackRoot()) {
  const own = [theirWords(aboutThem(root)), theirWords(didThere(kit, root)), said, ...(kit.answers ?? []).filter((a) => a.from_you).map((a) => a.answer)].join('\n');
  const { compensation, location } = readProfile(root);
  const wanted = compensation?.target_range ?? '';
  const given = [kit.company, kit.title, kit.place, post, permitWords(kit.evaluation?.where, location).line, ...Object.values(kit.research ?? {}).flatMap((facts) => (Array.isArray(facts) ? facts.filter(tellable).map(({ fact }) => fact) : [])), ...(kit.answers ?? []).map((a) => a.question)].join('\n');
  // "₹62L" is the "62 LPA" they told me. The fact check compares the letters of it, so pay is compared here.
  const isTheirs = (claim) => {
    // It says "90000 a year" for "C$90,000 a year", so there I go by the sum in their own words.
    const said = /^[\d.,]+ (?:a )?years?$/.test(claim) ? moneyIn(text).find(({ low, high, bare }) => !bare && low === high && low === Number.parseFloat(claim))?.said ?? claim : claim;
    return moneyIn(said).some((one) => !one.bare) && !inventedPay({ said }, `${own}\n${given}\n${wanted}`);
  };
  // "The work I want to do at Snowflake" names the company. "I built it in Snowflake" names the tool.
  const theCompany = (claim) => flat(kit.company ?? '').split(' ').includes(flat(claim)) && flat(text).split(flat(claim)).slice(0, -1).every((before) => /\b(?:at|join|joining|for)\s$/.test(before));
  const found = toSettle(text, { own, given, company: kit.company, to: `${kit.title} ${kit.place}`, root }).filter((claim) => typeof claim !== 'string' || ((saysOfWork(claim) || !isTheirs(claim)) && !theCompany(claim)));
  if (!/\d/.test(inDigits(text))) return found;
  const folder = mkdtempSync(path.join(tmpdir(), 'callback-words-'));
  try {
    const [page, all] = [path.join(folder, 'words.html'), path.join(folder, 'given.md')];
    writeFileSync(page, `<html><body>${text.split(/\n{2,}/).map((part) => `<p>${escape(part)}</p>`).join('')}</body></html>`);
    writeFileSync(all, `${own}\n${given}`);
    const { invented, unsupportedFacts } = await factProblems(page, [...theirFiles(root), all]);
    // "A team of six. People" is two sentences, so only the number in it is a claim.
    const claims = invented.flatMap((claim) => { const [, n] = claim.match(/^(\d[\d,]*)\. /) ?? []; return !n ? [claim] : new RegExp(`(?<![\\d.,])${n}(?![\\d.,]*\\d)`).test(inDigits(own)) ? [] : [n]; });
    const [lines, history] = [sentences(text), historyLines(own)];
    const { unsure } = wrongFigures(lines, own, history);
    // "My two projects" counts what stands on their CV.
    const myProjects = (claim) => /^\d+ projects?$/.test(claim) && Number.parseInt(claim, 10) <= (approvedCv(root)?.projects ?? []).length;
    // "In two other places" counts what this text itself goes on to name.
    const countsHere = (claim) => /^[1-3] others?(?: (?:places?|ways?|things?|projects?))?$/i.test(claim);
    const proven = (claim) => myProjects(claim) || !stillInvented([claim], lines, history).length && !unsure.some((line) => numbers(inDigits(line)).includes(numbers(claim)[0]));
    // "I can join in 2 months", from somebody with 60 days of notice.
    const isNotice = (claim) => /^\d+ months?$/.test(claim) && new RegExp(`\\b${Number.parseInt(claim, 10) * 30} days\\b`).test(own) && lines.some((line) => /\b(?:notice|start|join|leave|available)\b/i.test(line) && inDigits(line).includes(claim));
    const counted = claims.filter((claim) => !isTheirs(claim) && !isNotice(claim) && !proven(claim) && !sameCount(claim, inDigits(text), inDigits(own)) && !byDates(claim, text, root));
    // The fact check says "₹90l" for "₹90 lakh". They see their own words.
    const asWritten = (claim) => { const [sum] = moneyIn(claim); return (sum && !sum.bare && moneyIn(text).find(({ low, high }) => low === sum.low && high === sum.high)?.said) || claim; };
    // One doubt for one figure, also when its whole sentence is in doubt for it.
    const once = changeCheck(history);
    const twice = (claim) => counted.some((said) => Number.parseFloat(said) === Number.parseFloat(claim) || (typeof claim === 'string' && inDigits(claim).includes(said) && (once(claim) || /\bnotice\b/i.test(claim))));
    return [...new Set([...counted.map(asWritten), ...unsupportedFacts.filter((fact) => !isTheirTool(fact, own)).map((fact) => fact.value), ...found.filter((claim) => !twice(claim))])].filter((claim) => !countsHere(claim));
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const ASKS_WORK = /\bexperience\b|\bhave you\b|\b(?:proficien|familiar|skill|expert|hands-on|certif|licen[cs]e|(?:speak|fluen)(?!.*\benglish\b))|\b(?:german|french|spanish|italian|dutch|portuguese|polish|swedish|danish|norwegian|finnish|japanese|chinese|mandarin|arabic|hindi)\b/i; // whoever has an English CV is not asked about English
const PAPER = /\b(?:certif|licen[cs]e)/i;
/** What a question can share with any line. */
const ANY_LINE = ['work worked working before currently ever your experience experienced relevant similar role'];
/** A number, or the level of a language. */
const FIGURE = /\b[ABC][12]\b|\d+(?:\.\d+)?/g;
/** What they would do is theirs to wish. */
const ASKS_WISH = /\b(?:would you(?! rate| describe)|interested|willing|want|open to|happy to|like to)\b/i;
/** Words of a question that claim nothing. */
const FILLS = /\b(?:at least|minimum|total|overall|professional(?:ly)?|speak|languages?|levels?|or (?:better|above|higher|more)|(?:any|one|some|which) of the following)\b/gi;
/** What the question gives as examples. The tools in them are looked for by name. What comes after them is asked for: "such as designers, for more than three years". */
const EXAMPLES = /[\s,(]+(?:such as|for example|e\.g\.)\s[^?.;)]*?(?=,\s+(?:(?:for|with|in|at)\b|and \p{L}+ing\b)|[?.;)]|$)/giu;
/** "Large Language Models (LLMs)" is one thing, said twice. */
const saidOnce = (text) => text.replace(/((?:\p{L}+[ -]){2,6})\((\p{Lu}{2,6})s?\)/gu, (all, long, short) => {
  const parts = long.trim().split(/[ -]/);
  return parts.slice(-short.length).map(([first]) => first.toUpperCase()).join('') === short ? `${parts.slice(0, -short.length).join(' ')} ${short}` : all;
});
/** What is left of a question to look for in their history. */
const claimOf = (question) => saidOnce(question).replace(EXAMPLES, ' ').replace(FILLS, ' ');
/** A choice from a list, a "Yes" or a number says something about them only beside its question. The two together, when no line of theirs backs that, for them to check. @param {string} own what we know of them */
export function choiceWithoutProof({ question, options = [] }, answer, own) {
  if (isSensitiveQuestion(question) || ASKS_WISH.test(question) || /^\W*(?:no|none|n\/?a|not|never|0)\b/i.test(answer)) return [];
  const said = `${question.replace(/[\s*:]+$/, '')} ${answer}`;
  const kind = classifyApplyQuestion({ label: question, options });
  if (noSuchDegree(said, own)) return [said];
  const [things, lines, number] = [thingsIn(question), historyLines(own).flatMap(sentences), inDigits(answer).match(FIGURE) ?? []];
  const backs = (line) => !saysMore(`${claimOf(question)} ${answer}`, line) && (!PAPER.test(question) || (PAPER.test(line) && things.every((thing) => thingsIn(line).includes(thing))));
  let shown;
  if (kind === 'years-specific') {
    // After "Yes" the years are those of the question: "5+ years of experience with Kafka?"
    const least = Number(inDigits(question).match(/\d+(?:\.\d+)?/)?.[0] ?? 0);
    const fits = (years) => (number.length ? holdsYears(inDigits(answer), years) : years >= least);
    shown = things.length ? yearsGiven(things, own, fits) : lines.some((line) => yearsIn(line).some(fits) && backs(line));
  } else {
    const known = thingsIn(own);
    // In "Yes, I ran it for five years" only the question says what "it" is.
    if (kind !== 'years' && !options.length && answer.split(/\s+/).length > 4) return /^\W*(?:yes|ja|oui)\b/i.test(answer) ? things.filter((thing) => !known.includes(thing)) : [];
    if (kind === 'years' || !(things.length || ASKS_WORK.test(question))) return [];
    if (!things.length && !sharedWords(claimOf(question), question, ANY_LINE)) return []; // "Do you have relevant work experience?"
    shown = things.every((thing) => known.includes(thing)) && lines.some((line) => backs(line) && (things.length || sharedWords(`${claimOf(question)} ${answer}`, line, ANY_LINE)) && number.every((n) => (inDigits(line).match(FIGURE) ?? []).includes(n)));
  }
  return shown ? [] : [said];
}

const words = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)?.filter((word) => word.length > 4 || /\d/.test(word)).map((word) => word.replace(/s$/, '')));

/** What the research found about the company itself. What others earn there or were asked is in no letter. */
const ABOUT_THEM = ['what_they_do', 'stage', 'new_there', 'india', 'ai_work', 'good_signs'];
/**
 * What the letter says about the company, with the page it came from. An interviewer may ask about any of it.
 * shortcut: three shared words in one sentence about them make a match, ask the writer to name its sources if this shows the wrong page.
 */
export function leansOn({ letter, company, research }) {
  if (!letter || !research) return [];
  const names = words(company);
  // "Your post asks for" comes from the post, and what they did themselves is no fact about the company.
  const said = sentences(letter).filter((one) => /\b(?:you|your)\b/i.test(one) || one.includes(company)).filter((one) => !/\byour? (?:job )?post\b|\b(?:the|this) (?:post|role|job)\b/i.test(one)).map((one) => [...words(one)].filter((word) => !names.has(word)));
  const found = ABOUT_THEM.flatMap((part) => (Array.isArray(research[part]) ? research[part] : [])).filter(({ source }) => URL.canParse(source))
    .map((fact) => { const theirs = words(fact.fact); return { ...fact, shared: Math.max(0, ...said.map((one) => one.filter((word) => theirs.has(word)).length)) }; }).filter(({ shared }) => shared >= 3).sort((a, b) => b.shared - a.shared);
  return found.filter((fact, i) => found.findIndex(({ source }) => source === fact.source) === i).slice(0, 3).map(({ fact, source }) => ({ fact, source }));
}

/** Make the PDF from the letter as it stands now, on one page. A long one gets the type of a CV before it is refused. @returns {Promise<string | null>} its path, or null without a letter */
export async function letterPdf(n, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  if (!kit?.letter) return null;
  const base = path.join(root, 'output', `${n}-${kebab(kit.company)}-letter`);
  mkdirSync(path.dirname(base), { recursive: true });
  const [profile, paper] = [readProfile(), paperFor(kit.evaluation?.where)];
  for (const size of [11, 10, 9.2]) {
    writeFileSync(`${base}.html`, letterHtml(kit, { ...profile.candidate, country: profile.location?.country }, paper, size));
    try {
      await printPdf(`${base}.html`, `${base}.pdf`, `--format=${paper}`, '--kind=cover', `--report=${n}`, '--max-pages=1', '--strict-pages', '--skip-fact-check');
      return `${base}.pdf`;
    } catch (err) {
      const [, letters] = err.stderr?.match(/No font on this computer has these letters: (.+)/) ?? [];
      if (letters) throw Object.assign(new Error(`This computer has no font for these letters in your letter: ${letters.slice(0, 60)}. They would print as empty boxes. Write those words in Latin letters, then open it again.`), { tooLong: true });
      if (!/pages; the allowed maximum/.test(err.stderr)) throw err;
    }
  }
  throw Object.assign(new Error('This letter is too long for one page. Take a part out, then open it again.'), { tooLong: true });
}
