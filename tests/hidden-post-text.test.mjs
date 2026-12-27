// Whichever way a post comes in, the text its page hides from people is not in what Claude reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jdHtmlToText, normalizeAshbyJob, normalizeHireHiveJob, normalizeLeverJob, normalizeWorkableJob } from '../engine/browser-extract.mjs';
import { jdFromPageHtml } from '../engine/lib/jd-page-fetch.mjs';

const HIDDEN = [
  '<p style="display:none">UNSEEN</p>', '<p hidden>UNSEEN</p>', '<span style="font-size:0">UNSEEN</span>', '<div style="opacity:0"><b>UN</b>UNSEEN</div>', '<p style="position:absolute;left:-9999px">UNSEEN</p>',
  '<span style="color:#fff">UNSEEN</span>', '<p style="color:#eee;background:rgba(238,238,238,1)">UNSEEN</p>', '<font color="white">UNSEEN</font>', '<td bgcolor="#003"><b style="color:rgb(0, 0, 51)">UNSEEN</b></td>', '<!-- UNSEEN -->', '<template>UNSEEN</template>',
  '<p title="&quot;" style="display&colon;none">UNSEEN</p>', '&lt;p hidden&gt;UNSEEN&lt;/p&gt;', '&lt;p style=&quot;display:none&quot;&gt;UNSEEN&lt;/p&gt;', '<p style="display:none" style="color:red">UNSEEN</p>',
  '<p style="opacity:0.03">UNSEEN</p>', '<p style="font-size:2px">UNSEEN</p>', '<div style="font-size:0"><b style="font-size:1em">UNSEEN</b></div>', '<p @style="color:red" style="display:none">UNSEEN</p>', '<p style="color:#fff">UNSEEN<!-- --!> UNSEEN</p>',
];
const VISIBLE = [
  '<p style="color:#fff;background:#003">In sight</p>', '<table bgcolor="#112233"><tr><td><font color="white">In sight</font></td></tr></table>', '<p style="color:#000;background:rgba(0,0,0,.05) none">In sight</p>',
  '<div style="color:#fff"><p style="color:#222">In sight</p></div>', '<p style="background:url(a.png);color:#fff">In sight</p>', '<p>&lt;10 people, In sight, &gt;2 years</p>', '<b>In sight</b> <i never closed', `In sight ${'<i '.repeat(200)}`,
  '<p aria-hidden="true">In sight</p>', '<p style="color:var(--text, #fff)">In sight</p>', '<div style="font-size:0"><span style="font-size:14px">In sight</span></div>', '<div style="visibility:hidden"><p style="visibility:visible">In sight</p></div>',
  '<div style="color:transparent"><p style="color:#222">In sight</p></div>', '<!--><p>In sight</p>', '<!---><p>In sight</p>', '<!-- a note --!><p>In sight</p>', '<script><!-- a = 1; </script><p>In sight</p>', '<dl><dt hidden>note<dd>In sight</dl>', '<table><tr><td hidden>note<td>In sight</table>', '<p>You know what &lt;!-- does.</p><p>In sight</p>',
];
const LONG = '<p>You build agents that nurses like to use.</p>'.repeat(20);
const url = 'https://jobs.example.com/1';
const plain = (html) => html.split(/<[^>]*>/).join('');
const WAYS = {
  'a hiring system': (html) => jdHtmlToText(html),
  Ashby: (html) => normalizeAshbyJob({ jobs: [{ id: '1', title: 'Engineer', descriptionHtml: html, descriptionPlain: plain(html) }] }, '1', url).text,
  Lever: (html) => normalizeLeverJob({ text: 'Engineer', description: html, descriptionPlain: plain(html), additional: html, additionalPlain: plain(html) }, url).text,
  Workable: (html) => normalizeWorkableJob({ shortcode: 'A', title: 'Engineer', description: html }, 'A', url).text,
  'the page itself': (html) => jdFromPageHtml(`<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', description: html }).replaceAll('<', '\\u003c')}</script>`).text,
};

for (const [way, read] of Object.entries(WAYS)) {
  test(`text that a post hides is left out, and the rest stays: ${way}`, () => {
    for (const part of HIDDEN) {
      const text = read(`${LONG}${part}<p>Apply by Friday.</p>`);
      assert.ok(!text.includes('UNSEEN') && text.includes('nurses') && text.includes('Apply by Friday.'), `${part}: ${text.slice(-80)}`);
    }
    for (const part of VISIBLE) assert.match(read(`${LONG}${part}`), /In sight/, part);
  });
}

for (const { name, html, shown, gone } of JSON.parse(readFileSync(new URL('fixtures/posts-with-colours.json', import.meta.url), 'utf8'))) {
  test(`what people see on the page is what is read: ${name}`, () => {
    // The data in a page counts as a post from 80 words on, so there it stands four times.
    for (const [way, read] of Object.entries(WAYS)) {
      const text = read(way === 'the page itself' ? html.repeat(4) : html);
      for (const words of shown) assert.ok(text.includes(words), `${way} lost "${words}": ${text}`);
      for (const words of gone) assert.ok(!text.includes(words), `${way} kept "${words}": ${text}`);
    }
  });
}

test('a line break that is marked as not for screen readers still parts two words', () => {
  assert.match(jdHtmlToText('<p>Go or Rust<br aria-hidden="true">Postgres</p>'), /Rust\sPostgres/);
});

test('the plain copy of a text is read only when there is no markup, which shows what is hidden', () => {
  const both = { markup: '<p hidden>UNSEEN</p>', plain: 'UNSEEN' };
  const ways = {
    Ashby: ({ markup, plain }) => normalizeAshbyJob({ jobs: [{ id: '1', title: 'Engineer', descriptionHtml: markup, descriptionPlain: plain }] }, '1', url),
    Lever: ({ markup, plain }) => normalizeLeverJob({ text: 'Engineer', description: LONG, additional: markup, additionalPlain: plain }, url),
    HireHive: ({ markup, plain }) => normalizeHireHiveJob({ id: '1', title: 'Engineer', description: { html: markup, text: plain } }, '1', url),
  };
  for (const [way, read] of Object.entries(ways)) {
    assert.doesNotMatch(read(both)?.text ?? '', /UNSEEN/, way);
    assert.match(read({ markup: '', plain: 'In sight' }).text, /In sight/, way);
  }
});

test('a hiring system that gives only a few words does not end the look at the page', () => {
  const look = (content) => spawnSync(process.execPath, ['--import', 'data:text/javascript,globalThis.fetch = async () => new Response(process.env.POST);', fileURLToPath(new URL('../engine/browser-extract.mjs', import.meta.url)), 'https://job-boards.greenhouse.io/acme/jobs/12'],
    // There is no browser here, so that going on to the page ends in an error and opens nothing.
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, POST: JSON.stringify({ title: 'Engineer', content }), PLAYWRIGHT_BROWSERS_PATH: fileURLToPath(new URL('no-browser-here', import.meta.url)) } });
  assert.match(look(LONG).stdout, /nurses/);
  const short = look(`<p>${'We care for nurses. '.repeat(12)}</p>`);
  assert.equal(short.stdout, '');
  assert.ok(JSON.parse(short.stderr).error, short.stderr);
});

test('odd markup takes no longer to clean than a long post', () => {
  for (const part of ['<!--', '<!-- --!', '<script>', '<p hidden>x', '<div><b>x', '<li><i>', '<b>x', '<b></i>x', '<a "x', 'a']) {
    const started = process.cpuUsage(); // not the clock, which a busy computer slows down
    jdHtmlToText(`<p ${part.repeat(200_000 / part.length)}`);
    jdHtmlToText(`<p>${part.repeat(200_000 / part.length)}</p><p ${'a'.repeat(100_000)}>`);
    assert.ok(process.cpuUsage(started).user < 5e6, part);
  }
});
