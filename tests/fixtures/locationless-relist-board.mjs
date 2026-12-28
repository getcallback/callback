// A local-parser board for the bare company+role key, which matches every city in both directions.
// Without FIXTURE_RELIST it posts /3001 in London. `locationless` posts the same role as /3002 with no
// location, which must be merged. `different` posts it in Dublin, which must be added.
const ROLE = 'Strategic Finance Manager';
const COMPANY = 'Fixture Defense';
const mode = process.env.FIXTURE_RELIST || '';

const job = mode === 'locationless'
  ? { url: 'https://boards.example.com/fixture/3002' }
  : mode === 'different'
    ? { url: 'https://boards.example.com/fixture/3002', location: 'Dublin, IE' }
    : { url: 'https://boards.example.com/fixture/3001', location: 'London, UK' };

console.log(JSON.stringify([{ title: ROLE, company: COMPANY, ...job }]));
