/** CVs that are written and not sent yet, for jobs that ask for what they have just added to their history. One that was sent never changes. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { loadApplications } from './applications.mjs';
import { plain } from './cv-text.mjs';
import { flat, inHistory } from './grounding.mjs';
import { TOPICS } from './grow.mjs';
import { loadKit, readJson, writeWhole } from './kits.mjs';
import { addWork, startWorker, WorkBusyError } from './work.mjs';

/** What each of these CVs could still say, by the number of its application. */
const FILE = (root) => path.join(root, 'data', 'more-on-cvs.json');
const NOT_SENT = /^(?:ready|looked)$/;
const skillsIn = (words) => [...extractSkills(words), ...Object.entries(TOPICS).filter(([, re]) => re.test(words)).map(([name]) => name)];
/** What of the things a job asks for these words show. */
const shown = ({ skills, keywords }, words) => { const has = skillsIn(words); return [...skills.filter((skill) => has.includes(skill)), ...keywords.filter((word) => !skillsIn(word).length && inHistory(word.split(/\s+/), words))]; };
const waiting = (root) => loadApplications(root).filter(({ stage, job_id: job }) => job && NOT_SENT.test(stage)).flatMap((one) => { const kit = loadKit(one.n, root); return kit?.cv?.json && kit.evaluation ? [{ ...one, kit }] : []; });

/** Remember which of them ask for these new lines of their history. */
export function noteAdded(lines, root = getCallbackRoot()) {
  const more = readJson(FILE(root)) ?? {};
  for (const { n, kit: { cv, evaluation } } of waiting(root)) {
    const asks = { skills: [...new Set(skillsIn([...evaluation.needs.map(({ need }) => need), ...evaluation.keywords].join('\n')))], keywords: evaluation.keywords };
    const page = JSON.stringify(readJson(path.join(root, cv.json)) ?? {});
    // One more line about Python is no reason to write a page again. Something the page does not show is, and so is a line about two things they ask for.
    const helps = (line) => { const hits = shown(asks, line); return hits.length > 1 || (hits.length === 1 && !shown(asks, page).includes(hits[0])); };
    const fits = lines.filter((line) => helps(line) && !flat(page).includes(flat(plain(line).replace(/^[-*]\s+/, ''))));
    if (fits.length) more[n] = [...new Set([...(more[n] ?? []), ...fits])];
  }
  writeWhole(FILE(root), JSON.stringify(more, null, 1));
}

/** The ones that still wait to be sent. */
export function cvsToUpdate(root = getCallbackRoot()) {
  const more = readJson(FILE(root)) ?? {};
  return waiting(root).filter(({ n }) => more[n]?.length).map(({ n, company, title }) => ({ n, company, title, lines: more[n].length }));
}

/** Write these again with the new lines, from the page as it stands. With no numbers, leave all of them as they are. @returns the companies whose CV I am still on, which have to wait */
export function updateCvs(numbers, root = getCallbackRoot(), start = startWorker) {
  const more = readJson(FILE(root)) ?? {};
  const busy = [];
  for (const { n, company, job_id: subject } of waiting(root)) {
    if (!numbers.includes(n) || !more[n]) continue;
    const wish = `They have added this to their history since you wrote the page:\n${more[n].join('\n')}\nPut what makes the page stronger for this job where that work belongs. When a line there already tells of the same work, make the two one line. Only when none does, it takes the place of the weakest line there. Never say the same thing twice. Leave the rest of the page as it is, and leave out what does not help here.`;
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
