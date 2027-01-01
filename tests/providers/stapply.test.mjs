// tests/providers/stapply.test.mjs — Stapply open job index, and the Parquet reader under it.
import { deepStrictEqual } from 'node:assert';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from '../helpers.mjs';

console.log('\nProvider — stapply (open job index)');

const { default: stapply, companyName, SYSTEMS } = await import(pathToFileURL(join(ROOT, 'engine/providers/stapply.mjs')).href);
const { openParquet } = await import(pathToFileURL(join(ROOT, 'engine/providers/_parquet.mjs')).href);

// Ten made-up rows in two row groups of eight and two, written by pyarrow with zstd: once with
// plain values and version 1 pages, once with dictionaries and version 2 pages.
const FILES = {
  plain: Buffer.from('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', 'base64'),
  dictionary: Buffer.from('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', 'base64'),
};

/** A server that answers byte ranges, through the text decoder the provider asks for. */
function serve(files, { asked = [], etags, headers: more = {} } = {}) {
  return {
    asked,
    fetchText: async (url, { headers, charset, redirect, version, onResponse }) => {
      const system = url.match(/\/jobs\/v1\/(\w+)\/jobs\.parquet$/)[1];
      asked.push(`${system} ${headers.range}${version ? ` of ${version}` : ''}`);
      onResponse?.({ status: 206, headers: new Headers({ etag: etags?.[asked.length] ?? '"today"', ...more }) });
      if (!files[system]) throw Object.assign(new Error('HTTP 404'), { status: 404 });
      if (redirect !== 'error') throw new Error('a redirect must be refused');
      const [, from, to] = headers.range.match(/^bytes=(\d*)-(\d+)$/);
      return new TextDecoder(charset).decode(from ? files[system].subarray(Number(from), Number(to) + 1) : files[system].subarray(-Number(to)));
    },
    sleep: async () => {},
  };
}
const check = async (name, run) => {
  try {
    await run();
    pass(name);
  } catch (err) {
    fail(`${name}: ${err.message}`);
  }
};
const sinceMs = Date.parse('2026-12-01T00:00:00Z');
const titleWanted = (title) => title.includes('Engineer');

for (const [name, file] of Object.entries(FILES)) {
  await check(`${name}: only wanted, dated, open rows inside the window come back, with the country spelled out`, async () => {
    const ctx = serve({ ashby: file });
    deepStrictEqual([...await stapply.fetch({ systems: ['ashby'] }, { ...ctx, sinceMs, titleWanted })], [
      { title: 'AI Engineer', url: 'https://jobs.example.com/a/1', company: 'Acme', postedAt: Date.parse('2026-12-20T09:00:00Z'), location: 'Koramangala, India' },
      { title: 'AI Engineer, Évaluation', url: 'https://jobs.example.com/b/3', company: 'Müller', postedAt: Date.parse('2026-12-19'), location: 'Remote', workplaceType: 'remote' },
    ]);
    // Footer twice, the dates of both groups, then titles, places, links, remote and stale for the first only: the second has nothing in the window.
    deepStrictEqual(ctx.asked.length, 9);
    // Every piece after the first names the file it is from, so a search that is stopped, or a second one today, takes it from disk.
    deepStrictEqual(ctx.asked.map((one) => one.endsWith(' of "today"')), [false, ...Array(8).fill(true)]);
  });
  await check(`${name}: links are not downloaded where no job is in their places, and a row that may be remote is still looked at`, async () => {
    const [none, remote] = [serve({ ashby: file }), serve({ ashby: file })];
    deepStrictEqual([...await stapply.fetch({ systems: ['ashby'] }, { ...none, sinceMs, titleWanted, placeWanted: () => false })], []);
    deepStrictEqual(none.asked.length, 6);
    const jobs = await stapply.fetch({ systems: ['ashby'] }, { ...remote, sinceMs, titleWanted, placeWanted: ({ workplaceType }) => workplaceType === 'remote' });
    deepStrictEqual(jobs.some(({ company }) => company === 'Müller'), true);
  });
  await check(`${name}: empty cells and yes-or-no columns are read as they are`, async () => {
    const groups = await openParquet(async (range) => (range.startsWith('-') ? file.subarray(Number(range)) : file.subarray(Number(range.split('-')[0]), Number(range.split('-')[1]) + 1)));
    deepStrictEqual(groups.map((group) => group.rows), [8, 2]);
    const { title, is_remote: remote } = await groups[0].columns(['title', 'is_remote']);
    deepStrictEqual(title.slice(0, 3), ['AI Engineer', 'Chef', 'AI Engineer, Évaluation']);
    deepStrictEqual(remote.slice(0, 4), [false, null, true, false]);
  });
}

await check('a company named by the address of its board keeps only its own part', () => deepStrictEqual(['bonify.jobs.personio.com', ' Acme ', 'L.L.Bean', null].map(companyName), ['bonify', 'Acme', 'L.L.Bean', undefined]));

await check('a row that is older than the last look is kept when its group has something newer', async () => {
  const realNow = Date.now;
  Date.now = () => Date.parse('2026-12-28T00:00:00Z');
  try {
    const jobs = await stapply.fetch({ systems: ['ashby'] }, { ...serve({ ashby: FILES.plain }), sinceMs: Date.parse('2026-12-20T00:00:00Z'), titleWanted });
    deepStrictEqual(jobs.map(({ company }) => company), ['Acme', 'Müller']); // Müller is from 19 December
  } finally {
    Date.now = realNow;
  }
});
await check('a job without a date is taken only from the system that gives none, and gets no made-up day', async () => {
  const undated = async (system) => (await stapply.fetch({ systems: [system] }, { ...serve({ [system]: FILES.plain }), sinceMs, titleWanted })).filter((job) => !('postedAt' in job)).map(({ company }) => company);
  deepStrictEqual([await undated('ashby'), await undated('successfactors')], [[], ['Undated']]);
});
await check('the next day, links are not downloaded where every job was there last time, and are where anything is different', async () => {
  const kept = new Map();
  const idCache = { get: (key) => structuredClone(kept.get(key)), set: (key, value) => void kept.set(key, value) };
  const look = async (system = 'ashby') => {
    const ctx = serve({ [system]: FILES.plain }, { etags: Array(20).fill(`"${Math.random()}"`) });
    const jobs = [...await stapply.fetch({ systems: [system] }, { ...ctx, sinceMs, titleWanted, idCache })];
    return [jobs, ctx.asked.length];
  };
  const [all, whole] = await look();
  deepStrictEqual([all.length, whole], [2, 9]);
  deepStrictEqual(await look(), [all, 8], 'the same jobs, without their links');
  const { links, whole: day } = kept.get('ashby');
  const [first, second] = Object.keys(links);
  const other = { 'a new job': { [first]: links[first] }, 'one opening less': { ...links, [second]: [...links[second], 'https://jobs.example.com/b/4'] } };
  for (const [what, before] of Object.entries(other)) {
    kept.set('ashby', { whole: day, links: before });
    deepStrictEqual(await look(), [all, 9], what);
  }
  kept.set('ashby', { whole: Date.now() - 8 * 86_400_000, links: { ...links, [first]: ['https://jobs.example.com/old'] } });
  deepStrictEqual(await look(), [all, 9], 'after a week every link is read again');
  const [undated, asked] = await look('successfactors');
  deepStrictEqual(await look('successfactors'), [undated, asked], 'a job without a date can be another one');
});
await check('the day the index last saw a job is asked for only by who wants it', async () => {
  // The fixture has no such column, so its job texts take the name and the values of one. The footer is one byte shorter for each.
  let text = FILES.plain.toString('latin1').replaceAll('a long text', '2026-12-29 ');
  const names = text.split('\x0bdescription').length - 1;
  text = text.replaceAll('\x0bdescription', '\x0afetched_at');
  const file = Buffer.from(text, 'latin1');
  file.writeUInt32LE(file.readUInt32LE(file.length - 8) - names, file.length - 8);
  const jobs = async (more) => (await stapply.fetch({ systems: ['ashby'], ...more }, { ...serve({ ashby: file }), sinceMs, titleWanted })).map(({ seenAt }) => seenAt);
  deepStrictEqual([await jobs({}), (await jobs({ seen: true })).map((ms) => new Date(ms).toLocaleDateString('en-CA'))], [[undefined, undefined], ['2026-12-29', '2026-12-29']]);
});
await check('one system that fails is named, and the others are still read', async () => {
  const jobs = await stapply.fetch({ systems: ['ashby', 'lever'] }, { ...serve({ ashby: FILES.plain }), sinceMs, titleWanted });
  deepStrictEqual(jobs.length, 2);
  deepStrictEqual(jobs.truncated, { reason: "could not read lever (HTTP 404)", away: ['lever'] });
});
await check('a file that was not built again for three days is said, by the clock of the site and not of this computer', async () => {
  const read = (built, date = 'Mon, 28 Dec 2026 01:00:00 GMT') => stapply.fetch({ systems: ['ashby'] }, { ...serve({ ashby: FILES.plain }, { headers: { date, 'last-modified': built } }), sinceMs, titleWanted });
  const [old, new_] = [await read('Fri, 25 Dec 2026 00:00:00 GMT'), await read('Sun, 27 Dec 2026 00:00:00 GMT')];
  deepStrictEqual([old.length, old.truncated, new_.truncated], [2, { reason: 'old', away: ['ashby'] }, undefined]);
});
await check('dates written in another way are an error, never a day without new jobs', async () => {
  const changed = Buffer.from(FILES.dictionary.toString('latin1').replaceAll('2025-01-01', 'last month'), 'latin1');
  const err = await stapply.fetch({ systems: ['ashby'] }, { ...serve({ ashby: changed }), sinceMs: Date.parse('2027-01-01'), titleWanted }).then(() => null, (e) => e);
  if (!/dates are written in a way I cannot read/.test(err?.message ?? '')) throw new Error(`got ${err?.message}`);
});
await check('a first search with enough jobs starts no further system', async () => {
  const ctx = serve({ ashby: FILES.plain, lever: FILES.plain });
  const systems = [...Array(6).fill('ashby'), 'lever']; // six are read side by side
  await stapply.fetch({ systems, enough: 2 }, { ...ctx, sinceMs, titleWanted });
  deepStrictEqual(ctx.asked.some((one) => one.startsWith('lever')), false);
});
await check('a site that says no is not asked for the next system', async () => {
  let asked = 0;
  const fetchText = async () => { asked += 1; throw Object.assign(new Error('HTTP 403'), { status: 403 }); };
  const err = await stapply.fetch({ systems: ['ashby', 'lever', 'gem', 'keka', 'workable', 'recruitee', 'personio', 'comeet'] }, { fetchText, sleep: async () => {}, sinceMs }).then(() => null, (e) => e);
  deepStrictEqual([asked, err?.status], [6, 403]);
});
await check('after a no, the pieces that wait for their turn are not asked for', async () => {
  const { currentAbortSignal } = await import('../../engine/providers/_connection-scope.mjs');
  let turns = 0;
  const fetchText = async (url) => {
    if (url.includes('ashby')) throw Object.assign(new Error('HTTP 429'), { status: 429 });
    await new Promise((resolve) => { currentAbortSignal().addEventListener('abort', resolve); });
    turns += 1;
    throw new Error('stopped');
  };
  const err = await stapply.fetch({ systems: ['ashby', 'lever', 'gem'] }, { fetchText, sleep: async () => {}, sinceMs }).then(() => null, (e) => e);
  deepStrictEqual([turns, err?.status], [2, 429]);
});
await check('when the first six get no answer, the others are not waited for', async () => {
  const asked = [];
  const systems = Array.from({ length: 20 }, (_, i) => `system_${i}`);
  const err = await stapply.fetch({ systems }, { ...serve({}, { asked }), sleep: async () => {}, sinceMs, titleWanted }).then(() => null, (e) => e);
  deepStrictEqual([/nothing could be read/.test(err?.message ?? ''), new Set(asked.map((a) => JSON.stringify(a.url ?? a))).size], [true, 6]);
});
await check('a file that is built again while it is read is an error, never a mix of two files', async () => {
  const jobs = await stapply.fetch({ systems: ['ashby'] }, { ...serve({ ashby: FILES.plain }, { etags: { 7: '"tomorrow"' } }), sinceMs, titleWanted }).then(() => null, (e) => e);
  if (!/built again while I read it/.test(jobs?.message ?? '')) throw new Error(`got ${jobs?.message}`);
});
for (const [name, entry, files, says] of [
  ['nothing readable is an error, not an empty board', { systems: ['lever'] }, {}, /nothing could be read/],
  ['a file that is not Parquet is an error', { systems: ['lever'] }, { lever: Buffer.from('<html>moved</html>') }, /not a Parquet file/],
  ['a system name can only be a name', { systems: ['../../etc'] }, {}, /is not a hiring system/],
]) {
  await check(name, async () => {
    const err = await stapply.fetch(entry, { ...serve(files), sinceMs }).then(() => null, (e) => e);
    if (!says.test(err?.message ?? '')) throw new Error(`got ${err?.message}`);
  });
}
await check('the default systems have no doubles', async () => deepStrictEqual(new Set(SYSTEMS).size, SYSTEMS.length));
