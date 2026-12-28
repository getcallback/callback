// tests/confirm-at-employer.test.mjs — confirm-at-employer.mjs.
//
// One case per step, from no employer name to a title matched on the company's
// board. No network: the board lister and the probe candidates are injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmAtEmployer,
  makeBoardLister,
  titleSimilarity,
  titleContains,
  boardOfPosting,
  knownBoards,
  companySlugs,
} from '../engine/confirm-at-employer.mjs';
import { markTruncated } from '../engine/lib/board-truncation.mjs';

const AGG = 'https://www.linkedin.com/jobs/view/4000000001/';
const HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\tfingerprint\tposted_at\ttrust_score\ttrust_flags\tnormalized_company\n';

// A fake ATS: boards by careers URL, every call recorded.
function fakeBoards(boards) {
  const calls = [];
  const listBoard = async (url) => { calls.push(url); return boards[url] ?? null; };
  return { listBoard, calls };
}

test('step 1: no employer name → unidentified, nothing is probed', async () => {
  for (const company of ['', '?', 'Confidential']) {
    const r = await confirmAtEmployer({ company, title: 'PM' }, { listBoard: async () => assert.fail('probed') });
    assert.equal(r.verdict, 'unidentified', company);
  }
});

test('step 2a: a board from portals.yml is read first, and a matching title is found', async () => {
  const portalsText = 'tracked_companies:\n  - name: Acme GmbH\n    careers_url: https://jobs.ashbyhq.com/acme\n';
  const { listBoard, calls } = fakeBoards({ 'https://jobs.ashbyhq.com/acme': [
    { title: 'Senior Product Manager (f/m/d)', url: 'https://jobs.ashbyhq.com/acme/9' },
    { title: 'Data Engineer', url: 'https://jobs.ashbyhq.com/acme/8' },
  ] });
  const r = await confirmAtEmployer({ company: 'Acme', title: 'Sr. Product Manager (m/w/d)' }, {
    portalsText, listBoard, candidates: () => assert.fail('no probing when a board is known'),
  });
  assert.equal(r.verdict, 'found');
  assert.equal(r.employerUrl, 'https://jobs.ashbyhq.com/acme/9');
  assert.deepEqual(calls, ['https://jobs.ashbyhq.com/acme']);
});

test('step 2b: an ATS link of the same company in scan history gives the board', () => {
  const historyText = HEADER
    + 'https://jobs.ashbyhq.com/acme/1\t2026-10-01\tashby\tPM\tAcme GmbH\tadded\t\t\t\t\t\tacme\n'
    + `${AGG}\t2026-10-02\tlinkedin\tPM\tAcme\tadded\t\t\t\t\t\tacme\n`
    + 'https://jobs.lever.co/other/1\t2026-10-02\tlever\tPM\tOther\tadded\t\t\t\t\t\tother\n';
  assert.deepEqual(knownBoards('Acme', { historyText }), ['https://jobs.ashbyhq.com/acme']);
});

test('step 2c: with no known board, every probe candidate is tried and each board is listed once', async () => {
  const { listBoard, calls } = fakeBoards({
    'https://job-boards.greenhouse.io/acme-labs': [{ title: 'Data Engineer', url: 'https://job-boards.greenhouse.io/acme-labs/jobs/1' }],
    'https://acme-labs.jobs.personio.de': [{ title: 'Product Owner', url: 'https://acme-labs.jobs.personio.de/job/7' }],
  });
  const candidates = ['https://job-boards.greenhouse.io/acme-labs', 'https://acme-labs.jobs.personio.de', 'https://jobs.lever.co/acme-labs'];
  const r = await confirmAtEmployer({ company: 'Acme Labs GmbH', title: 'Product Owner (m/w/d)' }, {
    listBoard, candidates: () => candidates,
  });
  assert.equal(r.verdict, 'found', 'the first board with jobs does not stop the search on the others');
  assert.equal(r.match, 'exact');
  assert.equal(r.board, 'https://acme-labs.jobs.personio.de');
  assert.deepEqual([...calls].sort(), [...candidates].sort(), 'each candidate listed once');
});

test('step 2c: an answered empty board is a board, and a probed board never establishes absence', async () => {
  const r = await confirmAtEmployer({ company: 'Acme', title: 'Product Owner' }, {
    listBoard: async (u) => (u === 'https://jobs.ashbyhq.com/acme' ? [] : null), 
    candidates: () => ['https://jobs.ashbyhq.com/acme', 'https://jobs.lever.co/acme'],
  });
  assert.equal(r.verdict, 'board_without_role');
  assert.equal(r.board, 'https://jobs.ashbyhq.com/acme');
  assert.equal(r.complete, false);
});

test('a Greenhouse body without a jobs array is no answer, not an empty board', async () => {
  const malformed = makeBoardLister({ fetchJson: async () => ({ message: 'not a board' }) });
  assert.equal(await malformed('https://job-boards.greenhouse.io/acme', 'Acme'), null, 'a malformed board never becomes a probed board');
  const empty = makeBoardLister({ fetchJson: async () => ({ jobs: [] }) });
  assert.deepEqual(await empty('https://job-boards.greenhouse.io/acme', 'Acme'), [], 'a real empty board stays an answer');
});

test('step 3: a board read only in part does not establish absence', async () => {
  const portalsText = 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.lever.co/acme\n';
  const partial = markTruncated([{ title: 'Recruiter', url: 'https://jobs.lever.co/acme/1' }], 'cap');
  const r = await confirmAtEmployer({ company: 'Acme', title: 'Product Owner' }, { portalsText, listBoard: async () => partial });
  assert.equal(r.verdict, 'board_without_role');
  assert.equal(r.complete, false);
  const whole = await confirmAtEmployer({ company: 'Acme', title: 'Product Owner' }, {
    portalsText, listBoard: async () => [{ title: 'Recruiter', url: 'https://jobs.lever.co/acme/1' }] });
  assert.equal(whole.complete, true, 'a known board read whole');
});

test('step 2d: no board anywhere → no_board', async () => {
  const r = await confirmAtEmployer({ company: 'Acme', title: 'PM' }, {
    listBoard: async () => null, candidates: () => ['https://jobs.ashbyhq.com/acme'],
  });
  assert.equal(r.verdict, 'no_board');
});

test('step 3: the one board title that contains ours is found as a contained match', async () => {
  const portalsText = 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.ashbyhq.com/acme\n';
  const { listBoard } = fakeBoards({ 'https://jobs.ashbyhq.com/acme': [
    { title: 'Senior Product Manager, Payments Platform', url: 'https://jobs.ashbyhq.com/acme/5' },
    { title: 'Office Manager', url: 'https://jobs.ashbyhq.com/acme/6' },
  ] });
  const r = await confirmAtEmployer({ company: 'Acme', title: 'Senior Product Manager' }, { portalsText, listBoard });
  assert.equal(r.verdict, 'found');
  assert.equal(r.match, 'contained');
  assert.equal(r.employerUrl, 'https://jobs.ashbyhq.com/acme/5');
});

test('step 3: the board lists other roles → board_without_role with the nearest three', async () => {
  const portalsText = 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.ashbyhq.com/acme\n';
  const jobs = ['Product Designer', 'Product Marketing Manager', 'Backend Engineer', 'Recruiter']
    .map((t, i) => ({ title: t, url: `https://jobs.ashbyhq.com/acme/${i}` }));
  const { listBoard } = fakeBoards({ 'https://jobs.ashbyhq.com/acme': jobs });
  const r = await confirmAtEmployer({ company: 'Acme', title: 'Product Manager Identity' }, { portalsText, listBoard });
  assert.equal(r.verdict, 'board_without_role');
  assert.equal(r.near.length, 3);
  assert.equal(r.near[0].title, 'Product Marketing Manager');
  assert.equal(r.employerUrl, '');
});

test('step 3: a two-word title is not matched to a longer one, and several near titles are not a match', async () => {
  const portalsText = 'tracked_companies:\n  - name: Acme\n    careers_url: https://jobs.ashbyhq.com/acme\n';
  const { listBoard } = fakeBoards({ 'https://jobs.ashbyhq.com/acme': [
    { title: 'Product Manager - Realtime', url: 'https://jobs.ashbyhq.com/acme/1' },
    { title: 'Senior Product Manager Payments', url: 'https://jobs.ashbyhq.com/acme/2' },
    { title: 'Senior Product Manager Payments', url: 'https://jobs.ashbyhq.com/acme/3' },
    { title: 'Senior Product Manager Identity', url: 'https://jobs.ashbyhq.com/acme/4' },
  ] });
  const two = await confirmAtEmployer({ company: 'Acme', title: 'Product Manager' }, { portalsText, listBoard });
  assert.equal(two.verdict, 'board_without_role');
  const many = await confirmAtEmployer({ company: 'Acme', title: 'Senior Product Manager Platform' }, { portalsText, listBoard });
  assert.equal(many.verdict, 'board_without_role', 'two different near titles: the agent decides');
  assert.deepEqual(many.near.map((n) => n.title), ['Senior Product Manager Payments', 'Senior Product Manager Identity', 'Product Manager - Realtime'], 'nearest titles listed once each');
});

test('title matching ignores gender tags and Sr./Senior, and needs three words to contain', () => {
  assert.equal(titleSimilarity('Sr. Product Manager (m/w/x)', 'Senior Product Manager (f/m/d)'), 1);
  assert.ok(titleSimilarity('Product Owner Traffic Domain (m/f/d)', 'SEO Marketing Manager') < 0.3);
  assert.ok(titleContains('Sr. Product Manager (m/w/x), Circular Supply Chain', 'Sr. Product Manager (m/w/x)'));
  assert.ok(!titleContains('Product Manager (Post-Sales)', 'Product Manager'), 'two words are too generic');
});

test('boardOfPosting maps posting links to the board the providers read', () => {
  assert.equal(boardOfPosting('https://boards.greenhouse.io/grover/jobs/8042949003'), 'https://job-boards.greenhouse.io/grover');
  assert.equal(boardOfPosting('https://job-boards.eu.greenhouse.io/acme/jobs/123'), 'https://job-boards.eu.greenhouse.io/acme');
  assert.equal(boardOfPosting('https://jobs.ashbyhq.com/prior-labs/9d27aa'), 'https://jobs.ashbyhq.com/prior-labs');
  assert.equal(boardOfPosting('https://jobs.lever.co/acme/abc-123'), 'https://jobs.lever.co/acme');
  assert.equal(boardOfPosting('https://acme.jobs.personio.de/job/1140517?language=de'), 'https://acme.jobs.personio.de');
  assert.equal(boardOfPosting('https://acme.recruitee.com/o/pm'), 'https://acme.recruitee.com');
  assert.equal(boardOfPosting(AGG), '');
});

test('companySlugs drops legal suffixes and gives hyphenated and joined forms', () => {
  assert.deepEqual(companySlugs('Acme Labs GmbH'), ['acme-labs', 'acmelabs']);
  assert.deepEqual(companySlugs('Foo (m/w/d) AG'), ['foo']);
  assert.deepEqual(companySlugs('Café Müller'), ['cafe-muller', 'cafemuller'], 'accents folded, not dropped');
});
