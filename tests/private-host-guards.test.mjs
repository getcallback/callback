// URL.hostname keeps the brackets of an IPv6 literal, so private spellings must be judged without them.
import { pass, fail } from './helpers.mjs';
import { isIP } from 'node:net';
import { setHostResolver, validateUrlSecurity } from '../engine/liveness-browser.mjs';
console.log('\nprivate-host guards — bracketed IPv6 and the rest of private space');

const PRIVATE = [
  'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::]/', 'http://0.0.0.0/',
  'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[fc00::1]/', 'http://[febf::1]/',
  'http://[0:0:0:0:0:0:0:1]/', 'http://[::7f00:1]/', 'http://0.1.2.3/', 'http://100.64.0.1/', 'http://100.127.255.254/',
  'http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:8080/', 'http://2130706433/',
];
const PUBLIC = ['https://jobs.example/job', 'http://8.8.8.8/', 'http://100.128.0.1/', 'http://[2606:4700::1111]/'];

const refuses = async (url) => { try { await validateUrlSecurity(url); return false; } catch { return true; } };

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
