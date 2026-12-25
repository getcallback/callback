// README.md promises that Callback never applies for anyone. It is the line edits weaken first: a word like
// "automatically" or "unless" turns a promise into a default.

import { readFileSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';

const promise = readFileSync(join(ROOT, 'README.md'), 'utf8').match(/^## What it never does\n+- (.+)$/m)?.[1] ?? '';
if (/^Press Submit, send a message\b/.test(promise) && !/\b(usually|generally|normally|typically|by default|unless|without your permission|automatically|by itself)\b/i.test(promise)) pass('README.md: says Callback never applies for you, without a hedge');
else fail('README.md: the promise never to apply is missing or hedged');
