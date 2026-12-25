// tests/private-host-guards.test.mjs: the guard that judges a URL by its host
// refuses the bracketed IPv6 and other private spellings.
//
// URL.hostname keeps its brackets ('[::1]'), so a comparison with '::1' never
// matches, and a DNS answer says nothing about a literal. The guard judges an IP
// literal with engine/providers/_ip-guard.mjs isBlockedAddress, brackets stripped.
import { pass, fail } from './helpers.mjs';
import { isIP } from 'node:net';
import { setHostResolver, validateUrlSecurity } from '../engine/liveness-browser.mjs';
console.log('\nprivate-host guards — bracketed IPv6 and the rest of private space');

const PRIVATE = [
  // The six URLs of the report, in its order.
  'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::]/', 'http://0.0.0.0/',
  // The same ranges, other members and spellings.
  'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[fc00::1]/', 'http://[febf::1]/',
  'http://[0:0:0:0:0:0:0:1]/', 'http://[::7f00:1]/', 'http://0.1.2.3/', 'http://100.64.0.1/', 'http://100.127.255.254/',
  'http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:8080/', 'http://2130706433/',
];
const PUBLIC = ['https://jobs.example/job', 'http://8.8.8.8/', 'http://100.128.0.1/', 'http://[2606:4700::1111]/'];

const refuses = async (url) => { try { await validateUrlSecurity(url); return false; } catch { return true; } };

// A literal answers with itself, as dns.lookup does; no test touches the network.
const restore = setHostResolver(async (host) => (isIP(host) ? [host] : { 'jobs.example': ['93.184.215.14'] }[host] ?? []));
try {
  const missed = [];
  for (const url of PRIVATE) if (!(await refuses(url))) missed.push(url);
  if (missed.length === 0) pass(`validateUrlSecurity refuses all ${PRIVATE.length} private spellings`);
  else fail(`validateUrlSecurity let through ${missed.join(' ')}`);
  const blocked = [];
  for (const url of PUBLIC) if (await refuses(url)) blocked.push(url);
  if (blocked.length === 0) pass('validateUrlSecurity lets public hosts through');
  else fail(`validateUrlSecurity refused public ${blocked.join(' ')}`);
} finally {
  restore();
}
