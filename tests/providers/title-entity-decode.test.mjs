// tests/providers/title-entity-decode.test.mjs: titles are decoded before title_filter, or "R&amp;D"
// misses the keyword "r&d" and the job is silently lost.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

const load = (f) => import(pathToFileURL(join(ROOT, `engine/providers/${f}`)).href);

console.log('\nProviders — title entity decoding');
try {
  const { buildTitleFilter } = await load('../title-keywords.mjs');

  const keepsRnD = buildTitleFilter({ positive: ['r&d'], negative: [] });
  const vetoesSales = buildTitleFilter({ positive: [], negative: ['sales & marketing'] });

  const check = (name, title) => {
    if (title === 'R&D Engineer') pass(`${name} decodes &amp; in the title`);
    else fail(`${name} title is ${JSON.stringify(title)}, want "R&D Engineer"`);
    if (keepsRnD(title)) pass(`${name} title survives a positive "r&d" filter`);
    else fail(`${name} title ${JSON.stringify(title)} was dropped by positive "r&d"`);
  };

  {
    const { parseRequisitions } = await load('csod.mjs');
    const json = { data: { totalCount: 1, requisitions: [
      { requisitionId: 8410, postingEffectiveDate: '7/3/2026', displayJobTitle: 'R&amp;D Engineer', locations: [{ city: 'Bremen', country: 'DE' }] },
    ] } };
    const reqs = parseRequisitions(json, { origin: 'https://career-ohb.csod.com', siteId: 4, corpName: 'career-ohb' });
    check('csod', reqs[0].title);
  }

  {
    const { parseRefineSearch, jobLocation } = await load('phenom.mjs');
    const json = { refineSearch: { status: 200, totalHits: 1, data: { jobs: [
      { jobId: '98098', title: 'R&amp;D Engineer', location: 'M&#252;nchen', postedDate: '2026-05-07T18:25:30.000+0000' },
    ] } } };
    const { rows } = parseRefineSearch(json, { origin: 'https://careers.exampleco.com', urlPrefix: 'global/en' });
    check('phenom', rows[0].title);
    const loc = jobLocation({ location: 'M&#252;nchen' });
    if (loc === 'München') pass('phenom decodes a numeric entity in the location');
    else fail(`phenom location is ${JSON.stringify(loc)}, want "München"`);
  }

  // An undecoded title would get past the user's veto.
  if (vetoesSales('Sales & Marketing Lead') === false && vetoesSales('Sales &amp; Marketing Lead') === true) {
    pass('an UNDECODED title bypasses a negative filter (why decoding is a filter fix)');
  } else {
    fail('negative-filter premise no longer holds — buildTitleFilter changed?');
  }

  // hackernews: the local map decoded &#39; but no other numeric entity
  {
    const hn = await load('hackernews.mjs');
    const out = hn.parseHnComment(
      '<p>Acme GmbH | Softwareentwickler &#8211; R&amp;D | M&#252;nchen | https://acme.example/jobs</p>',
      'https://news.ycombinator.com/item?id=1',
    );
    if (out && out.title.includes('–') && out.title.includes('R&D')) {
      pass('hackernews decodes numeric entities its local 7-form map missed');
    } else {
      fail(`hackernews title is ${JSON.stringify(out && out.title)}`);
    }
    if (out && out.location === 'München') pass('hackernews decodes &#252; in the location');
    else fail(`hackernews location is ${JSON.stringify(out && out.location)}, want "München"`);
  }
} catch (err) {
  fail(`title entity decode suite threw: ${err.message}`);
}
