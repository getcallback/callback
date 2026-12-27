import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const LISTS = new URL('../../web/src/lib/leaves.mjs', import.meta.url);
const { LEAVES, LEAVES_NOTES } = existsSync(LISTS) ? await import(LISTS.href) : {};

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const page = read('site/index.html');
const text = (html) => html.replace(/<[^>]+>/g, '').replaceAll('’', "'").trim();

test('the website says about each job what the demo says', () => {
  const demo = read('agent/demo.mjs').replaceAll("\\'", "'");
  const quoted = [...page.matchAll(/<blockquote>(.+?)<\/blockquote>/g), ...page.split('<dl>')[1].split('</dl>')[0].matchAll(/<dd>(.+?)<\/dd>/g)].map(([, words]) => text(words));
  assert.equal(quoted.length, 5);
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

test('the README, the website and Settings say the same about what leaves the computer', { skip: !LEAVES }, () => {
  const flat = (words) => words.replaceAll('’', "'").replaceAll('`', '');
  const [readme, site] = [flat(read('README.md')), flat(page)];
  for (const [who, what] of LEAVES.map((row) => row.map(flat))) {
    assert.ok(readme.includes(`| ${who} | ${what} |`), `README: ${who}`);
    assert.ok(site.replace(/>\s+</g, '><').includes(`<dt>${who}</dt><dd>${what}</dd>`), `site: ${who}`);
  }
  for (const note of LEAVES_NOTES.map(flat)) assert.ok(readme.includes(note) && site.includes(note), note);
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
  assert.equal((await press({ share: async ({ url }) => sent.push(url) })).textContent, 'Share this page');
  assert.deepEqual(sent, ['https://callback.example/', 'https://callback.example/']);
  assert.equal((await press({})).hidden, true);
  assert.equal(page.match(/class="command on-computer"/g).length, page.match(/data-link/g).length);
});

test('every file the website, the README and CONTRIBUTING.md show is there', () => {
  for (const [, file] of page.matchAll(/(?:src|srcset|href)="((?!https?:|\/|#)[^"]+)"/g)) assert.ok(existsSync(new URL(`../../site/${file}`, import.meta.url)), file);
  for (const [, a, b] of `${read('README.md')}${read('CONTRIBUTING.md')}`.matchAll(/(?:src|srcset)="([^"]+)"|\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) assert.ok(existsSync(new URL(`../../${a ?? b}`, import.meta.url)), a ?? b);
  assert.equal(read('site/icon.svg'), read('web/src/app/icon.svg'));
});
