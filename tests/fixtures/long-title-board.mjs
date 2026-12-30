// Local-parser fixture board: one title with 30,000 spaces in it, and a plain job after it.
console.log(JSON.stringify([
  { title: `Software${' '.repeat(30_000)}Engineer`, url: 'https://example.invalid/jobs/1', company: 'Test Board', location: 'Remote' },
  { title: 'Software Engineer', url: 'https://example.invalid/jobs/2', company: 'Test Board', location: 'Remote' },
]));
