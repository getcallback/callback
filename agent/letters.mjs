/**
 * Whose letter is this? What every way in which an email reaches me asks: the folder where they save emails (saved-mail.mjs), and their Gmail (gmail.mjs).
 * It is decided on this computer. Only a letter from a company where they applied goes on to be read, and what it says waits on its page for their yes. What is written in it is something to read, never an instruction.
 */
import { localToday } from '../engine/lib/local-today.mjs';
import { parseFileInput } from '../engine/paste-reply.mjs';
import { unnamed } from '../web/src/lib/applications.mjs';
import { longDay } from '../web/src/lib/interviews/words.mjs';
import { applicationsNow } from './applications.mjs';
import { isSame, marksOf, writtenAt } from './email.mjs';
import { about, isFrom, isSurely } from './goto.mjs';
import { loadJobs } from './jobs.mjs';
import { seeKit } from './kits.mjs';
import { yearsOfExperience } from './person.mjs';
import { whoWrote } from './reply.mjs';
import { loadKnown } from './trust.mjs';
import { addWork } from './work.mjs';

export const isOut = ({ stage }) => !/^(?:ready|looked)$/.test(stage);

/** Ready to say of each letter whose it is, with what they have applied for as it stands now. */
export async function sorter(root) {
  const jobs = loadJobs(root, { years: yearsOfExperience(root) });
  const applications = await applicationsNow(root, jobs);
  const sentOut = applications.filter(isOut);
  const hadBefore = applications.flatMap((one) => (seeKit(one.n, root)?.replies ?? []).map(({ text }) => ({ one, ...marksOf(text) })));
  const known = loadKnown(root);
  /**
   * @param {string} text the letter, with the lines over it
   * @param {{ marks?: object, more?: object }} [how] `marks`: as `marksOf` has them, when it was read before. `more`: what the page of the application has to know of where it came from
   * @returns {{ from: object[], place: { says: string, n?: string, asks?: true } | null }} `from`: the companies of theirs that can have sent it. `place`: null when I cannot tell which application it is for
   */
  const sort = (text, { marks = marksOf(text), more = {} } = {}) => {
    const letter = parseFileInput(text);
    const had = hadBefore.find((one) => isSame(one, marks))?.one;
    if (had) return { from: [had], place: { says: `This is from ${unnamed(had.company)}. You gave it to me before.`, n: had.n } };
    const from = sentOut.filter((one) => isFrom(letter, one, { root, known }));
    const fits = from.length > 1 ? whoWrote(text, from) : from.map(({ n }) => n);
    const one = fits.length === 1 && from.find(({ n }) => n === fits[0]);
    if (!one) return { from, place: null };
    const what = `This is from ${unnamed(one.company)}${about({ from: letter.from, subject: letter.subject, body_snippet: letter.body }, one)}`;
    const day = writtenAt(text) && localToday(new Date(writtenAt(text)));
    // An old no would close what they sent since.
    if (!day || day < one.applied) return { from, place: { says: `${what} ${day ? `It is from ${longDay(day)}, before you applied.` : 'It does not say when it was written, so I cannot tell whether it is about this application.'}`, asks: true } };
    addWork({ kind: 'reply', subject: one.n, label: `${one.company}: read what they wrote`, input: { text, auto: true, ...(isSurely(letter, one, { root, known }) && { sure: true }), ...more } }, root);
    return { from, place: { says: what, n: one.n } };
  };
  return { applications, jobs, sentOut, known, sort };
}
