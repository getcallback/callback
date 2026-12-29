import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { LEAVES, LEAVES_NOTES } from '../../web/src/lib/leaves.mjs';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const page = read('site/index.html');
const text = (html) => html.replace(/<[^>]+>/g, '').replaceAll('’', "'").trim();

test('the website says about each job what the demo says', () => {
  const demo = read('agent/demo.mjs').replaceAll("\\'", "'");
  const quoted = [...page.matchAll(/<blockquote>(.+?)<\/blockquote>/g), ...page.split('<dl>')[1].split('</dl>')[0].matchAll(/<dd>.+?“(.+?)”/g)].map(([, words]) => text(words));
  assert.equal(quoted.length, 4);
  for (const words of quoted) assert.ok(demo.includes(words), words);
  const jobs = [...page.matchAll(/<p class="job">(.+?)<\/p>/g)].map(([, job]) => job);
  for (const sign of ['€', '$', '₹']) assert.ok(jobs.some((job) => job.includes(sign)), `the examples are from more than one country: ${sign}`);
  for (const job of jobs) {
    const [, title, place] = job.match(/^(.+) at (.+)$/);
    const [company, ...more] = place.split(', ');
    const row = demo.split('\n').find((line) => line.includes(`['${company}', '${title}',`)) ?? '';
    for (const words of [title, ...more]) assert.ok(row.includes(`'${words}'`), `${job}: ${words}`);
  }
});

test('the README, the website and Settings say the same about what leaves the computer', () => {
  const flat = (words) => words.replaceAll('’', "'").replaceAll('`', '');
  const [readme, site] = [flat(read('README.md')), flat(page)];
  for (const [who, what] of LEAVES.map((row) => row.map(flat))) {
    assert.ok(readme.includes(`| ${who} | ${what} |`), `README: ${who}`);
    assert.ok(site.replace(/>\s+</g, '><').includes(`<dt>${who}</dt><dd>${what}</dd>`), `site: ${who}`);
  }
  for (const note of LEAVES_NOTES.map(flat)) assert.ok(readme.includes(note) && site.includes(note), note);
});

test('the README and Settings say the same about the days they are away: messages that are due are still written', () => {
  for (const file of ['README.md', 'web/src/components/settings/morning.tsx']) assert.match(read(file), /for more than three days, (?:it gets|I get) no more of them ready until you are back\./, file);
});

test('nothing that Claude reads too is said to stay with them alone', () => {
  // The least they would take goes along when two offers are compared, and a connection when they write to that person.
  assert.doesNotMatch(read('web/src/components/you/notes.tsx'), /only you see/i);
  assert.doesNotMatch(read('web/src/components/you/network.tsx'), /only on this computer/i);
});

test('Settings names what is left after Callback is removed, as setup does', () => {
  assert.match(read('setup.mjs'), /A copy of your files is still in[^]+Claude Code stays/);
  const leave = read('web/src/components/settings/settings-screen.tsx').split('title="Leave Callback"')[1];
  assert.ok(!leave.includes('delete everything') && /A copy that you saved with the button above stays, and so does Claude Code\./.test(leave));
});

test('on a phone, which has no Terminal, the button passes the page on', async () => {
  const press = async (navigator) => {
    const button = { dataset: {}, textContent: 'Copy this page’s link', addEventListener(_, run) { this.click = run; } };
    const document = { title: 'Callback', getElementById: () => ({}), querySelectorAll: (which) => (which === '[data-link]' ? [button] : []) };
    vm.runInNewContext(read('site/copy.js'), { document, navigator, location: { href: 'https://callback.example/' }, setTimeout() {} });
    if (!button.hidden) await button.click();
    return button;
  };
  const sent = [];
  assert.equal((await press({ clipboard: { writeText: async (words) => sent.push(words) } })).textContent, 'Copied');
  assert.equal((await press({ share: async ({ url }) => sent.push(url) })).textContent, 'Send this page to your computer');
  assert.deepEqual(sent, ['https://callback.example/', 'https://callback.example/']);
  assert.equal((await press({})).hidden, true);
  assert.equal(page.match(/class="command on-computer"/g).length, page.match(/data-link/g).length);
});

test('every file the website, the README and CONTRIBUTING.md show is there', () => {
  for (const [, file] of page.matchAll(/(?:src|srcset|href)="((?!https?:|\/|#)[^"]+)"/g)) assert.ok(existsSync(new URL(`../../site/${file}`, import.meta.url)), file);
  for (const [, a, b] of `${read('README.md')}${read('CONTRIBUTING.md')}`.matchAll(/(?:src|srcset)="([^"]+)"|\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) assert.ok(existsSync(new URL(`../../${a ?? b}`, import.meta.url)), a ?? b);
  assert.equal(read('site/icon.svg'), read('web/src/app/icon.svg'));
});

test('the made-up offer in the pictures keeps the rules an offer is read by', async (t) => {
  const root = process.env.CALLBACK_ROOT = mkdtempSync(path.join(tmpdir(), 'callback-site-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { readOffer } = await import('../../agent/offer.mjs');
  const { checkPackage } = await import('../../agent/ctc.mjs');
  const { text: offer, package: parts, ...answer } = JSON.parse(read('site/offer.json'));
  let wrong;
  const made = await readOffer({ company: 'Brindle', title: 'AI Product Engineer', offer, promised: '₹52 lakh fixed, ESOPs, some days at home', asks: { words: '₹55 lakh fixed', low: 5_500_000, currency: 'INR' }, ask: async ({ check }) => { wrong = check(answer); return answer; } });
  assert.equal(wrong, null);
  assert.equal(made.reply, answer.reply, 'it has no subject line');
  assert.equal(checkPackage(parts, offer), null);
});
