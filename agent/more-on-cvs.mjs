/** CVs that are written and not sent yet, after a change to their history: the jobs that ask for what they have just added, and what a page still says the old way. One that was sent never changes. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { loadApplications } from './applications.mjs';
import { plain } from './cv-text.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { CARRIES, digitsOnly, droppedCredit, flat, inHistory, isForeign, ledNobody, MONTH, nameIn, newNames, newWording, NUMBER, PERSON, plainDigits, plainNumber, sentences, sharedWords, start } from './grounding.mjs';
import { figures, firstCv, jobPutRight, TOPICS } from './grow.mjs';
import { cvOf, loadKit, readJson, saveKit, writeWhole } from './kits.mjs';
import { readProfile } from './person.mjs';
import { bareForm, jobHead, markAgain, plainLines, sameButForm, untrueLines } from './untrue.mjs';
import { addWork, startWorker, WorkBusyError } from './work.mjs';

/** What each of these CVs could still say, by the number of its application. */
const FILE = (root) => path.join(root, 'data', 'more-on-cvs.json');
const NOT_SENT = /^(?:ready|looked)$/;
/** Under this much of a page in percent, everybody sees the white. */
export const HALF_EMPTY = 60;
const skillsIn = (words) => [...extractSkills(words), ...Object.entries(TOPICS).filter(([, re]) => re.test(words)).map(([name]) => name)];
/** What of the things a job asks for these words show. */
const shown = ({ skills, keywords }, words) => { const has = skillsIn(words); return [...skills.filter((skill) => has.includes(skill)), ...keywords.filter((word) => !skillsIn(word).length && inHistory(word.split(/\s+/), words))]; };
/** The applications that are written and not sent, each with its page. */
export const waiting = (root) => loadApplications(root).filter(({ stage, job_id: job }) => job && NOT_SENT.test(stage)).flatMap((one) => { const kit = loadKit(one.n, root); return kit?.cv?.json && kit.evaluation ? [{ ...one, kit }] : []; });

/** Remember which of them ask for these new lines of their history. */
export function noteAdded(lines, root = getCallbackRoot()) {
  const more = readJson(FILE(root)) ?? {};
  for (const { n, kit: { cv, evaluation } } of waiting(root)) {
    const asks = { skills: [...new Set(skillsIn([...evaluation.needs.map(({ need }) => need), ...evaluation.keywords].join('\n')))], keywords: evaluation.keywords };
    const page = JSON.stringify(readJson(path.join(root, cv.json)) ?? {});
    // One more line about Python is no reason to write a page again. Something the page does not show is, and so is a line about two things they ask for. On a page that is half white, all of it is.
    const helps = (line) => { if (cv.fill && cv.fill < HALF_EMPTY) return true; const hits = shown(asks, line); return hits.length > 1 || (hits.length === 1 && !shown(asks, page).includes(hits[0])); };
    const fits = lines.filter((line) => helps(line) && !flat(page).includes(flat(plain(line).replace(/^[-*]\s+/, ''))));
    if (fits.length) more[n] = [...new Set([...(more[n] ?? []), ...fits])];
  }
  writeWhole(FILE(root), JSON.stringify(more, null, 1));
}

export function cvsToUpdate(root = getCallbackRoot()) {
  const more = readJson(FILE(root)) ?? {};
  if (!Object.keys(more).length) return []; // most days, and then no list has to be read
  return waiting(root).filter(({ n }) => more[n]?.length).map(({ n, company, title }) => ({ n, company, title, lines: more[n].length }));
}

/** Write the ones again that say something of them that is not true. `only`: the numbers of these applications. */
export const writeMarked = (root = getCallbackRoot(), only = null) => { for (const { n, untrue, job_id: subject, company } of loadApplications(root)) if (untrue === 'stopped' && subject && (!only || only.includes(n))) addWork({ kind: 'cv', subject, label: `${company}: CV`, input: { untrue: true } }, root); };

/** Write these again with the new lines, from the page as it stands. With no numbers, leave all of them as they are. @returns the companies whose CV I am still on, which have to wait */
export function updateCvs(numbers, root = getCallbackRoot(), start = startWorker) {
  const more = readJson(FILE(root)) ?? {};
  const busy = [];
  for (const { n, company, job_id: subject } of waiting(root)) {
    if (!numbers.includes(n) || !more[n]) continue;
    const wish = `They have added this to their history since you wrote the page:\n${more[n].join('\n')}\nPut what makes the page stronger for this job where that work belongs. When a line there already tells of the same work, make the two one line. Only when none does, it takes the place of the weakest line there. Never say the same thing twice. Keep the other lines as they are, and leave out what does not help here. Only this addition was their wish, and to leave the other lines alone is mine, so \`left_out\` never says that they asked for that.`;
    try {
      addWork({ kind: 'cv', subject, label: `${company}: CV`, input: { wish } }, root);
      delete more[n];
    } catch (err) {
      if (!(err instanceof WorkBusyError)) throw err;
      busy.push(company);
    }
  }
  writeWhole(FILE(root), JSON.stringify(numbers.length ? more : {}, null, 1));
  if (numbers.length) start(root);
  return busy;
}

const bare = (line) => plain(line).replace(/^(?:[-*+•]|#{1,6})\s+/, '');
const linesOf = (cv) => cv.split('\n').map(bare).filter(Boolean);
const alike = (line, old) => sharedWords(line, old) >= Math.min(2, sharedWords(old, old));

const TIME = /^(?:sec(?:ond)?|min(?:ute)?|h(?:ou)?r|day|week|month|quarter|year)s?$/;
const PEOPLE = new RegExp(`^${PERSON}$`);
/** What a number counts, by the words after it. `kind` is null when they do not say. */
function counted(after) {
  if (/^\s?(?:%|per ?cent\b|prozent\b)/i.test(after)) return { kind: '%', words: [] };
  const all = after.toLowerCase().match(/^[\p{L}\p{M}\s'’-]*/u)[0].match(/[\p{L}\p{M}]+/gu) ?? [];
  const end = all.findIndex((word) => word.length < 3 || /^(?:the|and|for|per)$/.test(word) || CARRIES.has(word));
  const words = all.slice(0, end < 0 ? 3 : Math.min(end, 3)).map((word) => (PEOPLE.test(word) ? 'people' : start(word)));
  return { kind: !words.length ? null : TIME.test(all[0]) ? 'time' : 'count', words };
}
/** The figures of a line by what they are worth, however it writes them ("25k", "₹40 lakh", "forty per cent"), each with what it counts. */
function amounts(line) {
  const text = inDigits(plainDigits(isForeign(line) ? digitsOnly(line) : line));
  const sums = moneyIn(text).filter(({ bare: count }) => !count);
  const rest = sums.reduce((left, { at, said }) => left.slice(0, at) + ' '.repeat(said.length) + left.slice(at + said.length), text);
  const all = [...sums.map((one) => ({ ...one, values: [one.low, one.high] })), ...[...rest.matchAll(new RegExp(NUMBER, 'g'))].map(({ 0: said, index: at }) => ({ at, said, values: [Number(plainNumber(said))] }))].sort((a, b) => a.at - b.at)
    .map(({ at, said, values, currency }) => ({ at, end: at + said.length, values, of: currency ? { kind: 'money', words: [] } : /\b(?:team|group) of $/i.test(text.slice(0, at)) ? { kind: 'count', words: ['people'] } : counted(text.slice(at + said.length)) }));
  // "From 11 seconds to 3" and "from 14 to 3%" say it once for both.
  all.forEach((one, i) => {
    const last = all[i - 1];
    if (!last || !/(?:\bto|[-–→])\s*$/.test(text.slice(last.end, one.at))) return;
    if (!one.of.kind) one.of = last.of;
    else if (!last.of.kind) last.of = one.of;
  });
  return all.flatMap(({ values, of }) => [...new Set(values)].map((value) => ({ value, of }))).filter(({ value, of }) => value !== 1 || of.kind); // "one of them" counts nothing
}
const same = (a, b) => a.kind !== null && a.kind === b.kind && (/^(?:%|money)$/.test(a.kind) || a.words.some((word) => b.words.includes(word)));
const differs = (a, b) => Boolean(a.kind && b.kind) && a.kind !== b.kind;
/** The figures and the names of a line that these lines do not have. */
const lostFigures = (line, others) => { const kept = others.flatMap(amounts); return amounts(line).filter(({ value }) => !kept.some((one) => one.value === value)); };
const lostNames = (line, others) => { const all = others.join('\n'); const theirs = extractSkills(all); return newNames(line, all).filter((name) => { const skills = [...extractSkills(name)]; return !skills.length || !skills.every((skill) => theirs.has(skill)); }); };
/** Does a line take more credit than these lines give? A letter says "I led". */
const overclaims = (line, own) => Boolean(droppedCredit([line.replace(/^I /, '')], own) ?? ledNobody([line], own));

/** Each line of their history that is not there any more. `to`: what stands there now, or null. `figures`, `names`, `credit`: what it lost. */
function putRight(had, has) {
  const [gone, came] = [[had, has], [has, had]].map(([these, those]) => { const forms = new Set(those.map(bareForm)); return these.filter((line) => !forms.has(bareForm(line))); });
  return gone.map((old, i) => {
    const next = (gone.length === came.length ? came[i] : came.toSorted((a, b) => sharedWords(b, old) - sharedWords(a, old)).find((line) => alike(line, old))) ?? null;
    const version = next !== null && alike(next, old);
    const fresh = version ? lostFigures(next, [old]) : [];
    const figures = lostFigures(old, came).map((one) => ({ ...one, corrected: fresh.some(({ of }) => same(of, one.of) || (!of.kind && !one.of.kind)) }));
    const names = lostNames(old, came);
    const [tools, now] = [old, version ? next : ''].map((line) => [...extractSkills(line)]);
    const credit = version && overclaims(old, [next]);
    const lost = !next || figures.length > 0 || names.length > 0 || credit;
    return { old, to: lost && !version ? null : next, lost, figures, names, swapped: now.some((tool) => !tools.includes(tool)), credit, had, has };
  });
}

/**
 * Does this line still say what they put right? "sure" when a figure, a tool or their part in the work was corrected, and the line can be about nothing else.
 * "ask" when it may be: they took the old line out or made it shorter, or the words do not settle it. Not when a line that stands in their history is closer to it.
 */
function saysOld(line, { old, to, figures, names, swapped, credit, had, has }) {
  const near = sharedWords(line, old);
  if (credit && alike(line, old) && overclaims(line, has) && !overclaims(line, had)) return 'sure';
  const strange = isForeign(line) !== isForeign(old) || !sharedWords(old, old); // no word of one can be in the other
  const here = amounts(line);
  const found = figures.flatMap(({ value, of, corrected }) => {
    const it = here.find((one) => one.value === value && !differs(one.of, of));
    if (!it) return [];
    const others = has.filter((other) => amounts(other).some((one) => one.value === value && !differs(one.of, it.of)));
    const nearest = Math.max(0, ...others.map((other) => sharedWords(line, other)));
    if (nearest > near) return [];
    const clear = !nearest || (nearest < near && !newWording([line], [old], 0).length); // nothing else it can be about
    if (corrected && !strange && same(it.of, of) && alike(line, old) && clear) return ['sure'];
    return (same(it.of, of) ? strange || near > 0 || !others.length : strange ? !others.length : alike(line, old)) ? ['ask'] : [];
  });
  const named = alike(line, old) ? names.filter((name) => nameIn(name).test(line) && !has.some((other) => nameIn(name).test(other) && sharedWords(line, other) >= near)) : [];
  if (found.includes('sure') || (swapped && named.some((name) => extractSkills(name).size))) return 'sure';
  return found.length || named.length || (!to && alike(line, old) && !newWording([line], [old], 0).length && newWording([line], has, 0).length) ? 'ask' : null;
}
const months = (line) => flat(line).split(/[^a-z]+/).filter((word) => MONTH.test(word)).map((word) => word.slice(0, 3));
/** Does this line of theirs say all that a line of mine says? */
const stands = (line, own) => alike(line, own) && !lostFigures(line, [own]).length && !lostNames(line, [own]).length && !overclaims(line, [own]) && months(line).every((month) => months(own).includes(month)) && (amounts(line).length > 0 || !newWording([line], [own], 0).length);

/** A line with the new figures, when their own line changed in nothing else. If not, it is that line as it stands now. */
function inNewWords(line, { old, to, has }) {
  const shape = (words) => flat(words).replace(/\d[\d.,]*/g, '#');
  if (!to || shape(old) !== shape(to)) return to;
  const now = new Map(figures(old).map((n, i) => [n, figures(to)[i]]));
  const next = line.replace(/\d(?:[\d.,]*\d)?/g, (n) => now.get(n.replaceAll(',', '')) ?? n);
  return lostFigures(next, has).length ? to : next;
}

/** Not sent, whether or not the job is closed. */
const unsent = ({ stage, status }) => NOT_SENT.test(stage) || /^(?:evaluated|skip)$/i.test(status);

/**
 * What still says something the old way after they put it right in their history: a line of what they do best, a CV that is not sent, and its letter and answers. Asked twice, it finds the same.
 * A CV that says it for sure is marked (`untrue`), so it goes on no form until it is written again. The other lines are theirs to press for. A CV for a closed job is shown nowhere, so there I mark all of it: the job can open again.
 * @param {string} before cv.md as it was @param {string} after as it is now
 * @returns {{ n: string | null, job: string | null, company: string | null, line: string, now: string | null, sure: boolean }[]} `n`: the application, or null for what they do best. `now`: what is true
 */
export function stillOld(before, after, root = getCallbackRoot()) {
  if (!after.trim()) return []; // a file that is not there corrects nothing
  const [had, has] = [before, after].map(linesOf);
  const came = has.filter((line) => !had.includes(line));
  const all = putRight(had, has);
  const changes = all.filter(({ lost }) => lost);
  const [from, to] = jobPutRight(firstCv(before)?.experience, firstCv(after)?.experience ?? []) ?? [];
  const renamed = from && !sameButForm(jobHead(from), jobHead(to));
  if (!came.length && !changes.length) return [];
  const found = (lines, instead) => lines.flatMap((line) => {
    const said = changes.map((change) => ({ change, how: saysOld(line, change) })).filter(({ how }) => how);
    const { change, how } = said.find((one) => one.how === 'sure') ?? said[0] ?? {};
    return how ? [{ line, now: instead(line, change), sure: how === 'sure' }] : [];
  });
  const strengths = readProfile(root).narrative?.superpowers ?? [];
  const best = found(strengths, inNewWords);
  // A figure there can be from before an earlier correction.
  for (const line of strengths.filter((other) => !best.some((one) => one.line === other) && lostFigures(other, has).length)) { const change = changes.find(({ old }) => alike(line, old)); if (change) best.push({ line, now: inNewWords(line, change), sure: false }); }
  const denied = untrueLines(root).map(({ line }) => line);
  const back = ({ line }) => !denied.includes(line) && ((renamed && line === jobHead(to)) || came.some((own) => stands(line, own)));
  return [...best.map((one) => ({ n: null, job: null, company: null, ...one })), ...loadApplications(root).filter(unsent).flatMap(({ n, job_id: job, company, stage }) => {
    const kit = loadKit(n, root);
    const cv = cvOf(kit, root);
    if (!cv?.experience) return [];
    const words = [...plainLines(cv), ...(cv.skills ?? []).map(({ items }) => items), kit.letter ?? '', ...(kit.answers ?? []).filter((q) => !q.from_you).map((q) => q.answer ?? '')].flatMap(sentences);
    const marked = (kit.cv.untrue ?? []).filter((mark) => !back(mark));
    const old = [...(renamed && cv.experience.some((one) => jobHead(one) === jobHead(from)) ? [{ line: jobHead(from), now: jobHead(to), sure: true }] : []), ...found([...new Set(words)], (_, change) => change.to)]
      .map((one) => ({ ...one, sure: one.sure || marked.some(({ line }) => line === one.line) }));
    // Put right a second time before that CV was written again.
    const again = ({ instead }) => instead && all.find((change) => change.old === instead || change.to === instead);
    const rest = marked.filter(({ line }) => !old.some((one) => one.line === line));
    old.push(...rest.filter(again).map((mark) => ({ line: mark.line, now: again(mark).to, sure: true })));
    const shown = NOT_SENT.test(stage);
    const untrue = [...rest.filter((mark) => !again(mark)), ...old.filter(({ sure }) => sure || !shown).map(({ line, now }) => ({ line, instead: now }))];
    if (JSON.stringify(untrue) !== JSON.stringify(kit.cv.untrue ?? [])) saveKit(n, (now) => ({ cv: { ...now.cv, untrue } }), root);
    return shown ? old.map((one) => ({ n, job, company, ...one })) : [];
  })];
}

/** Mark these lines of `stillOld` too: they pressed for them, or nobody was shown them. */
export function markThese(old, root = getCallbackRoot()) {
  for (const { n } of old.length ? loadApplications(root).filter(unsent) : []) {
    const more = ({ untrue }) => old.filter((one) => one.n === n && !untrue?.some(({ line }) => line === one.line)).map(({ line, now }) => ({ line, instead: now }));
    const { cv } = loadKit(n, root) ?? {};
    if (!cv || !more(cv).length) continue;
    saveKit(n, (kit) => ({ cv: { ...kit.cv, untrue: [...(kit.cv.untrue ?? []), ...more(kit.cv)] } }), root);
    markAgain(n, root); // only what still stands there
  }
}
