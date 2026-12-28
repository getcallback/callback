// Providers decode entities with _html-entities.mjs: a reference that cannot be shown stays as raw text.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProviders — entity decoding is illegal-code-point safe');

const load = (f) => import(pathToFileURL(join(ROOT, 'engine/providers/' + f)).href);
const { decodeEntities } = await load('_html-entities.mjs');

// Only a surrogate outside a pair is wrong: emoji are pairs.
function hasNulOrLoneSurrogate(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0) return true;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

const cases = ['A&#0;B', 'A&#xD800;B', 'A&#1;B', 'A&#xFFFF;B', 'A&#99999999;B'];

function checkProvider(label, getTitle) {
  for (const raw of cases) {
    const input = `${raw} Engineer`;
    const title = getTitle(input) ?? '';
    if (hasNulOrLoneSurrogate(title)) {
      fail(`${label}: ${raw}: title contains a NUL or lone surrogate`);
      return;
    }
    if (title !== decodeEntities(input)) {
      fail(`${label}: ${raw}: got ${JSON.stringify(title)}, want ${JSON.stringify(decodeEntities(input))}`);
      return;
    }
  }
  pass(`${label} leaves illegal entity references as raw text`);
}

const rss = (title, link) =>
  `<?xml version="1.0"?><rss><channel><item>` +
  `<title>${title}</title><link>${link}</link>` +
  `<description>Location: Remote</description></item></channel></rss>`;

const rssProviders = [
  ['nodesk.mjs', 'parseNodeskFeed', 'https://nodesk.co/remote-jobs/x/'],
  ['teamtailor.mjs', 'parseTeamtailorFeed', 'https://x.teamtailor.com/jobs/1'],
  ['weworkremotely.mjs', 'parseWwrFeed', 'https://weworkremotely.com/remote-jobs/x'],
];
const checked = [];

for (const [file, fn, link] of rssProviders) {
  const parse = (await load(file))[fn];
  const getTitle = (input) => parse(rss(input, link))[0]?.title;
  checkProvider(fn, getTitle);
  checked.push([fn, getTitle]);
}

const { parsePersonioXml, parsePersonioHtml } = await load('personio.mjs');

const personioXmlTitle = (input) =>
  parsePersonioXml(
    `<workzag-jobs><position><name>${input}</name><id>123</id><office>Remote</office></position></workzag-jobs>`,
    'Acme',
    'acme.jobs.personio.de',
  )[0]?.title;

const personioHtmlTitle = (input) =>
  parsePersonioHtml(
    `<a class="job-box" href="/job/123"><h3>${input}</h3><span class="jobMetaText">Remote</span></a>`,
    'Acme',
    'acme.jobs.personio.de',
  )[0]?.title;

checkProvider('parsePersonioXml', personioXmlTitle);
checkProvider('parsePersonioHtml', personioHtmlTitle);
checked.push(['parsePersonioXml', personioXmlTitle], ['parsePersonioHtml', personioHtmlTitle]);

// Real references must still decode, or a provider that stopped decoding would pass. These include the
// cases a private copy gets wrong.
const decodingCases = ['R&amp;D f&#252;r Z&#xfc;rich', 'A&nbsp;B', 'A&AMP;B', 'Z&#Xfc;rich'];

for (const [label, getTitle] of checked) {
  let ok = true;
  for (const raw of decodingCases) {
    const input = `${raw} Engineer`;
    const title = getTitle(input) ?? '';
    if (title !== decodeEntities(input)) {
      fail(`${label}: ${raw}: got ${JSON.stringify(title)}, want ${JSON.stringify(decodeEntities(input))}`);
      ok = false;
      break;
    }
  }
  if (ok) pass(`${label} decodes legitimate references exactly as the shared decoder does`);
}

// ── Source level guard ── no provider declares its own decoder. The migrated files must keep the
// shared import, and every other provider is swept, importer or not. jobvite.mjs keeps its own correct one.
{
  const { readdirSync, readFileSync } = await import('fs');
  const dir = join(ROOT, 'engine', 'providers');
  // Any quote style and declaration form.
  // one spelling would let it back in.
  const SHARED_IMPORT = /\bfrom\s*['"]\.\/_html-entities\.mjs['"]/;
  // Near miss spellings are listed too, such as `decodeEntity`.
  // guard reported a clean repository while a fifth private copy sat in it.
  const PRIVATE_DECL =
    /(?:function\s*\*?\s+|(?:const|let|var)\s+)(decodeEntity|decodeEntities|decodeXmlEntity|decodeXmlEntities|fromCodePoint|NAMED_ENTITIES|XML_ENTITIES|HTML_ENTITIES)\b/;
  // Declarations only: a comment or a destructured import is not a copy.
  // and so does not match either.

  const MIGRATED = [
    'nodesk.mjs', 'personio.mjs', 'teamtailor.mjs', 'weworkremotely.mjs',
  ];

  /** @returns {string|null} offender line, or null when the file is clean. */
  const classifyProvider = (file, src) => {
    const local = src.match(PRIVATE_DECL);
    if (!local) return null;
    return SHARED_IMPORT.test(src)
      ? `${file} (declares ${local[1]})`
      : `${file} (declares ${local[1]}, and does not import the shared decoder)`;
  };

  // Positive control: a regex that matches nothing would keep every run green.
  {
    const IMPORT_LINE = "import { decodeEntities } from './_html-entities.mjs';\n";
    const planted = [
      ['const decodeEntity = (m, r) => m;',
        'x.mjs (declares decodeEntity, and does not import the shared decoder)'],
      ['function decodeEntity(m) { return m; }',
        'x.mjs (declares decodeEntity, and does not import the shared decoder)'],
      ['const NAMED_ENTITIES = { amp: "&" };',
        'x.mjs (declares NAMED_ENTITIES, and does not import the shared decoder)'],
      [IMPORT_LINE + 'function decodeEntities(s) { return s; }',
        'x.mjs (declares decodeEntities)'],
    ];
    const missed = planted.filter(([src, want]) => classifyProvider('x.mjs', src) !== want);
    if (missed.length === 0) {
      pass('positive control: every known-offending shape is still detected');
    } else {
      fail(`guard no longer fires on: ${JSON.stringify(missed.map(([src]) => src.slice(0, 60)))}`);
    }

    // Negative control: a destructured import is correct.
    // usage and must stay clean.
    const legitimate = IMPORT_LINE + 'const title = decodeEntities(raw);\n';
    if (classifyProvider('x.mjs', legitimate) === null) {
      pass('negative control: importing and calling the shared decoder is not an offence');
    } else {
      fail(`guard flags legitimate usage: ${classifyProvider('x.mjs', legitimate)}`);
    }
  }

  let files;
  try {
    files = readdirSync(dir);
  } catch (e) {
    files = null;
    fail(`cannot read ${dir}: ${e.message}`);
  }

  if (files) {
    const offenders = [];

    for (const file of MIGRATED) {
      let src;
      try {
        src = readFileSync(join(dir, file), 'utf-8');
      } catch (e) {
        offenders.push(`${file} (unreadable: ${e.message})`);
        continue;
      }
      if (!SHARED_IMPORT.test(src)) {
        offenders.push(`${file} (no longer imports the shared decoder)`);
        continue;
      }
      const local = src.match(PRIVATE_DECL);
      if (local) offenders.push(`${file} (declares ${local[1]})`);
    }

    for (const file of files) {
      if (!file.endsWith('.mjs') || file === '_html-entities.mjs') continue;
      if (MIGRATED.includes(file)) continue; // already asserted, and more strictly
      let src;
      try {
        src = readFileSync(join(dir, file), 'utf-8');
      } catch (e) {
        offenders.push(`${file} (unreadable: ${e.message})`);
        continue;
      }
      // Non importers are not skipped: a new provider with its own decoder is what this must catch.
      const verdict = classifyProvider(file, src);
      if (verdict) offenders.push(verdict);
    }

    if (offenders.length === 0) {
      pass('no provider both imports the shared decoder and declares a private one');
    } else {
      fail(`private entity decoder re-introduced in: ${offenders.join(', ')}`);
    }
  }
}
