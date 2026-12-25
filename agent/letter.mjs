/** The letter as a one-page PDF in the CV's own type, for forms that want a file. */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { kebab } from '../engine/lib/output-names.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { factProblems } from './cv.mjs';
import { inventedPay, toCheck } from './grounding.mjs';
import { loadKit } from './kits.mjs';
import { aboutThem, readProfile } from './person.mjs';
import { tellable } from './research.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';

const CODE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = path.join(CODE_ROOT, 'templates', 'one-page', 'cv-template.one-page.html');
const LETTER_STYLE = 'body{font-size:11pt;line-height:1.5}.page{padding:.5in .55in}.contact{margin:.08in 0 .5in;font-size:9pt}p{margin-bottom:.16in}.page h1{font-size:20pt;font-weight:800;line-height:1}';

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const bare = (link) => String(link).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** The name people use: "Acme Labs Private Limited" is Acme Labs. */
export const shortCompany = (name) => String(name).replace(/(?:[,\s]+(?:private|pvt|pte|pty|limited|ltd|inc|incorporated|llc|llp|plc|gmbh|corp|corporation)\b\.?)+$/i, '');

export function letterHtml({ company, title, letter }, { full_name: name, email, phone, linkedin } = {}, template = readFileSync(TEMPLATE, 'utf8')) {
  const style = template.match(/<style>([\s\S]*?)<\/style>/)[1].replace('{{PAGE_WIDTH}}', '8.27in');
  const contact = [phone, email, linkedin && bare(linkedin)].filter(Boolean).map(escape).join(' &nbsp;|&nbsp; ');
  const body = [title && `Application for ${title}`, `Hi ${shortCompany(company)} team,`, ...letter.trim().split(/\n{2,}/), name].filter(Boolean).map((part) => `<p>${escape(part).replace(/\n/g, '<br>')}</p>`).join('\n');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8"><title>${escape(name)}, letter to ${escape(company)}</title><style>${style}${LETTER_STYLE}</style></head>\n<body><div class="page"><h1>${escape(name)}</h1><div class="contact">${contact}</div>\n${body}\n</div></body></html>\n`;
}

/** Whether a question asks for their own terms. What they type there is the answer itself, and their history cannot confirm it. */
export const asksTerms = (question) => /\b(?:pay|salary|ctc|compensation|remuneration|package|rate|notice|start|join|joining|availab\w*|when|hours?|time|time ?zone|how soon|timelines?|deadlines?)\b/i.test(question);

const PERSON = '(?:person|people|employees|engineers|developers|designers|reviewers|analysts|scientists|colleagues|staff)';
const EACH = '(?:a|per|each|every)';
/**
 * The fact check compares the words around a number. So it doubts "20 people" where their history says "20-person
 * team", "14 a month" where it says "from 14 to 3 a month", "95 minutes" where it says "5 minutes against 95", and
 * "12 people" in "12 languages that help people".
 */
function sameCount(claim, text, own) {
  const [, n, unit, period] = claim.match(/^(\d(?:[\d,.]*\d)?)(?: (people|seconds|minutes|hours|days|weeks|months)| (?:a|per|each|every) (day|week|month|year))$/) ?? [];
  if (!n) return false;
  const number = `(?<![\\d.,])${n.replaceAll('.', '\\.')}\\+?`;
  const next = unit && text.match(new RegExp(`${number} (\\p{L}+)`, 'iu'))?.[1];
  const said = [
    period && `${number} (?:[\\w-]+ )?(?:to [\\d.,]+ (?:[\\w-]+ )?)?${EACH} ${period}\\b`,
    next && next.toLowerCase() !== unit && `${number}[ -]${next}\\b`,
    unit === 'people' && `${number}[ -](?:[\\w-]+ )?${PERSON}\\b|\\b(?:team|group) of ${number}(?![\\d.,]*\\d)`,
    unit && unit !== 'people' && `\\b${unit} (?:against|versus|vs\\.?|instead of|down from) ${number}(?![\\d.,%]*\\d)|\\bfrom ${number} to [\\d.,]+ ${unit}\\b`,
  ];
  return said.some((way) => way && new RegExp(way, 'i').test(own));
}

/**
 * Claims about themselves that their history does not hold, in words they or I wrote, for them to check: what
 * `toCheck` finds, and for numbers the CV's own fact check, which here may also lean on the post, the research and
 * what they told this form. `said`: what else they told me for this one.
 */
export async function claimsWithoutProof(text, { kit, post = '', said = '' }, root = getCallbackRoot()) {
  const own = [aboutThem(root), said, ...(kit.answers ?? []).filter((a) => a.from_you).map((a) => a.answer)].join('\n');
  const wanted = readProfile(root).compensation?.target_range ?? '';
  const given = [kit.company, kit.title, kit.place, post, ...Object.values(kit.research ?? {}).flatMap((facts) => (Array.isArray(facts) ? facts.filter(tellable).map(({ fact }) => fact) : [])), ...(kit.answers ?? []).map((a) => a.question)].join('\n');
  // "₹62L" is the "62 LPA" they told me. The fact check compares the letters of it, so pay is compared here.
  const isTheirs = (claim) => moneyIn(claim).some((one) => !one.bare) && !inventedPay({ claim }, `${own}\n${given}\n${wanted}`);
  const found = toCheck(text, own, given).filter((claim) => !isTheirs(claim));
  if (!/\d/.test(inDigits(text))) return found;
  const folder = mkdtempSync(path.join(tmpdir(), 'callback-words-'));
  try {
    const [page, all] = [path.join(folder, 'words.html'), path.join(folder, 'given.md')];
    writeFileSync(page, `<html><body>${text.split(/\n{2,}/).map((part) => `<p>${escape(part)}</p>`).join('')}</body></html>`);
    writeFileSync(all, `${own}\n${given}`);
    const { invented, unsupportedFacts } = await factProblems(page, [...['cv.md', 'article-digest.md'].map((file) => path.join(root, file)).filter(existsSync), all]);
    const years = Number(readProfile().candidate?.years_of_experience) || 0; // time in one job comes from its dates
    // "A team of six. People" is two sentences, so only the number in it is a claim.
    const claims = invented.flatMap((claim) => { const [, n] = claim.match(/^(\d[\d,]*)\. /) ?? []; return !n ? [claim] : new RegExp(`(?<![\\d.,])${n}(?![\\d.,]*\\d)`).test(inDigits(own)) ? [] : [n]; });
    const counted = claims.filter((claim) => !isTheirs(claim) && !sameCount(claim, inDigits(text), inDigits(own)) && !(Number.parseInt(claim, 10) <= years && /^\d+ years?$/.test(claim)));
    // The fact check says "₹90l" for "₹90 lakh". They see their own words.
    const asWritten = (claim) => { const [sum] = moneyIn(claim); return (sum && !sum.bare && moneyIn(text).find(({ low, high }) => low === sum.low && high === sum.high)?.said) || claim; };
    return [...new Set([...counted.map(asWritten), ...unsupportedFacts.map((fact) => fact.value), ...found.filter((claim) => !counted.some((said) => Number.parseFloat(said) === Number.parseFloat(claim)))])];
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const words = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)?.filter((word) => word.length > 4 || /\d/.test(word)).map((word) => word.replace(/s$/, '')));

/**
 * What the letter says about the company, with the page it came from. An interviewer may ask about any of it.
 * shortcut: three shared words make a match, ask the writer to name its sources if this shows the wrong page.
 */
export function leansOn({ letter, company, research }) {
  if (!letter || !research) return [];
  const said = words(letter);
  for (const word of words(company)) said.delete(word);
  const found = Object.values(research).flatMap((facts) => (Array.isArray(facts) ? facts : [])).filter(({ source }) => URL.canParse(source))
    .map((fact) => ({ ...fact, shared: [...words(fact.fact)].filter((word) => said.has(word)).length })).filter(({ shared }) => shared >= 3).sort((a, b) => b.shared - a.shared);
  return found.filter((fact, i) => found.findIndex(({ source }) => source === fact.source) === i).slice(0, 3).map(({ fact, source }) => ({ fact, source }));
}

/** Make the PDF from the letter as it stands now. @returns {Promise<string | null>} its path, or null without a letter */
export async function letterPdf(n, root = getCallbackRoot()) {
  const kit = loadKit(n, root);
  if (!kit?.letter) return null;
  const base = path.join(root, 'output', `${n}-${kebab(kit.company)}-letter`);
  mkdirSync(path.dirname(base), { recursive: true });
  writeFileSync(`${base}.html`, letterHtml(kit, readProfile().candidate));
  await promisify(execFile)(process.execPath, [path.join(CODE_ROOT, 'engine/generate-pdf.mjs'), `${base}.html`, `${base}.pdf`, '--format=a4', '--kind=cover', `--report=${n}`, '--max-pages=1', '--strict-pages', '--skip-fact-check'], { cwd: root, maxBuffer: 8e6 });
  return `${base}.pdf`;
}
