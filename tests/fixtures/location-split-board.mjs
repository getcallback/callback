// A local-parser board for scan-filtered-offers-recorded.test.mjs: one role inside the location filter, one outside.
// The titles differ so that the company and role key does not dedup them.
console.log(JSON.stringify([
  { title: 'Strategic Finance Manager', url: 'https://boards.example.com/fixture/2001', company: 'Fixture Defense', location: 'Berlin, Germany' },
  { title: 'Strategic Finance Analyst', url: 'https://boards.example.com/fixture/2002', company: 'Fixture Defense', location: 'Bengaluru, India' },
]));
