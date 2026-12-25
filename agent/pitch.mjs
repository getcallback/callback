/** Proposing a job a company has not posted. Written only when the user asks, and never sent from here. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { companyFile } from './companies.mjs';
import { bannedPhrase, borrowedNumber, inventedLink, inventedMotive, inventedNumber, leakedPay, plainPauses, problems, toCheck } from './grounding.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { forbiddenPhrases, hidePrivatePay, privatePay, profileSections, readProfile, voice, whyLooking } from './person.mjs';
import { knownOf, theirWords } from './told.mjs';
import { tellable } from './research.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'pitch.md');
const text = { type: 'string' };
const FIELDS = {
  need: text, evidence: { type: 'array', maxItems: 4, items: { type: 'object', additionalProperties: false, required: ['fact', 'source'], properties: { fact: text, source: text } } },
  role: text, first_90_days: { type: 'array', minItems: 2, maxItems: 3, items: text }, proof: text, who: text, risk: text, conviction: { type: 'number', minimum: 1, maximum: 5 }, message: text,
  try_first: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['what', 'where'], properties: { what: text, where: text } }] },
};
const PITCH_SCHEMA = { type: 'object', additionalProperties: false, required: Object.keys(FIELDS), properties: FIELDS };

const fileOf = (company, root) => path.join(root, 'data', 'pitches', companyFile(company));

export const loadPitch = (company, root = getCallbackRoot()) => readJson(fileOf(company, root));

/** The first evidence whose address is not one we read, as a sentence for the writer. */
export function unknownSource(evidence, known) {
  const loose = evidence.find(({ source }) => !known.includes(source));
  return loose ? `"${loose.source}" is not one of the addresses you were given. Copy one exactly, or drop that evidence.` : null;
}

const WORTH_SENDING = 4;
/** Where a company puts what anyone may read and run: its code, its documentation, its API. */
const PUBLIC = /^https?:\/\/(?:[^/]*\.)?(?:github\.com|gitlab\.com|huggingface\.co|npmjs\.com|pypi\.org|readthedocs\.io)\/|^https?:\/\/(?:docs?|developers?|api|dev)\.|^https?:\/\/[^?#]*\/(?:docs?|documentation|developers?|api|reference)(?:[/?#]|$)/i;
/** The one thing to try before writing has to stand on something they published, and on a case worth the evening. */
export function wrongTry({ try_first: first, conviction }, known) {
  if (!first) return null;
  if (conviction < WORTH_SENDING) return '`try_first` is null when `conviction` is under 4: the case is not worth their evening.';
  return known.includes(first.where) && PUBLIC.test(first.where) ? null : `"${first.where}" is not public code, documentation or an API from the addresses you were given. Copy one that is, or make \`try_first\` null.`;
}

const LONGEST_WHO = 60;
const ABOUT_INPUT = /\b(?:(?:I|you|we) (?:was|were|am|are|have been) (?:not )?given|no names? (?:was|were|is|are)\b|the (?:facts|signals|input|data) (?:do|does|did|show|say|give|cover))\b/i;
/** What stops the words from reading as said to the person, or the note from going out as it stands. @param {string} name theirs */
export function notToThem({ need, role, first_90_days: days, proof, who, risk, message, try_first: first }, name = '') {
  if (who.length > LONGEST_WHO) return `"${who}" has to finish "Your note to" in a few words, such as "the head of engineering".`;
  if (/\[[^\]]*\]/.test(message)) return `the message leaves "${message.match(/\[[^\]]*\]/)[0]}" to fill in. It has to be ready to send, so say it without that.`;
  // A name keeps its capital: "Will" is a person, "will" is not.
  const theirs = name.split(/[^\p{L}'-]+/u).filter((part) => part.length > 2);
  const third = new RegExp(`(?<!\\p{L})(?:${[...theirs, '[Tt]he engineer', '[Tt]he candidate'].join('|')})(?!\\p{L})`, 'u');
  for (const [field, text] of Object.entries({ need, role, first_90_days: days.join(' '), proof, who, risk, try_first: first?.what ?? '' })) {
    const [about, remark] = [text.match(third)?.[0], text.match(ABOUT_INPUT)?.[0]];
    if (about) return `${field} speaks about the reader ("${about}"). They read this themselves: say "you".`;
    if (remark) return `${field} says "${remark}", which is about what you were given, and they never saw that. Say what you found, or "I found no", or leave it out.`;
  }
  return null;
}
/** What is said to them, as if they said it, for the checks on what is claimed about them. */
const asThem = (text) => text.replace(/\byou are\b/gi, 'I am').replace(/\byour\b/gi, 'my').replace(/\byou\b/gi, 'I');

export async function writePitch({ company, research, root = getCallbackRoot(), ask = askClaude }) {
  const web = Object.values(research).filter(Array.isArray).flat().filter(tellable).map(({ fact, source }) => ({ fact, source }));
  const facts = [...web, ...company.signals.map(({ signal, date, url }) => ({ fact: `${signal} (${date ?? 'no date'})`, source: url }))];
  const about = hidePrivatePay([whyLooking(), profileSections(['Claims To Keep Out']), knownOf()].join('\n\n'));
  const proven = theirWords(about);
  const prompt = `Company: ${company.name}\nToday: ${localToday()}\n\n<company>\n${JSON.stringify({ facts, people: company.people.map(({ name, title }) => ({ name, title })) }, null, 1)}\n</company>`;
  const { full_name: name } = readProfile(root).candidate ?? {};
  const pitch = await ask({
    task: 'message', schema: PITCH_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\nThe engineer's name: ${name || 'not known, so end the note without one'}.\n\n<their_voice>\n${voice()}\n</their_voice>\n\n<engineer>\n${about}\n</engineer>\n\nForbidden phrases: ${forbiddenPhrases().join('; ')}`,
    check: (made) => problems(
      notToThem(made, name), unknownSource(made.evidence, facts.map((fact) => fact.source)), wrongTry(made, facts.map((fact) => fact.source)), leakedPay(made.message, privatePay()), bannedPhrase(made.message, [...forbiddenPhrases(), 'I hope this', 'reach out']), inventedNumber({ 'the message': made.message, 'the proof': made.proof, 'the need': made.need, 'the thing to try': made.try_first?.what ?? '' }, `${proven} ${prompt}`), inventedMotive(made.message), borrowedNumber(`${made.message}\n${asThem(made.proof)}`, about), inventedLink(`${made.message}\n${made.proof}`, about),
    ),
  });
  const entry = { company: company.name, at: new Date().toISOString(), ...pitch, message: plainPauses(pitch.message), doubts: toCheck(`${pitch.message}\n${asThem(pitch.proof)}`, proven, prompt) };
  writeWhole(fileOf(company.name, root), JSON.stringify(entry, null, 1));
  return entry;
}
