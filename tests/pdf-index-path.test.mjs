// The PDF manifest follows the tracker, never the folder of the script.
import { pass, fail } from './helpers.mjs';
import { join } from 'path';
import { resolveWorkspaceRoot, resolvePdfIndexPath } from '../engine/tracker-utils.mjs';

console.log('\nPDF manifest follows the tracker');

// Suites share one process, so the variable is restored.
function withPdfIndexEnv(value, body) {
  const previous = process.env.CALLBACK_PDF_INDEX;
  if (value === undefined) delete process.env.CALLBACK_PDF_INDEX;
  else process.env.CALLBACK_PDF_INDEX = value;
  try {
    return body();
  } finally {
    if (previous === undefined) delete process.env.CALLBACK_PDF_INDEX;
    else process.env.CALLBACK_PDF_INDEX = previous;
  }
}

// join(), not resolve(): on Windows resolve() adds the drive and resolveWorkspaceRoot() does not.
const WORKSPACE = join('/ws');

{
  const root = resolveWorkspaceRoot(join(WORKSPACE, 'data', 'applications.md'));
  if (root === WORKSPACE) pass('data/ layout: workspace root is the tracker\'s parent directory');
  else fail(`data/ layout: expected ${WORKSPACE}, got ${root}`);
}

{
  const root = resolveWorkspaceRoot(join(WORKSPACE, 'applications.md'));
  if (root === WORKSPACE) pass('root layout: workspace root is the tracker\'s own directory');
  else fail(`root layout: expected ${WORKSPACE}, got ${root}`);
}

withPdfIndexEnv(undefined, () => {
  const fromData = resolvePdfIndexPath(join(WORKSPACE, 'data', 'applications.md'));
  const fromRoot = resolvePdfIndexPath(join(WORKSPACE, 'applications.md'));
  const expected = join(WORKSPACE, 'data', 'pdf-index.tsv');
  if (fromData === expected && fromRoot === expected) {
    pass('manifest resolves under the tracker\'s workspace in both layouts');
  } else {
    fail(`manifest path wrong: data-layout=${fromData} root-layout=${fromRoot} expected=${expected}`);
  }
});

withPdfIndexEnv('/elsewhere/custom-index.tsv', () => {
  const resolved = resolvePdfIndexPath(join('/ws', 'data', 'applications.md'));
  if (resolved === '/elsewhere/custom-index.tsv') pass('CALLBACK_PDF_INDEX overrides the derived path');
  else fail(`override ignored: got ${resolved}`);
});

// Exact equality: a prefix match would accept a wrong file name.
withPdfIndexEnv(undefined, () => {
  const isolatedWorkspace = join('/tmp', 'callback-fixture');
  const resolved = resolvePdfIndexPath(join(isolatedWorkspace, 'data', 'applications.md'));
  const expected = join(isolatedWorkspace, 'data', 'pdf-index.tsv');
  if (resolved === expected) {
    pass('a redirected tracker resolves its own workspace manifest, not the install directory\'s');
  } else {
    const installManifest = join(process.cwd(), 'data', 'pdf-index.tsv');
    const leaked = resolved === installManifest ? " — that is the install directory's manifest" : '';
    fail(`expected ${expected}, got ${resolved}${leaked}`);
  }
});
