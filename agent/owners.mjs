/**
 * Ask an employer's own site which hiring board is theirs. Needed only for a board whose address does not
 * already say so. The best proof there is: their site links to the board. No Claude.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { boardOf, loadOwners, ownerKey, saveOwners, siteNames } from './boards.mjs';
import { inParallel } from './claude.mjs';
import { get, siteOnBoard } from './logos.mjs';
import { isOnline } from './online.mjs';
import { KEEP_OUT } from './refused.mjs';
import { hostOf } from './same-job.mjs';

const PAGE_BYTES = 6e6;
const ASK_AGAIN_DAYS = 30;
const AT_ONCE = 6;
const PAGES = 5;
const CAREERS = /career|job|join|work-?(?:with|at|for)|hiring|vacanc|opening|opportunit|life-at|people/i;

const page = async (url, open) => { try { const { bytes, url: at } = await open(url, PAGE_BYTES); return { html: String(bytes).replaceAll('\\/', '/').replaceAll('&amp;', '&'), at }; } catch { return null; } };

/** The same page after its scripts have run: many careers pages draw their jobs late. */
const drawn = (url) => new Promise((resolve) => {
  execFile(process.execPath, [...KEEP_OUT, path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'engine/browser-extract.mjs'), url, '--mode', 'listing'], { timeout: 45_000, maxBuffer: 8e6 }, (err, stdout) => resolve(String(stdout)));
});

/** Whether a page of theirs points at this board. */
function pointsAt({ html, at }, board) {
  const text = html.toLowerCase();
  if (!board.system) return hostOf(at).endsWith(board.key) || text.includes(`//${board.key}`) || text.includes(`.${board.key}`);
  const slug = board.slug.toLowerCase();
  // A board drawn into the page is named by its slug alone: greenhouse.io/embed/job_board/js?for=acme
  return text.includes(board.key) || (board.vendor && slug && text.includes(board.host.split('.').slice(-2).join('.')) && new RegExp(`(?:for=|/|["'])${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:["'/?&]|$)`).test(text));
}

/**
 * @returns {Promise<{ linked: boolean, site?: string, account?: string }>} `account`: the board's real name, when the link hid it
 */
export async function askTheirSite(url, company, { open = get, draw = drawn, website = '' } = {}) {
  let board = boardOf(url);
  let account;
  if (/^apply\.workable\.com$/.test(board.host) && /^\/j\//.test(new URL(url).pathname)) {
    // Workable's short links leave the account out, and send you to the address that has it.
    account = (await page(url, open))?.at.match(/workable\.com\/([^/]+)\/j\//)?.[1];
    if (account) board = { ...board, slug: account, key: `apply.workable.com/${account}`.toLowerCase() };
  }
  const late = new Set();
  const own = board.system ? siteOnBoard((await page(`https://${board.key}`, open))?.html ?? '') : null;
  for (const site of [...new Set([website, own, ...siteNames(company, board.slug).map((name) => `https://${name}`)].filter(Boolean))]) {
    const home = await page(site, open);
    if (!home) continue;
    if (pointsAt(home, board)) return { linked: true, site: hostOf(home.at), account };
    const links = [...home.html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)].map(([, href]) => href).filter((href) => CAREERS.test(href) && URL.canParse(href, home.at)).map((href) => new URL(href, home.at).href);
    const more = [...links, new URL('/careers', home.at).href, new URL('/jobs', home.at).href].filter((href) => /^https?:/.test(href));
    for (const next of [...new Set(more)].slice(0, PAGES)) {
      const careers = await page(next, open);
      if (!careers) continue;
      if (pointsAt(careers, board)) return { linked: true, site: hostOf(home.at), account };
      if (CAREERS.test(careers.at)) late.add(careers.at);
    }
  }
  for (const at of [...late].slice(0, 2)) if (pointsAt({ html: await draw(at), at }, board)) return { linked: true, site: hostOf(at), account };
  return { linked: false, account };
}

/** Ask for every board still in doubt, and keep the answers. @param {{ url: string, company: string, website?: string }[]} doubts */
export async function findOwners(doubts, { root = getCallbackRoot(), step = () => {}, askSite = askTheirSite, reach = isOnline, now = Date.now(), limit = 100 } = {}) {
  const known = loadOwners(root);
  const due = new Map();
  for (const doubt of doubts) {
    const key = ownerKey(doubt.url, doubt.company);
    if (!known[key] || (!known[key].linked && now - Date.parse(known[key].at) > ASK_AGAIN_DAYS * 86_400_000)) due.set(key, doubt);
  }
  let [done, linked] = [0, 0];
  const asked = [...due].slice(0, limit);
  await inParallel(asked, AT_ONCE, async ([key, { url, company, website }]) => {
    const answer = await askSite(url, company, { website });
    // Without internet no site answers, and that is not a no.
    if (answer.linked || await reach()) saveOwners({ ...loadOwners(root), [key]: { ...answer, at: new Date(now).toISOString() } }, root); // read again: another job may have asked in the meantime
    if (answer.linked) linked += 1;
    done += 1;
    step(`Checking whose hiring pages these are: ${done} of ${asked.length}`);
  });
  return { asked: asked.length, linked };
}
