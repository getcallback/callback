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

/** Runs copy.js on a page with only these parts, in this browser. */
function open(navigator, parts = {}) {
  const document = { title: 'Callback', documentElement: { classList: { add() {} } }, getElementById: () => ({}), querySelectorAll: (which) => parts[which] ?? [] };
  vm.runInNewContext(read('site/copy.js'), { document, navigator, location: { href: 'https://callback.example/?from=mail#cv' }, setTimeout() {} });
}

test('on a phone, which has no Terminal, the button passes the page on', async () => {
  const press = async (navigator) => {
    const button = { dataset: {}, textContent: 'Copy this page’s link', addEventListener(_, run) { this.click = run; } };
    open(navigator, { '[data-link]': [button] });
    if (!button.hidden) await button.click();
    return button;
  };
  const sent = [];
  assert.equal((await press({ clipboard: { writeText: async (words) => sent.push(words) } })).textContent, 'Copied');
  assert.equal((await press({ share: async ({ url }) => sent.push(url) })).textContent, 'Send this page to your computer');
  assert.deepEqual(sent, ['https://callback.example/', 'https://callback.example/']);
  assert.equal((await press({})).hidden, true);
  assert.equal(page.match(/class="install on-computer"/g).length, page.match(/data-link/g).length);
});

test('each computer gets its own line first, and every line is the one in the README', () => {
  for (const [platform, chosen] of [['MacIntel', 'mac'], ['Win32', 'windows'], ['Linux x86_64', 'linux'], [undefined, 'mac']]) {
    const systems = ['mac', 'windows', 'linux', 'mac', 'windows', 'linux'].map((value) => ({ value, addEventListener() {} }));
    open({ platform }, { '[name^="on"]': systems });
    assert.deepEqual(systems.filter((one) => one.checked).map((one) => one.value), [chosen, chosen], String(platform));
  }
  const [unix, windows] = ['bash', 'powershell'].map((kind) => read('README.md').split('## Install it')[1].split(`\`\`\`${kind}\n`)[1].split('\n')[0]);
  assert.deepEqual([...page.matchAll(/<code>(.+?)<\/code>/g)].map(([, line]) => text(line)), [unix, windows, unix, windows]);
});

test('every file the website, the README and CONTRIBUTING.md show is there', () => {
  for (const html of [page, read('site/404.html')]) {
    for (const [, kind, value] of html.matchAll(/(src|srcset|href|poster)="((?!https?:|\/"|#)[^"]+)"/g)) {
      for (const file of kind === 'srcset' ? value.split(', ').map((one) => one.split(' ')[0]) : [value]) assert.ok(existsSync(new URL(`../../site/${file}`, import.meta.url)), file);
    }
  }
  for (const [, a, b] of `${read('README.md')}${read('CONTRIBUTING.md')}`.matchAll(/(?:src|srcset)="([^"]+)"|\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) assert.ok(existsSync(new URL(`../../${a ?? b}`, import.meta.url)), a ?? b);
  assert.equal(read('site/icon.svg'), read('web/src/app/icon.svg'));
});

test('every picture on the website has its size, so nothing jumps while it loads', () => {
  for (const [tag] of page.matchAll(/<(?:img|video) [^>]+>/g)) assert.match(tag, / width="\d+" height="\d+"/, tag);
});

test('the website has one address, and the old one leads to it', () => {
  const home = 'https://getcallback.xyz/';
  assert.equal(page.match(/<link rel="canonical" href="(.+?)">/)[1], home);
  assert.equal(page.match(/<meta property="og:url" content="(.+?)">/)[1], home);
  assert.ok(existsSync(new URL(`../../site/${page.match(/<meta property="og:image" content="(.+?)">/)[1].replace(home, '')}`, import.meta.url)));
  assert.equal(JSON.parse(page.match(/<script type="application\/ld\+json">(.+?)<\/script>/s)[1]).url, home);
  assert.equal(`${JSON.parse(read('package.json')).homepage}/`, home);
  assert.deepEqual([...read('site/sitemap.xml').matchAll(/<loc>(.+?)<\/loc>/g)].map(([, url]) => url), [home]);
  assert.ok(read('site/robots.txt').includes(`Sitemap: ${home}sitemap.xml`));
  const [{ source, has: [{ type, value }], destination, permanent }, ...more] = JSON.parse(read('site/vercel.json')).redirects;
  assert.deepEqual([more.length, source, type, destination, permanent], [0, '/(.*)', 'host', `${home}$1`, true]); // "/:path*" leaves out the start page
  const host = new RegExp(`^${value}$`);
  assert.deepEqual(['getcallback-app.vercel.app', 'getcallback.xyz', 'www.getcallback.xyz'].map((name) => host.test(name)), [true, false, false], 'no loop');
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
