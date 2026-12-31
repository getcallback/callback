import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { companyKey } from '../../agent/companies.mjs';
import { addEmployers, bestEmployers, CITIES, loadEmployers, REGIONS } from '../../agent/employers.mjs';
import { recordBoardResult } from '../../engine/dead-boards.mjs';
import { countryCodeOf } from '../../engine/providers/_country.mjs';
import { loadSources, refusedEntry } from '../../engine/lib/refused.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { loadProviders, resolveProvider } from '../../engine/providers/_registry.mjs';
import { TRACKS } from '../../web/src/lib/you/start.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..');

/** Hiring systems whose terms do not let a program read their boards, or that ask for care. */
const NO_PROGRAMS = ['rippling', 'icims', 'ukg', 'ultipro', 'bamboohr'];
const REFUSES = /\b(?:linkedin|naukri|naukrigulf|cutshort|hiringcafe)\.(?:com|io)|hiring\.cafe/;
const web = (text) => /^https:\/\/[^\s]+\.[^\s]+$/.test(text ?? '');
const repeats = (list) => list.filter((item, i) => list.indexOf(item) !== i);

test('every employer is there once, says where its facts come from, and has a board the engine can read', async () => {
  const employers = loadEmployers();
  const unreadable = JSON.parse(readFileSync(path.join(ROOT, 'agent', 'employers', 'no-board.json'), 'utf8'));
  const sources = loadSources();
  const providers = await loadProviders(path.join(ROOT, 'engine', 'providers'));
  const known = { tracks: TRACKS.map((track) => track.id), india: ['India', ...CITIES.map(([city]) => city)], remote: REGIONS.map(([region]) => region) };
  assert.ok(employers.length >= 300, `${employers.length} employers`);
  assert.deepEqual(repeats([...employers, ...unreadable].flatMap((employer) => [...new Set([employer.name, ...(employer.also ?? [])].map(companyKey))])), []);
  assert.deepEqual(repeats(employers.flatMap((employer) => employer.boards.map((board) => board.careers_url.toLowerCase()))), []);
  for (const employer of employers) {
    const wrong = (what) => `${employer.name}: ${what}`;
    for (const field of ['what', 'stage', 'why']) {
      assert.ok(employer[field] && !/[—–!]|\.$/.test(employer[field]), wrong(field));
      assert.ok(web(employer.sources[field]) && !REFUSES.test(employer.sources[field]), wrong(`source of ${field}`));
    }
    assert.ok(web(employer.website) && /^\d{4}-\d\d-\d\d$/.test(employer.checked), wrong('website, board or date'));
    assert.ok([1, 2, 3].includes(employer.tier), wrong('tier'));
    assert.deepEqual((employer.offices ?? []).filter((code) => code === 'IN' || countryCodeOf(code) !== code), [], wrong('offices'));
    assert.deepEqual((employer.anywhere ?? []).filter((id) => !known.remote.includes(id)), [], wrong('anywhere'));
    for (const field of ['tracks', 'india', 'remote']) assert.deepEqual(employer[field].filter((id) => !known[field].includes(id)), [], wrong(field));
    assert.ok(employer.india.length + employer.remote.length + (employer.offices?.length ?? 0) && employer.boards.length, wrong('nothing to look for'));
    for (const board of employer.boards) {
      assert.equal(resolveProvider({ name: employer.name, ...board }, providers, { skipIds: ['local-parser'] })?.provider?.id, board.provider, wrong(board.careers_url));
      assert.ok(board.owner.at && (board.owner.linked ? board.owner.site : board.owner.how), wrong(`whose board ${board.careers_url} is`));
      assert.ok(!REFUSES.test(board.careers_url) && !refusedEntry({ name: employer.name, ...board }, sources), wrong('its board refuses software'));
      assert.ok(!NO_PROGRAMS.includes(board.provider), wrong(`${board.provider} does not allow programs`));
    }
  }
  for (const employer of unreadable) assert.ok(web(employer.website) && web(employer.careers) && employer.reason, employer.name);
});

const employer = (name, tier, more = {}) => ({ name, what: `${name} makes things`, stage: 'Private', why: 'it is good', tier, india: ['Bengaluru'], remote: [], tracks: ['backend'], boards: [{ careers_url: `https://jobs.lever.co/${name.toLowerCase()}`, provider: 'lever', owner: { linked: true, site: 'example.test', at: '2026-01-01' } }], ...more });
const names = (entries) => entries.map((entry) => entry.name);

test('the best come first, for this person, and nothing they already have comes back', () => {
  const employers = [
    employer('Hooli', 1, { tracks: ['data'] }), employer('Acme', 1), employer('Globex', 2, { india: ['Pune'] }), employer('Initech', 2),
    employer('Umbrella', 1, { india: [], remote: ['Europe'] }), employer('Stark', 3, { india: [], remote: ['Worldwide'] }),
    employer('Wayne', 3, { boards: [{ careers_url: 'https://wayne.wd1.myworkdayjobs.com/Jobs', provider: 'workday' }, { careers_url: 'https://jobs.lever.co/wayne2', provider: 'lever' }] }),
  ];
  assert.deepEqual(names(bestEmployers({ employers, tracks: ['backend'], cities: ['Bangalore'] })), ['Acme', 'Initech', 'Hooli', 'Globex', 'Wayne', 'Wayne']);
  const last = bestEmployers({ employers: [employers.at(-1), employers[1]], limit: 2, tracks: ['backend'] });
  assert.deepEqual([names(last), new Set(last.map((entry) => entry.careers_url)).size], [['Acme', 'Wayne', 'Wayne'], 3], 'two boards are one company');
  assert.deepEqual(names(bestEmployers({ employers, tracks: ['testing'], limit: 1 })), ['Acme'], 'testers work where products are built');
  assert.deepEqual(names(bestEmployers({ employers: [employer('Hooli', 1, { tracks: ['research'] }), employer('Acme', 2)], tracks: ['leading'], limit: 1 })), ['Acme'], 'every team has somebody who leads it');
  assert.deepEqual(names(bestEmployers({ employers, remote: true, limit: 9 })).includes('Stark'), true);
  assert.deepEqual(names(bestEmployers({ employers, country: 'Germany' })), ['Umbrella', 'Stark']);
  const sydney = [employer('Oscorp', 1, { india: [], remote: ['Australia'] }), employer('Umbrella', 1, { india: [], remote: ['Asia Pacific'] })];
  assert.deepEqual([names(bestEmployers({ employers: sydney, country: 'Australia' })), names(bestEmployers({ employers: sydney, remote: true }))], [['Oscorp', 'Umbrella'], ['Umbrella']], 'an office in Sydney is no remote job for a person in India');
  const wayne = bestEmployers({ employers }).find((entry) => entry.name === 'Wayne');
  assert.deepEqual([wayne.keywords, 'owner' in wayne], [['India'], false]);
  const slow = [employer('Hooli', 1, { boards: [{ careers_url: 'https://jobs.lever.co/hooli', provider: 'lever', slow: true }] }), employers[1]];
  assert.deepEqual([names(bestEmployers({ employers: slow })), names(bestEmployers({ employers: slow, quick: true, limit: 1 }))], [['Hooli', 'Acme'], ['Acme']], 'a quick search passes over slow boards');
  assert.equal('slow' in bestEmployers({ employers: slow })[0], false);
  const mine = [{ name: 'ACME', enabled: false }, { name: 'Another name', careers_url: 'https://jobs.lever.co/hooli/' }];
  assert.deepEqual(names(bestEmployers({ employers, mine, limit: 2 })), ['Globex', 'Initech']);
});

function scratch(t, files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-employers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, name), text);
  return root;
}

test('adding to a search list keeps what is there, skips companies to avoid, and happens once', async (t) => {
  const [first, second, third] = loadEmployers().filter((one) => one.india.length);
  const before = `# My list\ntracked_companies:\n  # the first one\n  - name: ${JSON.stringify(first.name)}\n    careers_url: https://example.test/jobs\n    enabled: false\n\njob_boards: []\n`;
  const root = scratch(t, { 'portals.yml': before, 'data/blacklist.md': `| Company | Since | Scope | Reason |\n|---|---|---|---|\n| ${second.name} | 2026-01-01 | company | no |\n` });
  const file = path.join(root, 'portals.yml');
  assert.equal(new Set(names((await addEmployers({ limit: 5 }, { root, dryRun: true })).added)).size, 5);
  assert.equal(readFileSync(file, 'utf8'), before);
  const old = Array.from({ length: 25 }, (_, i) => `portals.yml.bak-2026-01-${String(i + 1).padStart(2, '0')}T102030456Z`);
  for (const name of old) writeFileSync(path.join(root, name), '');
  const { added, backup } = await addEmployers({ limit: 5 }, { root });
  assert.deepEqual(readdirSync(root).filter((name) => name.includes('.bak-')).sort(), [...old.slice(-19), path.basename(backup)].sort(), 'the newest twenty copies stay');
  const after = readFileSync(file, 'utf8');
  const list = loadYaml(after).tracked_companies;
  assert.equal(readFileSync(backup, 'utf8'), before);
  assert.match(after, /# the first one[\s\S]*job_boards: \[\]/);
  assert.deepEqual(names(list), [first.name, ...names(added)]);
  assert.ok(!names(list).includes(second.name) && names(list).includes(third.name));
  assert.deepEqual(list.at(-1), added.at(-1));
  assert.deepEqual(names((await addEmployers({ limit: 5 }, { root })).added).filter((name) => names(added).includes(name)), []);
  assert.deepEqual(readdirSync(root).filter((name) => name.includes('.tmp-')), []);
});

test('outside India, employers with jobs in the country come first, and one with no job there or from afar is left out', () => {
  const abroad = (name, tier, more) => employer(name, tier, { india: [], remote: ['Europe'], ...more });
  const employers = [abroad('Hooli', 1, { offices: ['GB'] }), abroad('Initech', 1, { offices: ['GB'], anywhere: ['Europe'] }), abroad('Globex', 3, { offices: ['DE', 'GB'] }), abroad('Acme', 1, {})];
  const found = bestEmployers({ employers, country: 'Germany' });
  assert.deepEqual(names(found), ['Globex', 'Initech', 'Acme'], 'Hooli has no job in Germany and none from afar. Nobody knows the countries of Acme');
  assert.deepEqual(names(bestEmployers({ employers, country: 'UK' })).slice(0, 2), ['Hooli', 'Initech']);
  assert.deepEqual(names(bestEmployers({ employers })), [], 'nothing changes for a person in India');
});

test('a board that was gone three times is left out', () => {
  const employers = [employer('Acme', 1), employer('Hooli', 1)];
  const [board] = employers[0].boards;
  const dead = new Map();
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(names(bestEmployers({ employers, dead })), ['Acme', 'Hooli']);
    recordBoardResult(dead, board.provider, board.careers_url, 404);
  }
  assert.deepEqual(names(bestEmployers({ employers, dead })), ['Hooli']);
});
