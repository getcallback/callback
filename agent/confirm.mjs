/**
 * Find a job board's listing on the employer's own site. The engine finds the employer's board and the
 * title on it. A board found by guessing its address can belong to another company of that name, and one
 * title can be two jobs, so the post itself has the last word here.
 */
import path from 'node:path';
import { confirmAtEmployer, makeBoardLister } from '../engine/confirm-at-employer.mjs';
import { jaccardSimilarity } from '../engine/jd-similarity.mjs';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { ownersOf } from './boards.mjs';
import { readText } from './kits.mjs';
import { refusesSoftware } from './refused.mjs';
import { SAME_TEXT, titleKey } from './same-job.mjs';
import { isJobBoard } from './trust.mjs';

/** Sites cut and dress a post differently, so half the words in common is the same post. */
const SAME_POST = 0.5;

const placeText = (text) => asciiFold(text).replace(/bangalore/g, 'bengaluru').replace(/gurgaon/g, 'gurugram');
const placeWords = (place) => placeText(place).split(' ').filter((word) => word.length > 3);
const names = (text, company) => normalizeCompany(asciiFold(text, { punctuation: 'delete' })).includes(normalizeCompany(company)) || asciiFold(text).includes(asciiFold(company).split(' ')[0]);

/** Why a listing stays "Check first", in words for the person. */
const reasons = {
  unidentified: () => "It does not name the employer, so I cannot look it up on their own site",
  no_board: (company) => `I could not find ${ownersOf(company)} own careers page. If you have the link, add it and I will check again`,
  board_without_role: (company, complete) => (complete ? `${ownersOf(company)} own careers page does not list it` : `I could not find it on ${ownersOf(company)} own careers page`),
};

/** The engine's reader of a company's board. It guesses addresses on every hiring system, so the ones that keep software out are left out here. */
export const boardReader = (read = makeBoardLister()) => async (address, name) => (refusesSoftware(address) ? null : read(address, name));

/**
 * One finder for a whole run: it asks each employer's board once.
 * @param {string} root
 * @param {{ open: (url: string, title?: string) => Promise<{ text?: string, closed?: string }>, listBoard?: Function, candidates?: Function }} with
 */
export function employerFinder(root, { open, listBoard, candidates }) {
  const boards = new Map();
  const read = boardReader(listBoard);
  const portalsText = readText(path.join(root, 'portals.yml'));
  const historyPath = path.join(root, 'data', 'scan-history.tsv');
  /** @param {{ company: string, title: string, place?: string }} job @param {string | null} listing the text on the job board */
  return async function find(job, listing = null) {
    const company = String(job.company ?? '').replace(/\s*\([^()]*\)/g, '').trim();
    const places = placeWords(job.place);
    const here = (text) => places.some((word) => placeText(text).includes(word));
    const seen = new Map();
    const list = async (address, name) => {
      if (!boards.has(address)) boards.set(address, read(address, name));
      const jobs = await boards.get(address);
      if (!Array.isArray(jobs)) return jobs;
      for (const entry of jobs) seen.set(entry.url, entry);
      return jobs.sort((a, b) => here(b.location) - here(a.location)); // the engine takes the first exact title, so the listing's own city goes first
    };
    // Without the board's link: the engine takes a job board it does not know for the employer.
    const said = await confirmAtEmployer({ url: '', company, title: job.title }, { listBoard: list, portalsText, historyPath, ...(candidates && { candidates }) });
    if (said.verdict !== 'found' || isJobBoard(said.employerUrl)) return { why: (reasons[said.verdict] ?? reasons.no_board)(company, said.complete) };
    const theirs = seen.get(said.employerUrl);
    const post = await open(said.employerUrl, job.title);
    if (post.closed) return { why: `${ownersOf(company)} own careers page says it is closed`, closed: true };
    const sameTitle = said.match === 'exact' && titleKey(theirs?.title) === titleKey(job.title);
    const alike = post.text && listing ? jaccardSimilarity(post.text, listing) : 0;
    if (alike < SAME_POST && !(sameTitle && post.text && names(post.text, company))) return { why: `${ownersOf(company)} own careers page lists "${theirs?.title ?? 'a similar job'}", and I cannot tell if it is this one` };
    if (alike < SAME_TEXT && places.length && !here(`${theirs?.location} ${post.text}`)) return { why: `${ownersOf(company)} own careers page lists it in ${theirs?.location || 'another place'}, not here` };
    return { url: said.employerUrl, text: post.text, place: theirs?.location ?? '', posted: post.posted ?? (theirs?.postedAt ? new Date(theirs.postedAt).toLocaleDateString('en-CA') : null) };
  };
}
