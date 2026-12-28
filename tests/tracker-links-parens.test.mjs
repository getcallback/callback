import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\ntracker-links — parentheses in report filenames');

const { normalizeReportLink } = await import(
  pathToFileURL(join(ROOT, 'engine/tracker-links.mjs')).href
);

const trackerDir = join(ROOT, 'data');
const repoRoot = ROOT;

{
  const input = '[42](reports/042-acme-2026-08-31.md)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result.includes('042-acme-2026-08-31.md')) pass('plain filename preserved');
  else fail(`plain filename mangled: ${result}`);
}

{
  const input = '[42](reports/042-acme-(senior)-2026-08-31.md)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result.includes('042-acme-(senior)-2026-08-31.md')) pass('filename with parens preserved');
  else fail(`filename with parens truncated: "${result}"`);
}

{
  const input = '[company](https://example.com)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result === input) pass('non-report link left untouched');
  else fail(`non-report link modified: ${result}`);
}

{
  const input = '[42](reports/042-foo-(bar)-2026-08-01.md) [43](reports/043-baz-2026-08-02.md)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result.includes('042-foo-(bar)-2026-08-01.md') && result.includes('043-baz-2026-08-02.md')) {
    pass('multiple links with and without parens both normalize correctly');
  } else {
    fail(`multi-link normalization failed: "${result}"`);
  }
}

{
  const input = '[42](reports/042-acme-(senior-(eu))-2026-08-31.md)';
  const want = '[42](../reports/042-acme-(senior-(eu))-2026-08-31.md)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result === want) pass('filename with two levels of parens normalizes');
  else fail(`two nested levels left unnormalized: "${result}"`);
}

{
  const input = '[note](unfinished [42](reports/042-acme-2026-08-31.md)';
  const want = '[note](unfinished [42](../reports/042-acme-2026-08-31.md)';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result === want) pass('a later report link still normalizes after an unclosed one');
  else fail(`unclosed link blocked a later one: "${result}"`);
}

// The scan stops at a cell boundary, so a stray ')' in a later cell cannot swallow a link.
{
  const input = '| [note](unfinished ((draft)) | [42](reports/042-acme-2026-08-31.md) | Follow up :) |';
  const want = '| [note](unfinished ((draft)) | [42](../reports/042-acme-2026-08-31.md) | Follow up :) |';
  const result = normalizeReportLink(input, trackerDir, repoRoot);
  if (result === want) pass('a stray ) in a later cell does not swallow a report link');
  else fail(`cell boundary crossed: "${result}"`);
}
