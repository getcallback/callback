// A Cloudflare challenge long enough to pass the length floor must fail as bot_challenge,
// not come back as the JD.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

console.log('\nbrowser-extract.mjs — a Cloudflare challenge page is not a JD');

const dir = mkdtempSync(join(tmpdir(), 'browser-extract-challenge-'));
const fake = join(dir, 'fake-playwright.mjs');
writeFileSync(fake, `
const page = JSON.parse(process.env.FAKE_PAGE);
const tab = {
  goto: async () => ({ status: () => page.status, url: () => page.url }),
  waitForTimeout: async () => {},
  url: () => page.url,
  evaluate: async () => page.raw,
};
export const chromium = {
  launch: async () => ({
    newContext: async () => ({ route: async () => {}, newPage: async () => tab }),
    close: async () => {},
  }),
};
`);
const hooks = join(dir, 'hooks.mjs');
writeFileSync(hooks, `
const FAKE = ${JSON.stringify(pathToFileURL(fake).href)};
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'playwright') return { url: FAKE, shortCircuit: true };
  return nextResolve(specifier, context);
}
`);
const register = join(dir, 'register.mjs');
writeFileSync(register, `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(hooks).href)});\n`);

const URL_ = 'https://careers.example.com/jobs/1';
const CHALLENGE_BODY = `Humans only\n\n${'Please wait while we check that your browser can reach careers.example.com securely. '.repeat(9)}\nRay ID: 8f2c0a1b2c3d4e5f`;
const JD_BODY = `Senior Platform Engineer\n\n${'You will own the infrastructure that runs our payments platform, from provisioning to deployment. '.repeat(5)}`;

function extract(status, pageTitle, h1, body) {
  const raw = { title: h1, text: body, anchors: [], jsonLdDescription: '', jsonLdTitle: '', bodyText: body, pageTitle };
  const r = spawnSync(NODE, ['--import', pathToFileURL(register).href, join(ROOT, 'engine/browser-extract.mjs'), URL_], {
    cwd: dir, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, FAKE_PAGE: JSON.stringify({ status, url: URL_, raw }) },
  });
  // The first JSON line: newer Node adds a deprecation warning after it.
  let error = null;
  try { error = JSON.parse(r.stderr.split('\n').find((l) => l.startsWith('{')) || 'null'); } catch { /* not JSON */ }
  return { status: r.status, stdout: r.stdout, error };
}

try {
  for (const [status, title] of [[503, 'Just a moment...'], [503, 'Attention Required! | Cloudflare']]) {
    const r = extract(status, title, 'Humans only', CHALLENGE_BODY);
    if (r.status === 1 && r.stdout === '' && r.error?.code === 'bot_challenge') {
      pass(`HTTP ${status} "${title}" fails with bot_challenge instead of emitting the page as the JD`);
    } else {
      fail(`HTTP ${status} "${title}": exit ${r.status}, stdout ${JSON.stringify(r.stdout.slice(0, 120))}, error ${JSON.stringify(r.error)}`);
    }
  }

  const passed = extract(200, 'Just a moment...', 'Humans only', CHALLENGE_BODY);
  if (passed.status === 0 && JSON.parse(passed.stdout || '{}').text) pass('a 200 page is not judged by its title');
  else fail(`a 200 page was refused: exit ${passed.status}, error ${JSON.stringify(passed.error)}`);

  // A refusal is final.
  for (const refusal of [401, 403, 429]) {
    const r = extract(refusal, 'Senior Platform Engineer | Acme Careers', 'Senior Platform Engineer', JD_BODY);
    if (r.status === 1 && r.stdout === '' && r.error?.code === 'access_blocked') pass(`HTTP ${refusal} fails with access_blocked, and nothing on the page is read`);
    else fail(`HTTP ${refusal}: exit ${r.status}, stdout ${JSON.stringify(r.stdout.slice(0, 160))}, error ${JSON.stringify(r.error)}`);
  }
} catch (e) {
  fail(`browser-extract challenge test crashed: ${e.message}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
