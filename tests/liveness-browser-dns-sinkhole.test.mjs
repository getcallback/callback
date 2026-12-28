// tests/liveness-browser-dns-sinkhole.test.mjs: DNS filters answer a blocked name with 0.0.0.0 or ::
// (Pi-hole does by default). That is refused, but says nothing about the page.
import { pass, fail } from './helpers.mjs';
import { setHostResolver, validateUrlSecurity } from '../engine/liveness-browser.mjs';

console.log('\nliveness-browser — DNS filter answers');

const ANSWERS = {
  // A filter's answer, for both address families or IPv4 only.
  'analytics.example': ['0.0.0.0', '::'],
  'pixel.example': ['0.0.0.0'],
  // NordVPN's Threat Protection answers from 192.0.0.0/24, which no host is given.
  'nordvpn-blocked.example': ['192.0.0.88'],
  // The same answer next to its DNS64 form, on an IPv6-only network.
  'nordvpn-dns64.example': ['192.0.0.88', '64:ff9b::c000:58'],
  // Next door to that block, but ordinary LAN space: still a guard hit.
  'lan.example': ['192.168.0.88'],
  'loopback-too.example': ['0.0.0.0', '127.0.0.1'],
};

const restore = setHostResolver(async (hostname) => ANSWERS[hostname] ?? []);
try {
  for (const [host, tagged] of [
    ['analytics.example', true], ['pixel.example', true], ['nordvpn-blocked.example', true], ['nordvpn-dns64.example', true],
    ['lan.example', false], ['loopback-too.example', false],
  ]) {
    let error = null;
    try {
      await validateUrlSecurity(`https://${host}/`);
    } catch (err) {
      error = err;
    }
    const tag = error?.livenessCode;
    if (error?.message === `Access denied: Egress guard blocked private target IP ${ANSWERS[host][0]}`
        && (tagged ? tag === 'dns_sinkhole' : tag === undefined)) {
      pass(`validateUrlSecurity refuses ${ANSWERS[host].join(' and ')}${tagged ? ', tagged dns_sinkhole' : ', untagged'}`);
    } else {
      fail(`validateUrlSecurity on ${ANSWERS[host].join(' and ')}: ${error ? `${error.message} (livenessCode ${tag})` : 'allowed'}`);
    }
  }
} finally {
  // A leaked stub would answer later suites.
  restore();
}
