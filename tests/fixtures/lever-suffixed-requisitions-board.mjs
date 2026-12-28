// Local parser fixture for scan-dedup-requisition.test.mjs: on Lever, ABC123-1 and ABC123-2 are two
// requisitions, not Workday's repost suffix. No network.
const BASE = 'https://jobs.lever.co/acme';

console.log(JSON.stringify([
  { title: 'Engineer - req ABC123-1', url: `${BASE}/a1`, company: 'Acme', location: 'Vancouver, BC' },
  { title: 'Engineer - req ABC123-2', url: `${BASE}/a2`, company: 'Acme', location: 'Vancouver, BC' },
]));
