import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { alertText, toTell } from '../../agent/alerts.mjs';
import { makeDemo } from '../../agent/demo.mjs';
import { historyLines, inventedNumber, ledNobody, unknownName } from '../../agent/grounding.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { saveKit } from '../../agent/kits.mjs';
import { factsOf, named, theirsOf, wrongWhy } from '../../agent/why-here.mjs';
import { kebab } from '../../engine/lib/output-names.mjs';
import { inOrder, newClaim, PLACES, whyNot } from '../../site/rules.mjs';
import { unsupportedInAppAts } from '../../web/src/lib/apply/unsupported-ats.mjs';
import { LEAVES, LEAVES_NOTES } from '../../web/src/lib/leaves.mjs';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');
const page = read('site/index.html');
const text = (html) => html.split(/<[^>]+>/).join('').replaceAll('’', "'").trim();

const demo = mkdtempSync(path.join(tmpdir(), 'callback-site-'));
after(() => rmSync(demo, { recursive: true, force: true }));
await makeDemo(demo, { pdfs: false });
const saved = (file) => readFileSync(path.join(demo, file), 'utf8');

const sheet = [...page.split('<article class="sheet"')[1].split('</article>')[0].matchAll(/<li([^>]*)>(.+?)<\/li>/g)].map(([, where, line]) => ({ where, line: text(line) }));
const buttons = (kind) => [...page.matchAll(new RegExp(`data-${kind}="([^"]+)"`, 'g'))].map(([, said]) => said);

test('without a script the twenty-four posts stand as three wishes leave them, and each one that goes has its reason', () => {
  const posts = [...page.split('<ul class="posts"')[1].split('</ul>')[0].matchAll(/<li([^>]*)>(.+)<\/li>/g)].map(([, given, row]) => ({
    ...Object.fromEntries([...given.matchAll(/data-(\w+)="([^"]+)"/g)].map(([, key, value]) => [key, value])),
    gone: /class="gone"/.test(given), why: row.match(/class="why">(.*?)</)[1],
  }));
  assert.equal(posts.length, 24);
  const home = page.match(/name="home" value="([^"]+)" checked/)[1];
  const { least, most, step, start, say } = PLACES[home];
  assert.ok(page.includes(`>${say(start)}</output> <input id="least" type="range" name="least" min="${least}" max="${most}" step="${step}" value="${start}" aria-valuetext="${say(start)}">`));
  for (const post of posts) assert.deepEqual([post.gone, post.why], [Boolean(post.why), whyNot(post, { home, remote: true, least: start }) ?? ''], JSON.stringify(post));
  assert.ok(page.includes(`<b>${posts.filter(({ gone }) => !gone).length} of 24</b>`));
  // Wherever somebody lives, there is something for them, and a post that states no pay never goes because of it.
  for (const [place, { start: usual, most: all }] of Object.entries(PLACES)) {
    const stay = (least) => posts.filter((post) => !whyNot(post, { home: place, remote: true, least }));
    assert.ok(stay(usual).length >= 5, place);
    assert.ok(stay(all).every(({ pay }) => !pay || pay >= all * PLACES[place].worth), place);
    assert.equal(posts.filter((post) => !whyNot(post, { home: place, remote: false, least: 0 })).some((post) => post.place !== place), false, place);
  }
});

test('each thing that matters most puts another job first, and each reason is one that the app would let through', () => {
  const [jobs, isNamed, posts] = [loadJobs(demo), named(demo), page.split('<ul class="posts"')[1].split('</ul>')[0]];
  const facts = { others: jobs.map(({ company }) => company), theirs: theirsOf(demo) };
  const best = [...page.split('<ol class="ranks"')[1].split('</ol>')[0].matchAll(/<li([^>]*)>(.+?)<\/li>/gs)].map(([, given, row]) => {
    const [, title, company, pay] = row.match(/<h3>(.+?) <span>(.+?), .+?, (.+?)<\/span>/);
    return { title, company, pay, dataset: Object.fromEntries([...given.matchAll(/data-(\w+)="([^"]+)"/g)].map(([, key, value]) => [key, value])), says: [...row.matchAll(/<p data-for="(\w+)"( hidden)?>(.+?)<\/p>/g)].map(([, most, hidden, line]) => ({ most, hidden: Boolean(hidden), line: text(line) })) };
  });
  const mosts = [...page.matchAll(/name="most" value="(\w+)"/g)].map(([, most]) => most);
  assert.equal(mosts.length, 4);
  const { jobs: shortlist } = JSON.parse(saved('data/shortlist.json'));
  const place = ({ company }) => shortlist.findIndex(({ id }) => id === jobs.find((job) => job.company === company).id);
  assert.deepEqual(best.map(place), best.map(place).sort((a, b) => a - b), 'without a script they stand as in the app');
  assert.deepEqual(inOrder(best, mosts[0]), best, 'and the script finds them so');
  assert.equal(new Set(mosts.map((most) => inOrder(best, most)[0])).size, mosts.length);
  for (const { title, company, pay, dataset, says } of best) {
    const post = posts.split('<li').find((row) => row.includes(company));
    assert.ok(post.includes(title) && text(post).toLowerCase().includes(pay.toLowerCase()), `${company}: the same job as above`);
    assert.equal(dataset.pay, post.match(/data-pay="(\d+)"/)?.[1], company);
    assert.deepEqual(says.map(({ most, hidden }) => [most, hidden]), mosts.map((most, at) => [most, at > 0]), company);
    const job = jobs.find((one) => one.company === company);
    for (const { line } of says) assert.equal(wrongWhy(line, factsOf(job, isNamed(job)), facts), null, `${company}: ${line}`);
  }
});

test('a line that somebody writes on the website is judged as the app judges it', () => {
  const history = saved('cv.md');
  const app = (line) => (inventedNumber({ line }, history) ? 'number' : unknownName([line], history) ? 'tool' : ledNobody([line], historyLines(history)) ? 'led' : undefined);
  const more = [...read('site/page.js').split('const told = ')[1].split('];')[0].matchAll(/'([A-Z][^']+)'/g)].map(([, line]) => line);
  const told = [...sheet.map(({ line }) => line), ...more];
  assert.equal(more.length, 2);
  for (const line of more) assert.ok(historyLines(history).some((hers) => hers.replaceAll('**', '').includes(line)), line);
  const tried = [...buttons('line').map((line) => line.replaceAll('&amp;', '&')), 'Managed a team', 'Managed 6 engineers', 'Led the reranker project', 'Headed the search team', 'Built it in 2 weeks', 'Saved $2,000,000 a year', 'Used Go and Rust daily', 'Moved it to Kubernetes', 'Runs FastAPI on Docker', 'I made coffee'];
  for (const line of tried) assert.equal(newClaim(line, told)?.kind, app(line), line);
  assert.deepEqual(buttons('line').map((line) => newClaim(line, told)?.kind), ['number', 'tool', 'led', undefined]);
  assert.equal(newClaim('Led a team of 6', told, ['led a team']), null, 'what they said is true stays');
});

test('both pages of the CV say only what the made-up engineer told, and each job finds its three proofs on its page', () => {
  const history = saved('cv.md');
  const plain = history.replaceAll('**', '');
  for (const { line } of sheet) assert.equal(inventedNumber({ line }, history) || unknownName([line], history) || ledNobody([line], historyLines(history)), null, line);
  // A line may be shorter than hers, and it may not have a word of its own.
  for (const { line } of sheet) for (const word of line.replace(/, a tool with (?=640 stars)/, ' ').match(/[a-z]{4,}|\d[\d,.]*/gi)) assert.ok(plain.toLowerCase().includes(word.toLowerCase()), `${word}: ${line}`);
  for (const job of ['search', 'papers']) {
    const here = sheet.filter(({ where }) => where.includes(` data-${job}=`));
    assert.deepEqual(here.flatMap(({ where }) => where.match(new RegExp(`data-${job}-ask="(\\d)"`))?.[1] ?? []).sort(), ['1', '2', '3'], job);
    assert.ok(here.length < sheet.length, job);
  }
});

test('each alert of her day is one that the app would show at that hour, in its words, and at the other hours it shows none', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-site-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'work', 'seen'), '');
  utimesSync(path.join(root, 'data', 'work', 'seen'), new Date('2027-01-12T18:00'), new Date('2027-01-12T18:00'));
  const at = (time) => new Date(`2027-01-13T${time}`); // a Wednesday
  saveKit('1', { company: 'Redthread Legal', title: 'Engineer', replies: [{ at: at('12:09').toISOString(), kind: 'interview', text: 'Hi Tara' }] }, root);
  saveKit('2', { company: 'Oakline Health', title: 'Engineer', interview: { on: '2027-01-13', at: '16:00', starts: at('16:00').toISOString(), round: 'recruiter' } }, root);
  const [redthread, oakline] = [{ n: '1', company: 'Redthread Legal', stage: 'applied', wrote: true }, { n: '2', company: 'Oakline Health', stage: 'interview', interview_on: '2027-01-13' }];
  const app = (time, ...applications) => toTell({ root, now: at(time), applications }).map(({ text }) => text);
  const morning = alertText({ next: { kind: 'none', title: '' }, ready: [{ company: 'Saltmarsh' }, { company: 'Hollis Voice' }] });
  const day = [...page.split('<ol class="moments"')[1].split('</ol>')[0].matchAll(/<time>(.+?)<\/time>[^]+?<p class="(alert|none)">(?:<b>Callback<\/b> )?(.+?)<\/p>/g)].map(([, time, kind, words]) => [time, kind === 'alert' ? [words] : []]);
  assert.deepEqual(day, [['7 am', app('07:00', redthread)], ['8 am', [morning]], ['12:10 pm', app('12:10', redthread, oakline)], ['3 pm', app('15:00', oakline)], ['5:30 pm', []], ['9 pm', app('21:00', redthread)]]);
  assert.match(page, new RegExp(`aria-valuetext="${day[2][0]}, ${text(page.split('<li class="now">')[1].match(/<\/time> (.+?)<\/h3>/)[1])}"`), 'the line says the same before somebody moves it');
});

test('there are as many readers for job boards as the website and the README say', () => {
  const readers = readdirSync(new URL('../../engine/providers/', import.meta.url)).filter((name) => /^[^_].*\.mjs$/.test(name)).length;
  for (const file of ['site/index.html', 'README.md']) assert.ok(readers > Number(read(file).match(/more than (\d+) readers for job boards/)[1]), file);
});

test('the window on the page is the one of live.html', () => {
  // After a change of the window: UPDATE=1 node --test tests/site-live.test.mjs tests/agent/site.test.mjs
  const window = read('site/live.html').trim();
  const now = page.replace(/(?<=<h2 class="sr" id="live-name">.+<\/h2>\n)[^]*?(?=\n {2}<\/section>\n)/, () => window);
  if (process.env.UPDATE) writeFileSync(new URL('../../site/index.html', import.meta.url), now);
  else assert.ok(page === now && page.includes(window), 'run UPDATE=1 node --test tests/site-live.test.mjs tests/agent/site.test.mjs');
  assert.match(read('site/.vercelignore'), /^live\.html$/m, 'by itself it is no page');
});

test('the list of what leaves the computer is the same in docs, on the website and in Settings', () => {
  const flat = (words) => words.replaceAll('’', "'").replaceAll('`', '');
  const [list, site] = [flat(read('docs/WHAT_LEAVES_YOUR_COMPUTER.md')), flat(page)];
  for (const [who, what] of LEAVES.map((row) => row.map(flat))) {
    assert.ok(list.includes(`| ${who} | ${what} |`), `docs: ${who}`);
    assert.ok(site.replace(/>\s+</g, '><').includes(`<dt>${who}</dt><dd>${what}</dd>`), `site: ${who}`);
  }
  for (const note of LEAVES_NOTES.map(flat)) assert.ok(list.includes(note) && site.includes(note), note);
  for (const file of ['README.md', 'CONTRIBUTING.md']) assert.ok(read(file).includes('](docs/WHAT_LEAVES_YOUR_COMPUTER.md)'), `${file} leads to the list`);
});

test('the docs say what stops on the days they are away: messages that are due are still written', () => {
  assert.match(read('docs/WHAT_IT_DOES.md'), /for more than three days, it gets no more of them ready until you are back\./);
});

test('nothing that Claude reads too is said to stay with them alone', () => {
  // The least they would take goes along when two offers are compared, and a connection when they write to that person.
  assert.doesNotMatch(read('web/src/components/you/notes.tsx'), /only you see/i);
  assert.doesNotMatch(read('web/src/components/you/network.tsx'), /only on this computer/i);
});

test('Settings names what is left after Callback is removed, as setup does', () => {
  assert.match(read('setup.mjs'), /A copy of your files is still in[^]+Claude Code stays/);
  const leave = read('web/src/components/settings/settings-screen.tsx').split('title="Leave Callback"')[1];
  assert.ok(!leave.includes('delete everything') && /Your copies and Claude Code stay\./.test(leave));
});

test('the page names the forms I fill in and the ones I may not, as the code decides it', async () => {
  const said = page.split('Whose forms can you fill in?')[1].split('</details>')[0];
  const ADDRESSES = {
    Greenhouse: 'https://boards.greenhouse.io/kite/jobs/1', Lever: 'https://jobs.lever.co/kite/1', Ashby: 'https://jobs.ashbyhq.com/kite/1',
    Workday: 'https://kite.wd1.myworkdayjobs.com/jobs/job/1', iCIMS: 'https://careers-kite.icims.com/jobs/1/job', UKG: 'https://recruiting.ultipro.com/KITE/JobBoard/1',
    SmartRecruiters: 'https://jobs.smartrecruiters.com/kite/1', BambooHR: 'https://kite.bamboohr.com/careers/1', Amazon: 'https://www.amazon.jobs/en/jobs/1', Apple: 'https://jobs.apple.com/en-us/details/1', Meta: 'https://www.metacareers.com/jobs/1',
  };
  const [mine, theirs] = said.split(' Not Workday');
  for (const [name, url] of Object.entries(ADDRESSES)) {
    const hit = await unsupportedInAppAts(url, { handoffHosts: [] });
    assert.equal(hit?.label, mine.includes(name) ? undefined : name, name);
    assert.ok(mine.includes(name) || ` Not Workday${theirs}`.includes(name), name);
  }
});

test('the files it shows on their computer have the names that the app gives them', () => {
  const [cv, tracker, pdf, stories, ...more] = [...page.split('class="files"')[1].split('</ul>')[0].matchAll(/<li>(.+?)<\/li>/g)].map(([, name]) => name);
  assert.deepEqual([cv, tracker, stories, more.length], ['cv.md', 'data/applications.md', 'interview-prep/story-bank.md', 0]);
  const contract = read('docs/DATA_CONTRACT.md');
  for (const name of ['`cv.md`', '`data/applications.md`', '`interview-prep/*`', '`story-bank.md`', '`output/*`']) assert.ok(contract.includes(name), name);
  assert.match(pdf, new RegExp(`^output/\\d{3}-${kebab('Quillstack')}-cv-${kebab('Tara Quill')}-\\d{4}-\\d\\d-\\d\\d\\.pdf$`));
});

test('the page says that a post looks fake, never that it is', () => {
  assert.doesNotMatch(page, /\b(?:is|are) (?:a )?fake\b/i);
});

test('every line to install is the one in the README and in docs/INSTALL.md', () => {
  const install = read('docs/INSTALL.md');
  const [unix, windows] = ['bash', 'powershell'].map((kind) => read('README.md').split(`\`\`\`${kind}\n`)[1].split('\n')[0]);
  for (const line of [unix, windows]) assert.ok(install.includes(`\n${line}\n`), line);
  const lines = [...page.matchAll(/<code>(.+?)<\/code>/g)].map(([, line]) => text(line));
  assert.deepEqual(lines.slice(0, 6), [unix, windows, unix, windows, unix, windows], 'for a computer, folded on a phone, and at the end');
  assert.equal(lines.length, 10);
  for (const line of lines.slice(6)) assert.ok(install.includes(`\`${line}\``), line);
  const [, most] = install.match(/each under (\d+) lines/); // whoever opens the script counts
  for (const script of ['install.sh', 'install.ps1']) assert.ok(read(script).trimEnd().split('\n').length < Number(most), script);
});

test('every file the website and the pages for a visitor show is there, and so is every part they link to', () => {
  for (const html of [page, read('site/404.html')]) {
    for (const [, kind, value] of html.matchAll(/(src|srcset|href|poster)="((?!https?:|mailto:|\/"|#)[^"]+)"/g)) {
      for (const file of kind === 'srcset' ? value.split(', ').map((one) => one.split(' ')[0]) : [value]) assert.ok(existsSync(new URL(`../../site/${file}`, import.meta.url)), file);
    }
  }
  const parts = (file) => [...read(file).matchAll(/^#+ (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\p{L}\d\s_-]/gu, '').replaceAll(' ', '-')); // as GitHub names them
  const ours = 'https://github.com/getcallback/callback/blob/main/';
  for (const from of ['README.md', 'CONTRIBUTING.md', '.github/SECURITY.md', 'docs/INSTALL.md', 'docs/WHAT_IT_DOES.md', 'docs/WHAT_LEAVES_YOUR_COMPUTER.md', 'site/index.html']) {
    for (const [, a, b, c] of read(from).matchAll(/(?:src|srcset)="([^"]+)"|\]\((?!https?:)([^)]+)\)|href="(https:\/\/github\.com\/getcallback\/callback\/blob\/main\/[^"]+)"/g)) {
      if (a && from.startsWith('site')) continue; // the site has its own folder, and is looked at above
      const [file, part] = (c ? c.slice(ours.length) : path.posix.join(path.posix.dirname(from), a ?? b)).split('#');
      const there = !a && b?.startsWith('#') ? from : file;
      assert.ok(existsSync(new URL(`../../${there}`, import.meta.url)), `${from}: ${there}`);
      if (part) assert.ok(parts(there).includes(part), `${from}: ${there}#${part}`);
    }
  }
  assert.equal(read('site/icon.svg'), read('web/src/app/icon.svg'));
});

test('every class that has a look in style.css is on the page or set by its script', () => {
  const named = read('site/style.css').replace(/\/\*[^]*?\*\/|"[^"]*"|url\([^)]*\)/g, '').matchAll(/\.([a-z][\w-]*)/g);
  const there = `${[...page.matchAll(/class="([^"]*)"/g)].map(([, names]) => names).join(' ')} ${read('site/page.js')}`;
  assert.deepEqual([...new Set([...named].map(([, name]) => name))].filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(there)), []);
});

test('every picture on the website has its size, so nothing jumps, and a chat can show the one for the link', () => {
  for (const [tag] of page.matchAll(/<img [^>]+>/g)) assert.match(tag, / width="\d+" height="\d+"/, tag);
  const card = readFileSync(new URL('../../site/img/share.png', import.meta.url));
  assert.deepEqual(['width', 'height'].map((side) => Number(page.match(new RegExp(`og:image:${side}" content="(\\d+)"`))[1])), [card.readUInt32BE(16), card.readUInt32BE(20)]);
  assert.ok(card.length < 300_000, 'some chats show no picture that is larger');
});

test('the website speaks as Callback does: no contraction, no long dash, and only one name', () => {
  const words = text(page.split('<body>')[1].replace(/ – (?=Now|\w{3} \d{4})/g, ' ')); // the dates on the paper are written as a CV writes them
  assert.doesNotMatch(words, /\b\w+n't\b|\b(?:I|you|we|they)'(?:m|re|ve|ll|d)\b|\b(?:it|that|there|what|here)'s\b|[—–]/i);
  // Whoever holds the copyright is named nowhere without a link to their own page, which LICENSE has too.
  const [, owner, home] = read('LICENSE').match(/^Copyright \(c\) \d{4} (.+?)(?: \((https:.+)\))?$/m);
  for (const file of ['site/index.html', 'README.md', 'package.json']) for (const line of read(file).split('\n')) if (line.includes(owner)) assert.ok(home && line.includes(home), `${file}: ${line}`);
  assert.doesNotMatch(page.replaceAll('tara@example.com', ''), /[\w.]+@[\w.]+\.\w+|mailto:(?!\?)|tel:/);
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
