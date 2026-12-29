import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';
import * as yaml from 'js-yaml';

console.log('Slug auto-fixer');

try {
  const { splitCompanyBlocks, computeFixes } = await import(
    pathToFileURL(join(ROOT, 'engine/fix-slugs.mjs')).href
  );

  const fixture = [
    'tracked_companies:',
    '',
    '  # A live company — must stay untouched',
    '  - name: Live Co',
    '    careers_url: https://job-boards.greenhouse.io/livewco',
    '    api: https://boards-api.greenhouse.io/v1/boards/livewco/jobs',
    '    notes: "Some notes here."',
    '    enabled: true',
    '',
    '  - name: Migrated Co',
    '    careers_url: https://jobs.lever.co/migratedco',
    '    provider: lever',
    '    notes: "Old lever board."',
    '    enabled: true',
    '',
    '  - name: Unresolved Co',
    '    careers_url: https://job-boards.greenhouse.io/typo-slug',
    '    enabled: true',
    '',
    '  - name: No Notes Co',
    '    careers_url: https://jobs.ashbyhq.com/nonotesco',
    '    enabled: true',
    '',
  ].join('\n');

  const { blocks } = splitCompanyBlocks(fixture);
  const blockNames = blocks.map((b) => b.name);
  if (
    blockNames.length === 4 &&
    blockNames.includes('Live Co') &&
    blockNames.includes('Migrated Co') &&
    blockNames.includes('Unresolved Co') &&
    blockNames.includes('No Notes Co')
  ) {
    pass('fix-slugs splits portals.yml text into per-company blocks (comments excluded)');
  } else {
    fail(`fix-slugs splitCompanyBlocks wrong: ${JSON.stringify(blockNames)}`);
  }

  const mockResults = [
    { name: 'Live Co', status: 'live', ats: 'greenhouse', slug: 'livewco' },
    {
      name: 'Migrated Co',
      status: 'missing',
      ats: 'lever',
      slug: 'migratedco',
      errorKind: 'slug_gone',
      suggested: { ats: 'ashby', slug: 'top-hat' },
    },
    {
      name: 'Unresolved Co',
      status: 'missing',
      ats: 'greenhouse',
      slug: 'typo-slug',
      errorKind: 'slug_gone',
    },
    {
      name: 'No Notes Co',
      status: 'missing',
      ats: 'ashby',
      slug: 'nonotesco',
      errorKind: 'slug_gone',
      suggested: { ats: 'greenhouse', slug: 'nonotesnew' },
    },
  ];

  const { text: fixedText, fixes } = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  const fixedByName = Object.fromEntries(fixes.map((f) => [f.name, f]));

  if (
    fixes.length === 2 &&
    fixedByName['Migrated Co']?.newAts === 'ashby' &&
    fixedByName['Migrated Co']?.careersUrlNew === 'https://jobs.ashbyhq.com/top-hat' &&
    fixedByName['No Notes Co']?.newAts === 'greenhouse' &&
    fixedByName['No Notes Co']?.careersUrlNew === 'https://job-boards.greenhouse.io/nonotesnew'
  ) {
    pass('fix-slugs computeFixes resolves only entries with a suggested alternate');
  } else {
    fail(`fix-slugs computeFixes wrong fix set: ${JSON.stringify(fixedByName)}`);
  }

  const parsedFixed = yaml.load(fixedText);
  const byNameFixed = Object.fromEntries(parsedFixed.tracked_companies.map((c) => [c.name, c]));
  if (
    byNameFixed['Live Co'].careers_url === 'https://job-boards.greenhouse.io/livewco' &&
    byNameFixed['Live Co'].notes === 'Some notes here.' &&
    byNameFixed['Migrated Co'].careers_url === 'https://jobs.ashbyhq.com/top-hat' &&
    !('api' in byNameFixed['Migrated Co']) &&
    byNameFixed['Migrated Co'].provider === 'ashby' &&
    !('provider' in byNameFixed['No Notes Co']) &&
    byNameFixed['Migrated Co'].notes.includes('slug migrated lever->ashby 2026-07-08, verify-portals') &&
    byNameFixed['Unresolved Co'].careers_url === 'https://job-boards.greenhouse.io/typo-slug' &&
    byNameFixed['No Notes Co'].careers_url === 'https://job-boards.greenhouse.io/nonotesnew' &&
    byNameFixed['No Notes Co'].api === 'https://boards-api.greenhouse.io/v1/boards/nonotesnew/jobs' &&
    byNameFixed['No Notes Co'].notes.includes('slug migrated ashby->greenhouse 2026-07-08, verify-portals')
  ) {
    pass('fix-slugs writes resolved careers_url/api/notes and re-parses as valid YAML');
  } else {
    fail(`fix-slugs fixed-text YAML wrong: ${JSON.stringify(byNameFixed)}`);
  }

  if (fixedText.includes('  - name: Unresolved Co\n    careers_url: https://job-boards.greenhouse.io/typo-slug\n    enabled: true')) {
    pass('fix-slugs leaves an unresolved entry (no suggestion) completely untouched');
  } else {
    fail('fix-slugs modified an unresolved entry it should have left alone');
  }

  // A fix that inserts lines must not shift the ranges of the companies still pending.
  const orderFixture = [
    'tracked_companies:',
    '',
    '  - name: First Co',
    '    careers_url: https://jobs.lever.co/firstco',
    '    enabled: true',
    '',
    '  - name: Second Co',
    '    careers_url: https://jobs.lever.co/secondco',
    '    enabled: true',
    '',
    '  - name: Third Co',
    '    careers_url: https://jobs.lever.co/thirdco',
    '    enabled: true',
    '',
  ].join('\n');
  const orderResults = [
    { name: 'First Co', status: 'missing', ats: 'lever', slug: 'firstco', suggested: { ats: 'greenhouse', slug: 'first-gh' } },
    { name: 'Second Co', status: 'missing', ats: 'lever', slug: 'secondco', suggested: { ats: 'greenhouse', slug: 'second-gh' } },
    { name: 'Third Co', status: 'missing', ats: 'lever', slug: 'thirdco', suggested: { ats: 'ashby', slug: 'third-ashby' } },
  ];
  const { text: orderedText } = computeFixes(orderFixture, orderResults, { dateStr: '2026-07-09' });
  const orderedParsed = yaml.load(orderedText);
  const orderedByName = Object.fromEntries(orderedParsed.tracked_companies.map((c) => [c.name, c]));
  if (
    orderedByName['First Co'].careers_url === 'https://job-boards.greenhouse.io/first-gh' &&
    orderedByName['First Co'].api === 'https://boards-api.greenhouse.io/v1/boards/first-gh/jobs' &&
    orderedByName['Second Co'].careers_url === 'https://job-boards.greenhouse.io/second-gh' &&
    orderedByName['Second Co'].api === 'https://boards-api.greenhouse.io/v1/boards/second-gh/jobs' &&
    orderedByName['Third Co'].careers_url === 'https://jobs.ashbyhq.com/third-ashby' &&
    !('api' in orderedByName['Third Co'])
  ) {
    pass('fix-slugs applies fixes bottom-to-top so earlier line-count shifts never corrupt a later block');
  } else {
    fail(`fix-slugs multi-company ordering wrong: ${JSON.stringify(orderedByName)}`);
  }

  const notesFixture = [
    'tracked_companies:',
    '',
    '  - name: Block Co',
    '    careers_url: https://jobs.lever.co/blockco',
    '    notes: |',
    '      Line one of notes.',
    '      Line two of notes.',
    '    enabled: true',
    '',
    '  - name: Quote Co',
    '    careers_url: https://jobs.lever.co/quoteco',
    '    notes: Some "quoted" unquoted text',
    '    enabled: true',
    '',
    "  - name: Single Co",
    '    careers_url: https://jobs.lever.co/singleco',
    "    notes: 'It''s a single-quoted note'",
    '    enabled: true',
    '',
    '  - name: Commented Co',
    '    careers_url: https://jobs.lever.co/commentedco',
    '    notes: "Existing note" # do not remove this line',
    '    enabled: true',
    '',
  ].join('\n');
  const notesResults = [
    { name: 'Block Co', status: 'missing', ats: 'lever', slug: 'blockco', suggested: { ats: 'ashby', slug: 'block-ashby' } },
    { name: 'Quote Co', status: 'missing', ats: 'lever', slug: 'quoteco', suggested: { ats: 'ashby', slug: 'quote-ashby' } },
    { name: 'Single Co', status: 'missing', ats: 'lever', slug: 'singleco', suggested: { ats: 'ashby', slug: 'single-ashby' } },
    { name: 'Commented Co', status: 'missing', ats: 'lever', slug: 'commentedco', suggested: { ats: 'ashby', slug: 'commented-ashby' } },
  ];
  const { text: notesText } = computeFixes(notesFixture, notesResults, { dateStr: '2026-07-09' });
  const notesParsed = yaml.load(notesText);
  const notesByName = Object.fromEntries(notesParsed.tracked_companies.map((c) => [c.name, c]));
  if (
    notesByName['Block Co'].notes.includes('Line one of notes.') &&
    notesByName['Block Co'].notes.includes('Line two of notes.') &&
    notesByName['Block Co'].notes.includes('slug migrated lever->ashby 2026-07-09, verify-portals') &&
    notesByName['Quote Co'].notes === 'Some "quoted" unquoted text (slug migrated lever->ashby 2026-07-09, verify-portals)' &&
    notesByName['Single Co'].notes === "It's a single-quoted note (slug migrated lever->ashby 2026-07-09, verify-portals)" &&
    notesByName['Commented Co'].notes === 'Existing note (slug migrated lever->ashby 2026-07-09, verify-portals)'
  ) {
    pass('fix-slugs safely appends notes to block-scalar and quote-embedded values');
  } else {
    fail(`fix-slugs notes edge cases produced invalid/wrong content: ${JSON.stringify(notesByName)}`);
  }

  // A trailing comment must stay outside the rewritten quoted value.
  if (notesText.includes('# do not remove this line')) {
    pass('fix-slugs preserves a trailing inline comment on a quoted notes value');
  } else {
    fail(`fix-slugs lost the trailing comment on Commented Co's notes line: ${JSON.stringify(notesText)}`);
  }

  // An inserted `notes:` must land after an existing `api:`.
  const apiOrderFixture = [
    'tracked_companies:',
    '',
    '  - name: Renamed GH Co',
    '    careers_url: https://job-boards.greenhouse.io/oldslug',
    '    api: https://boards-api.greenhouse.io/v1/boards/oldslug/jobs',
    '    enabled: true',
    '',
  ].join('\n');
  const apiOrderResults = [
    { name: 'Renamed GH Co', status: 'missing', ats: 'greenhouse', slug: 'oldslug', suggested: { ats: 'greenhouse', slug: 'newslug' } },
  ];
  const { text: apiOrderText } = computeFixes(apiOrderFixture, apiOrderResults, { dateStr: '2026-07-09' });
  const apiLineIdx = apiOrderText.split('\n').findIndex((l) => l.trim().startsWith('api:'));
  const notesLineIdx = apiOrderText.split('\n').findIndex((l) => l.trim().startsWith('notes:'));
  if (apiLineIdx !== -1 && notesLineIdx !== -1 && notesLineIdx > apiLineIdx) {
    pass('fix-slugs inserts a new notes field after an existing rewritten-in-place api field');
  } else {
    fail(`fix-slugs inserted notes before the existing api field: ${JSON.stringify(apiOrderText)}`);
  }

  // Two runs on the same input, because computeFixes must be pure for --dry-run.
  const runA = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  const runB = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  if (runA.text === runB.text && JSON.stringify(runA.fixes) === JSON.stringify(runB.fixes)) {
    pass('fix-slugs computeFixes does not mutate its input text (dry-run safe)');
  } else {
    fail('fix-slugs computeFixes produced different output across two calls on the same input');
  }
} catch (e) {
  fail(`slug auto-fixer tests crashed: ${e.message}`);
}
