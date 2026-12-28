import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('Portal slug validator');

try {
  const { deriveSlugCandidates, parseAtsSlug, verifyCompanies, classifyFetchError, boardIdentityMatches, boardTitleOwner } =
    await import(pathToFileURL(join(ROOT, 'engine/verify-portals.mjs')).href);

  const slugs = deriveSlugCandidates('Acme Corp!');
  const baseSlugs = ['acmecorp', 'acme-corp', 'acme_corp', 'acme'];
  if (baseSlugs.every((s) => slugs.includes(s)) && slugs.includes('acmecorpai') && slugs.includes('acmecorp.tech')) {
    pass('verify-portals derives slug candidates from a company name');
  } else {
    fail(`verify-portals slug candidates wrong: ${JSON.stringify(slugs)}`);
  }

  if (deriveSlugCandidates('Deepset').includes('deepsetai')) {
    pass('verify-portals derives common slug suffixes (e.g. deepsetai)');
  } else {
    fail('verify-portals missing deepsetai suffix for Deepset');
  }

  // An accented letter must fold, not split the name ("Telefónica" is the slug telefonica).
  const accented = [
    ['Telefónica', 'telefonica'],
    ['Société Générale', 'societegenerale'],
    ['Nestlé', 'nestle'],
    ['Ørsted', 'orsted'],   // ø does not decompose under NFD
    ['Æon', 'aeon'],        // æ expands to two letters
    // Letters NFD does not decompose.
    ['Işık', 'isik'],       // Turkish dotless ı
    ['Ħamrun', 'hamrun'],   // Maltese ħ
    ['Ŧorne', 'torne'],     // ŧ
    ['Ŋaro', 'ngaro'],      // ŋ romanises as "ng", not "n"
  ];
  const missedFold = accented.filter(([name, want]) => !deriveSlugCandidates(name).includes(want));
  if (missedFold.length === 0) {
    pass('verify-portals ASCII-folds accented names to the slug the board actually uses');
  } else {
    fail(`verify-portals slug fold missed: ${missedFold.map(([n, w]) => `${n}->${w}`).join(', ')}`);
  }

  // Or returning a constant would pass.
  if (!deriveSlugCandidates('Telefónica').includes('vodafone') && deriveSlugCandidates('Société Générale').includes('societe')) {
    pass('verify-portals fold keeps distinct names distinct and preserves the first-word candidate');
  } else {
    fail('verify-portals fold collapsed distinct names or lost the first-word candidate');
  }

  if (deriveSlugCandidates('楽天').length === 0 && deriveSlugCandidates('Сбербанк').length === 0) {
    pass('verify-portals derives no slug from a name with no Latin content');
  } else {
    fail('verify-portals derived an ASCII slug from a non-Latin name');
  }

  // A suffix on the bare first word names a different company ("Nimbus AI"), and suggestions
  // are written into portals.yml unreviewed. The bare first word stays: boards are often
  // just the brand.
  const repairSet = deriveSlugCandidates('Nimbus Data');
  const coined = ['nimbusai', 'nimbustech', 'nimbusio', 'nimbushq', 'nimbuslabs', 'nimbus.tech', 'nimbus.io'];
  const ownName = ['nimbusdata', 'nimbus-data', 'nimbus_data', 'nimbus', 'nimbusdataai', 'nimbusdata.io'];
  if (coined.every((s) => !repairSet.includes(s)) && ownName.every((s) => repairSet.includes(s))) {
    pass('verify-portals derives no slug from the first word and a suffix');
  } else {
    fail(`verify-portals slug set wrong: ${JSON.stringify(repairSet)}`);
  }

  // The only live board is another employer's: it must stay unresolved.
  const wrongEmployerBoard = 'https://boards-api.greenhouse.io/v1/boards/nimbusai/jobs';
  const nimbusFetch = async (url) => {
    if (url === wrongEmployerBoard) return { jobs: [{ id: 7788, title: 'VP Marketing' }] };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [nimbus] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: nimbusFetch },
  );
  if (nimbus.status === 'missing' && !nimbus.suggested) {
    pass('verify-portals does not suggest a board matched only by a truncation of the name');
  } else {
    fail(`verify-portals adopted another employer's board: ${JSON.stringify(nimbus.suggested)}`);
  }

  // The bare first word is still probed, so the board's owner name decides (Greenhouse
  // publishes it at /v1/boards/{slug}).
  const bareOwnerUrl = 'https://boards-api.greenhouse.io/v1/boards/nimbus';
  const bareFetch = async (url) => {
    if (url === `${bareOwnerUrl}/jobs`) return { jobs: [{ id: 991, title: 'VP Marketing' }] };
    if (url === bareOwnerUrl) return { name: 'Nimbus AI', content: '' };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [bare] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: bareFetch },
  );
  // `rejectedAlternate` only reports: no ats/slug that fix-slugs could write.
  if (bare.status === 'missing' && !bare.suggested?.ats && !bare.suggested?.slug
      && bare.suggested?.rejectedAlternate?.ownerReason === 'owner-mismatch') {
    pass('verify-portals refuses a live board whose Greenhouse owner is a different company');
  } else {
    fail(`verify-portals adopted a mismatched owner: ${JSON.stringify(bare.suggested)}`);
  }

  const stripeOwnerUrl = 'https://boards-api.greenhouse.io/v1/boards/stripe';
  const stripeFetch = async (url) => {
    if (url === `${stripeOwnerUrl}/jobs`) return { jobs: [{ id: 12, title: 'Engineer' }] };
    if (url === stripeOwnerUrl) return { name: 'Stripe', content: '' };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [stripeCo] = await verifyCompanies(
    [{ name: 'Stripe Inc', careers_url: 'https://job-boards.greenhouse.io/stripe-inc' }],
    { fetchJson: stripeFetch },
  );
  if (stripeCo.suggested?.ats === 'greenhouse' && stripeCo.suggested?.slug === 'stripe') {
    pass('verify-portals still adopts a brand-only board when the owner matches');
  } else {
    fail(`verify-portals lost the legitimate brand repair: ${JSON.stringify(stripeCo.suggested)}`);
  }

  // Canonical equality, not prefix or substring: Mercury and Mercury Systems are two
  // employers. Only a leading article or a trailing legal form may be dropped.
  const identityCases = [
    ['Stripe Inc', 'Stripe', true],           // trailing legal designator
    ['Acme', 'Acme Corp', true],              // designator on the other side
    ['Acme S.A.', 'Acme', true],              // punctuated designator
    ['The Trade Desk', 'Trade Desk', true],   // leading article
    ['The Walt Disney Company', 'Walt Disney', true],
    ['Hims & Hers', 'Hims and Hers', true],   // spaced ampersand reads as a word
    ['AT&T', 'ATT', true],                    // unspaced ampersand is punctuation
    ['Café Corp', 'Cafe', true],              // accents fold
    ['Mercury', 'Mercury Systems', false],    // real, different employer
    ['Scale', 'Scale AI', false],
    ['Northrop', 'Northrop Grumman', false],
    ['Nimbus Data', 'Nimbus', false],         // prefix only: send it to --add
    ['Nimbus Data', 'Nimbus AI', false],
    ['Apex', 'Apexon', false],                // substring, not a token
    ['Nimbus Data', '', false],
    ['', 'Nimbus', false],
  ];
  const identityBad = identityCases.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (identityBad.length === 0) {
    pass('verify-portals boardIdentityMatches requires canonical equality, not a token prefix');
  } else {
    fail(`verify-portals boardIdentityMatches wrong on: ${JSON.stringify(identityBad)}`);
  }

  // The '&' rule must run before the fold: only the raw string tells 'Hims & Hers' (a word)
  // from 'AT&T' (punctuation). Each pair pins one direction.
  const ampersandOrder = [
    ['Hims & Hers', 'Hims and Hers', true],   // spaced '&' became the word 'and'
    ['Hims & Hers', 'Hims Hers', false],      // ...and it is really there, not dropped
    ['AT&T', 'ATT', true],                    // unspaced '&' was deleted, not spaced out
    ['AT&T', 'AT T', false],                  // ...so it must not read as two tokens
  ];
  const ampersandBad = ampersandOrder.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (ampersandBad.length === 0) {
    pass('verify-portals handles the ampersand before folding, so spaced and unspaced stay distinct');
  } else {
    fail(`verify-portals ampersand-before-fold ordering broken on: ${JSON.stringify(ampersandBad)}`);
  }

  const nonDecomposing = [
    ['Işık Holding', 'Isik Holding', true],        // Turkish dotless ı
    ['Møller Group', 'Moller Group', true],        // ø
    ['Großmann AG', 'Grossmann', true],            // ß expands to two letters
    ['Đại Việt Corp', 'Dai Viet', true],           // đ, plus marks that do decompose
    ['Møller Group', 'Miller Group', false],       // folding must not merge employers
  ];
  const nonDecomposingBad = nonDecomposing.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (nonDecomposingBad.length === 0) {
    pass('verify-portals inherits the non-decomposing Latin fold (ı, ø, ß, đ) from asciiFold');
  } else {
    fail(`verify-portals non-decomposing fold wrong on: ${JSON.stringify(nonDecomposingBad)}`);
  }

  // Lever and Ashby name the board owner only in the page title.
  const leverJson = async (url) => {
    if (url === 'https://api.lever.co/v0/postings/nimbus') return [{ id: 1 }];
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const leverText = async (url) => {
    if (url === 'https://jobs.lever.co/nimbus') return '<title>Nimbus AI jobs</title>';
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [leverMismatch] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: leverJson, fetchText: leverText },
  );
  if (leverMismatch.status === 'missing' && !leverMismatch.suggested?.ats
      && !leverMismatch.suggested?.slug
      && leverMismatch.suggested?.rejectedAlternate?.ownerReason === 'owner-mismatch') {
    pass('verify-portals refuses a Lever board whose page title names a different company');
  } else {
    fail(`verify-portals adopted a mismatched Lever owner: ${JSON.stringify(leverMismatch.suggested)}`);
  }

  // Lever titles the board with the bare name, Ashby appends "Jobs".
  if (
    boardTitleOwner('<title>deepset Jobs</title>') === 'deepset' &&
    boardTitleOwner('<title>Diabolocom</title>') === 'Diabolocom' &&
    boardTitleOwner('<title>  Lever Demo 2 jobs </title>') === 'Lever Demo 2' &&
    boardTitleOwner('<html><body>no title</body></html>') === null
  ) {
    pass('verify-portals boardTitleOwner reads the owner out of a board page title');
  } else {
    fail('verify-portals boardTitleOwner mis-parsed a board page title');
  }

  if (
    classifyFetchError({ status: 404 }) === 'slug_gone' &&
    classifyFetchError({ name: 'AbortError' }) === 'network' &&
    classifyFetchError({ status: 503 }) === 'server'
  ) {
    pass('verify-portals classifies fetch errors by kind');
  } else {
    fail('verify-portals classifyFetchError misclassified HTTP errors');
  }

  if (
    parseAtsSlug('https://job-boards.greenhouse.io/acme')?.ats === 'greenhouse' &&
    parseAtsSlug('https://jobs.ashbyhq.com/acme')?.ats === 'ashby' &&
    parseAtsSlug('https://api.lever.co/v0/postings/acme')?.slug === 'acme' &&
    parseAtsSlug('https://openai.com/careers') === null
  ) {
    pass('verify-portals recognizes ATS slugs and skips branded URLs');
  } else {
    fail('verify-portals parseAtsSlug misclassified an ATS or branded URL');
  }

  const leverSlug = parseAtsSlug('https://jobs.lever.co/acme');
  if (leverSlug?.ats === 'lever' && leverSlug?.slug === 'acme' && !leverSlug?.eu) {
    pass('verify-portals parseAtsSlug extracts lever slug from jobs.lever.co URL');
  } else {
    fail(`verify-portals parseAtsSlug lever: ${JSON.stringify(leverSlug)}`);
  }

  const leverEuSlug = parseAtsSlug('https://jobs.eu.lever.co/acme-eu');
  if (leverEuSlug?.ats === 'lever' && leverEuSlug?.slug === 'acme-eu' && leverEuSlug?.eu === true) {
    pass('verify-portals parseAtsSlug extracts lever-eu slug and sets eu:true from jobs.eu.lever.co URL');
  } else {
    fail(`verify-portals parseAtsSlug lever-eu: ${JSON.stringify(leverEuSlug)}`);
  }

  const mockFetch = async (url) => {
    if (url.includes('/boards/live/jobs')) return { jobs: [{}, {}] };
    if (url.includes('/boards/empty/jobs')) return { jobs: [] };
    if (url.includes('/posting-api/job-board/deepsetai')) return { jobs: [{}] };
    if (url.includes('api.lever.co/v0/postings/acme-lv')) return [{}];
    if (url.includes('api.eu.lever.co/v0/postings/acme-eu')) return [{}, {}, {}];
    if (url === 'https://api.eu.lever.co/v0/postings/diabolocom') return [{}, {}];
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  // Injected so the suite never reaches the network.
  const mockFetchText = async (url) => {
    if (url === 'https://jobs.ashbyhq.com/deepsetai') return '<title>deepset Jobs</title>';
    if (url === 'https://jobs.eu.lever.co/diabolocom') return '<title>Diabolocom</title>';
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const results = await verifyCompanies([
    { name: 'Live', careers_url: 'https://job-boards.greenhouse.io/live' },
    { name: 'Empty', careers_url: 'https://job-boards.greenhouse.io/empty' },
    { name: 'Typo', careers_url: 'https://job-boards.greenhouse.io/nope' },
    { name: 'Deepset', careers_url: 'https://job-boards.greenhouse.io/deepset' },
    { name: 'Branded', careers_url: 'https://acme.com/careers' },
    { name: 'Off', enabled: false, careers_url: 'https://job-boards.greenhouse.io/live' },
    { name: 'Lever Live', careers_url: 'https://jobs.lever.co/acme-lv' },
    { name: 'Lever EU Live', careers_url: 'https://jobs.eu.lever.co/acme-eu' },
    { name: 'Diabolocom', careers_url: 'https://job-boards.greenhouse.io/does-not-exist-diabolocom' },
  ], { fetchJson: mockFetch, fetchText: mockFetchText });
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  if (
    results.length === 8 &&
    byName.Live.status === 'live' && byName.Empty.status === 'empty' &&
    byName.Typo.status === 'missing' && byName.Typo.errorKind === 'slug_gone' &&
    byName.Branded.status === 'skipped' &&
    byName['Lever Live'].status === 'live' &&
    byName['Lever EU Live'].status === 'live' &&
    byName.Deepset.suggested?.ats === 'ashby' && byName.Deepset.suggested?.slug === 'deepsetai' &&
    byName.Diabolocom.suggested?.ats === 'lever' &&
    byName.Diabolocom.suggested?.slug === 'diabolocom' &&
    byName.Diabolocom.suggested?.url === 'https://api.eu.lever.co/v0/postings/diabolocom'
  ) {
    pass('verify-portals classifies live / empty / unresolved / non-ATS (disabled excluded)');
  } else {
    fail(`verify-portals classification wrong: ${JSON.stringify(byName)} (${results.length} rows)`);
  }

  const fakeCtx = { transport: 'http', fetchJson: async () => ({}), fetchText: async () => ['x'] };
  const fakeProviders = new Map([
    ['fakeats', {
      id: 'fakeats',
      detect: (e) => (/fakeats\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        if (ctx.maxPages !== 1) throw new Error('probe did not pass maxPages=1');
        if (e.careers_url.includes('/full')) return [{ title: 'A' }, { title: 'B' }];
        if (e.careers_url.includes('/empty')) return [];
        const err = new Error('HTTP 404'); err.status = 404; throw err;
      },
    }],
    ['pager', {
      // Ignores maxPages: the request budget must still cut it off.
      id: 'pager',
      detect: (e) => (/pager\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        const jobs = [];
        for (let p = 0; p < 50; p++) jobs.push(...(await ctx.fetchText(`u?p=${p}`)));
        return jobs;
      },
    }],
    ['swallower', {
      // Like SuccessFactors CSB: swallows every fetch error. Budget spent with 0 jobs is live,
      // not empty.
      id: 'swallower',
      detect: (e) => (/swallower\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        for (let p = 0; p < 50; p++) {
          try { await ctx.fetchJson(`u?p=${p}`); } catch { break; }
        }
        return [];
      },
    }],
  ]);
  const provResults = await verifyCompanies([
    { name: 'PFull', careers_url: 'https://fakeats.io/full' },
    { name: 'PEmpty', careers_url: 'https://fakeats.io/empty' },
    { name: 'PDead', careers_url: 'https://fakeats.io/dead' },
    { name: 'PPager', careers_url: 'https://pager.io/board' },
    { name: 'PSwallow', careers_url: 'https://swallower.io/board' },
    { name: 'NoProv', careers_url: 'https://unknown.example/careers' },
  ], { fetchJson: mockFetch, providers: fakeProviders, httpCtx: fakeCtx });
  const pv = Object.fromEntries(provResults.map((r) => [r.name, r]));
  if (
    pv.PFull?.status === 'live' && pv.PFull?.jobCount === 2 &&
    pv.PEmpty?.status === 'empty' &&
    pv.PDead?.status === 'missing' && pv.PDead?.errorKind === 'slug_gone' &&
    pv.PPager?.status === 'live' && pv.PPager?.partial === true &&
    pv.PSwallow?.status === 'live' && pv.PSwallow?.partial === true &&
    pv.NoProv?.status === 'skipped'
  ) {
    pass('verify-portals probes non-ATS boards via providers, bounded to a request budget');
  } else {
    fail(`verify-portals provider-fallback wrong: ${JSON.stringify(pv)}`);
  }

  const noProv = await verifyCompanies(
    [{ name: 'X', careers_url: 'https://fakeats.io/full' }],
    { fetchJson: mockFetch },
  );
  if (noProv[0]?.status === 'skipped') {
    pass('verify-portals stays skipped for non-ATS when no providers are supplied');
  } else {
    fail(`verify-portals should skip non-ATS without providers: ${JSON.stringify(noProv)}`);
  }
} catch (e) {
  fail(`portal slug validator tests crashed: ${e.message}`);
}
