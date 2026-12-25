// Regression guards for URL scheme validation, lone-surrogate encoding safety,
// and explicit redirect:'error' across providers.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProviders — URL protocol, surrogate encoding, and redirect guards');

const load = (f) => import(pathToFileURL(join(ROOT, 'engine', 'providers', f)).href);

try {
  // local-parser: rejects javascript:/data:/file: URLs and non-string field coercion
  const { normalizeParserJob } = await load('local-parser.mjs');
  const lpEntry = { name: 'Acme', careers_url: 'https://acme.example/jobs' };
  for (const evilUrl of ['javascript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', { href: 'https://acme.example/j' }]) {
    const out = normalizeParserJob({ title: 'Eng', url: evilUrl }, lpEntry);
    if (out === null) pass(`local-parser rejects unsafe url ${JSON.stringify(evilUrl)}`);
    else fail(`local-parser accepted unsafe url ${JSON.stringify(evilUrl)}: ${JSON.stringify(out)}`);
  }
  const objCompany = normalizeParserJob({ title: 'Eng', url: '/jobs/1', company: { toString: null } }, lpEntry);
  if (objCompany?.url === 'https://acme.example/jobs/1' && objCompany.company === 'Acme') {
    pass('local-parser resolves safe relative URL and ignores non-string company objects');
  } else {
    fail(`local-parser safe/company coercion unexpected: ${JSON.stringify(objCompany)}`);
  }

  // hackernews: survives lone UTF-16 surrogates in comment id/objectID
  const hn = (await load('hackernews.mjs')).default;
  const hnJobs = await hn.fetch({ name: 'HN' }, {
    fetchJson: async (url) => {
      if (url.includes('search_by_date')) {
        return { hits: [{ objectID: '42000', title: 'Ask HN: Who is hiring? (Dec 2026)' }] };
      }
      return {
        children: [
          { id: 'bad-\uD800-id', text: 'Acme | Staff Eng | Remote' },
          { id: { toString: null }, text: 'Beta | ML Eng | NYC' },
          { id: 'bad-\uD800-id', objectID: '77001', text: 'Delta | SRE | Remote' },
          { text: 'Epsilon | QA | Remote' },
          { id: Number.NaN, text: 'Zeta | Data | Remote | https://zeta.example/jobs/9' },
          { id: '99901', text: 'Gamma | Platform Eng | Remote | https://gamma.example/jobs/1' },
        ],
      };
    },
  });
  if (
    // Linkless rows with only unusable ids are skipped; a usable objectID backs up a bad id;
    // a genuinely absent id keeps the thread-URL fallback; an in-text link survives a bad id.
    hnJobs.length === 4
    && hnJobs[0].url === 'https://news.ycombinator.com/item?id=77001'
    && hnJobs[1].url === 'https://news.ycombinator.com/item?id=42000'
    && hnJobs[2].url === 'https://zeta.example/jobs/9'
    && hnJobs[3].url === 'https://gamma.example/jobs/1'
  ) {
    pass('hackernews.fetch survives lone-surrogate and non-string comment ids without aborting thread');
  } else {
    fail(`hackernews.fetch unexpected jobs: ${JSON.stringify(hnJobs)}`);
  }

  // softgarden: passes explicit redirect:'error' on ctx.fetchText
  const sg = (await load('softgarden.mjs')).default;
  let sgOpts = null;
  await sg.fetch({ name: 'Soft', careers_url: 'https://acme.softgarden.io/de/widgets/jobs' }, {
    fetchText: async (_url, opts) => {
      sgOpts = opts;
      return '<html></html>';
    },
  });
  if (sgOpts?.redirect === 'error') {
    pass('softgarden.fetch passes redirect:"error"');
  } else {
    fail(`softgarden.fetch redirect option was ${JSON.stringify(sgOpts?.redirect)}`);
  }
} catch (err) {
  fail(`url-protocol-and-surrogate-guards crashed: ${err.message}`);
}
