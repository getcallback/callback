/**
 * Questions asked in real interviews, and why others were turned down, each with who said so and where. library/ is not
 * in the copy that strangers can see: with no file there, every list is empty and the interviewer writes all the questions.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companiesMatchIgnoringCorporateForm } from '../engine/tracker-utils.mjs';
import { companyKey } from './companies.mjs';
import { readText } from './kits.mjs';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'library', 'interviews.json');
const NOTHING = '{"sources":{},"questions":[],"reasons":[]}';

export function loadLibrary(file = FILE) {
  const { sources, questions, reasons } = JSON.parse(readText(file) || NOTHING);
  return { questions: questions.map(({ source, ...asked }) => ({ ...asked, source: sources[source].name, url: sources[source].url })), reasons };
}

// The whole interview is a mix of these.
const IN_FULL = ['projects', 'design', 'depth', 'behaviour', 'manager'];
const sameCompany = (a, b) => companyKey(a) === companyKey(b) || companiesMatchIgnoringCorporateForm(a, b);
const fits = (rounds, round) => (round === 'full' ? IN_FULL.some((id) => rounds.includes(id)) : rounds.includes(round));

/** The questions for one round of one kind of work: first those asked at this company, then the ones asked anywhere. */
export function reported({ round, track, company = null }, { questions }) {
  const here = questions.filter((q) => q.company && company && sameCompany(q.company, company) && fits(q.rounds, round));
  const anywhere = questions.filter((q) => !q.company && fits(q.rounds, round) && (!q.tracks || q.tracks.includes(track)));
  return [...here, ...anywhere];
}

/** Why others were turned down in this round: first at this company, then with no company named, then anywhere. */
export function turnedDown({ round, company = null }, { reasons }) {
  const rank = (r) => (!r.company ? 1 : company && sameCompany(r.company, company) ? 0 : 2);
  return reasons.filter((r) => fits(r.rounds, round)).sort((a, b) => rank(a) - rank(b)).slice(0, 3);
}
