// The person's own mail address in a tracker note is not a contact.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nextractContacts — exclude the candidate\'s own addresses');
try {
  const { extractContacts, loadSelfIdentities } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const self = new Set(['me@work.example']);

  const mine = extractContacts('searched both accounts (personal + me@work.example) for this thread', self);
  if (mine.length === 0) pass('a note citing the candidate\'s own address yields no contact');
  else fail(`self-mention produced ${JSON.stringify(mine)}`);

  const theirs = extractContacts('recruiter Dana (dana@acme.example) said they would call', self);
  if (theirs.length === 1 && theirs[0].email === 'dana@acme.example') pass('a real counterparty address is still extracted');
  else fail(`real contact produced ${JSON.stringify(theirs)}`);

  const mixed = extractContacts('mailed dana@acme.example from me@work.example', self);
  if (mixed.length === 1 && mixed[0].email === 'dana@acme.example') pass('only the counterparty survives when both appear');
  else fail(`mixed note produced ${JSON.stringify(mixed)}`);

  const upper = extractContacts('cc ME@Work.Example on the thread', self);
  if (upper.length === 0) pass('self matching is case-insensitive');
  else fail(`uppercase self-mention produced ${JSON.stringify(upper)}`);

  const none = extractContacts('mailed dana@acme.example from me@work.example', new Set());
  if (none.length === 2) pass('with no identities configured, nothing is filtered (unchanged behaviour)');
  else fail(`empty identity set produced ${JSON.stringify(none)}`);

  if (loadSelfIdentities('/nonexistent/profile.yml').size === 0) pass('an absent profile yields no identities rather than throwing');
  else fail('absent profile did not yield an empty set');

  // A mapping instead of a list would throw at import time and take the module down.
  const { mkdtempSync, writeFileSync } = await import('fs');
  const { tmpdir } = await import('os');
  const dir = mkdtempSync(join(tmpdir(), 'self-ids-'));
  const profile = join(dir, 'profile.yml');

  writeFileSync(profile, 'candidate:\n  email: a@b.c\n  alternate_emails: { work: me@x.y }\n');
  let mapped;
  try {
    mapped = loadSelfIdentities(profile);
    pass('a mapping under alternate_emails does not throw');
  } catch (err) {
    fail(`a mapping under alternate_emails threw: ${err.message}`);
  }
  if (mapped && mapped.size === 1 && mapped.has('a@b.c')) pass('the malformed key is ignored and candidate.email still loads');
  else fail(`mapping case produced ${mapped && [...mapped]}`);

  writeFileSync(profile, 'candidate:\n  email: a@b.c\n  alternate_emails:\n    - me@x.y\n');
  const listed = loadSelfIdentities(profile);
  if (listed.size === 2 && listed.has('me@x.y')) pass('a proper list of alternate_emails is read');
  else fail(`list case produced ${[...listed]}`);
} catch (err) {
  fail(`self-contact suite threw: ${err.message}`);
}
