// Whichever way a post comes in, the text its page hides from people is not in what Claude reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { jdHtmlToText, normalizeAshbyJob, normalizeLeverJob, normalizeWorkableJob } from '../engine/browser-extract.mjs';
import { jdFromPageHtml } from '../engine/lib/jd-page-fetch.mjs';

const HIDDEN = [
  '<p style="display:none">UNSEEN</p>', '<p hidden>UNSEEN</p>', '<span style="font-size:0">UNSEEN</span>', '<div style="opacity:0"><b>UN</b>UNSEEN</div>', '<p style="position:absolute;left:-9999px">UNSEEN</p>',
  '<span style="color:#fff">UNSEEN</span>', '<p style="color:#eee;background:rgba(238,238,238,1)">UNSEEN</p>', '<font color="white">UNSEEN</font>', '<td bgcolor="#003"><b style="color:rgb(0, 0, 51)">UNSEEN</b></td>', '<!-- UNSEEN -->', '<template>UNSEEN</template>',
  '<p title="&quot;" style="display&colon;none">UNSEEN</p>', '&lt;p hidden&gt;UNSEEN&lt;/p&gt;', '&lt;p style=&quot;display:none&quot;&gt;UNSEEN&lt;/p&gt;', '<p style="display:none" style="color:red">UNSEEN</p>',
];
const VISIBLE = [
  '<p style="color:#fff;background:#003">In sight</p>', '<table bgcolor="#112233"><tr><td><font color="white">In sight</font></td></tr></table>', '<p style="color:#000;background:rgba(0,0,0,.05) none">In sight</p>',
  '<div style="color:#fff"><p style="color:#222">In sight</p></div>', '<p style="background:url(a.png);color:#fff">In sight</p>', '<p>&lt;10 people, In sight, &gt;2 years</p>', '<b>In sight</b> <i never closed', `In sight ${'<i '.repeat(200)}`,
];
const LONG = '<p>You build agents that nurses like to use.</p>'.repeat(20);
const url = 'https://jobs.example.com/1';
const WAYS = {
  'a hiring system': (html) => jdHtmlToText(html),
  Ashby: (html) => normalizeAshbyJob({ jobs: [{ id: '1', title: 'Engineer', descriptionHtml: html, descriptionPlain: html.replace(/<[^>]*>/g, '') }] }, '1', url).text,
  Lever: (html) => normalizeLeverJob({ text: 'Engineer', description: html, descriptionPlain: html.replace(/<[^>]*>/g, ''), additional: html, additionalPlain: html.replace(/<[^>]*>/g, '') }, url).text,
  Workable: (html) => normalizeWorkableJob({ shortcode: 'A', title: 'Engineer', description: html }, 'A', url).text,
  'the page itself': (html) => jdFromPageHtml(`<script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'Engineer', description: html })}</script>`).text,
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

test('odd markup takes no longer to clean than a long post', () => {
  for (const part of ['<!--', '<script>', '<b>x', '<b></i>x', '<a "x', 'a']) {
    const started = process.cpuUsage(); // not the clock, which a busy computer slows down
    jdHtmlToText(`<p ${part.repeat(200_000 / part.length)}`);
    jdHtmlToText(`<p>${part.repeat(200_000 / part.length)}</p><p ${'a'.repeat(100_000)}>`);
    assert.ok(process.cpuUsage(started).user < 5e6, part);
  }
});
