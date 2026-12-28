// A local-parser fixture that re-lists one role at a new URL. FIXTURE_RELIST=reordered gives
// the same cities in another order (a duplicate, since providers build the string from an
// array); =different gives Berlin, which must still be added.
const ROLE = 'Strategic Finance Manager';
const COMPANY = 'Fixture Defense';
const mode = process.env.FIXTURE_RELIST || '';

const job = mode === 'reordered'
  ? { url: 'https://boards.example.com/fixture/2002', location: 'Dublin, IE | London, UK' }
  : mode === 'different'
    ? { url: 'https://boards.example.com/fixture/2002', location: 'Berlin, DE' }
    : { url: 'https://boards.example.com/fixture/2001', location: 'London, UK | Dublin, IE' };

console.log(JSON.stringify([{ title: ROLE, company: COMPANY, ...job }]));
