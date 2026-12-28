// A local-parser board for tests/scan-dedup-requisition.test.mjs: one title as two Workday requisitions.
const ROLE = 'Programmer Analyst I';
const BASE = 'https://ubc.wd10.myworkdayjobs.com/ubcstaffjobs/job/UBC-Vancouver-Campus---Vancouver-BC-Canada';

console.log(JSON.stringify([
  { title: ROLE, url: `${BASE}/Programmer-Analyst-I_JR25919`, company: 'UBC', location: 'UBC Vancouver Campus - Vancouver, BC, Canada' },
  { title: ROLE, url: `${BASE}/Programmer-Analyst-I_JR25853`, company: 'UBC', location: 'UBC Vancouver Campus - Vancouver, BC, Canada' },
]));
