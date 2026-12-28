// A plus-addressed email (`name+token@reply.domain`, as recruiting platforms send) must not be cut at the `+`.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nextractContacts — plus-addressed relays');
try {
  const { extractContacts } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const first = (notes) => extractContacts(notes)[0]?.email;

  const cases = [
    ['CutShort-style reply relay', 'reply to recruiter+a1b2c3d4e5f60718293a4b5c6d7e8f90@reply.cutshort.io', 'recruiter+a1b2c3d4e5f60718293a4b5c6d7e8f90@reply.cutshort.io'],
    ['Greenhouse-style token', 'mail jobs+ref123@greenhouse.io', 'jobs+ref123@greenhouse.io'],
    ['plain address unchanged', 'recruiter dana@acme.example replied', 'dana@acme.example'],
    ['dots and dashes still fine', 'contact first.last-name@sub.acme.example', 'first.last-name@sub.acme.example'],
  ];
  for (const [label, notes, want] of cases) {
    const got = first(notes);
    if (got === want) pass(`${label}: ${want}`);
    else fail(`${label}: expected ${want}, got ${got}`);
  }

  // The whole address: `!==` against the cut form would also pass for '' or undefined.
  const got = first('reply to recruiter+a1b2@reply.cutshort.io');
  if (got === 'recruiter+a1b2@reply.cutshort.io') {
    pass('the plus-addressed relay is captured whole');
  } else if (got === 'a1b2@reply.cutshort.io') {
    fail('address was truncated at the plus again');
  } else {
    fail(`expected recruiter+a1b2@reply.cutshort.io, got ${JSON.stringify(got)}`);
  }
} catch (err) {
  fail(`plus-addressing suite threw: ${err.message}`);
}
