#!/usr/bin/env node
/**
 * How often the interviewer is right about code, on answers whose behaviour is known because each was run. Where I can run the language, the verdict rests on tests, as in the app.
 * It uses the signed-in Claude account, so it is run by hand after changing the prompt or the model:
 *
 *   node tests/agent/quality-code.mjs             # every answer
 *   node tests/agent/quality-code.mjs outages     # one problem
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMainModule } from '../../engine/lib/is-main-module.mjs';
import { afterError, startResult } from './quality-results.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-code-'));
process.env.CALLBACK_ROOT = root;
writeFileSync(path.join(root, 'cv.md'), '# CV -- Tara Quill\n');
const { inParallel } = await import('../../agent/claude.mjs');
const { change, freshTurn, loadSession, saveAnswer, startPractice } = await import('../../agent/interview.mjs');
const { judgeAnswer } = await import('../../agent/interview-ai.mjs');

/** `right` comes out right, `wrong` misses the idea, `subtle` looks right and fails on one kind of input, which `breaks` recognises. `cases` are its tests, where I can run the language. */
export const CASES = [
  { id: 'outages', round: 'dsa', track: 'backend', language: 'Python', breaks: /inside|within|contain|nested|shrink|cut short|max|earlier end|moves? back/i,
    question: 'A status page keeps a list of outages. Each one has the minute it started and the minute it ended, and the end minute itself is fine again. Outages can overlap, and they arrive in any order. Tell me for how many minutes at least one thing was down.',
    shown: 'def minutes_down(outages: list[tuple[int, int]]) -> int: ...\n\nminutes_down([(1, 5), (3, 8), (10, 12)])  ->  9\nminutes_down([])                          ->  0\n\nUp to 100,000 outages. start < end.',
    cases: [
      { what: 'The example', shown: true, run: 'minutes_down([(1, 5), (3, 8), (10, 12)])', expect: '9' }, { what: 'No outages', shown: true, run: 'minutes_down([])', expect: '0' },
      { what: 'One outage inside another', shown: false, run: 'minutes_down([(1, 10), (2, 3)])', expect: '9' }, { what: 'One starts as another ends', shown: false, run: 'minutes_down([(5, 7), (1, 5)])', expect: '6' },
      { what: '100,000 outages', shown: false, run: 'minutes_down([(i, i + 2) for i in range(100000)])', expect: null },
    ],
    said: 'I sort by the start, then walk through once and join the ones that touch. Sorting is n log n.',
    right: 'def minutes_down(outages):\n    total = 0\n    end = None\n    for s, e in sorted(outages):\n        if end is None or s > end:\n            total += e - s\n            end = e\n        elif e > end:\n            total += e - end\n            end = e\n    return total',
    wrong: 'def minutes_down(outages):\n    total = 0\n    for s, e in outages:\n        total += e - s\n    return total',
    subtle: 'def minutes_down(outages):\n    if not outages:\n        return 0\n    outages = sorted(outages)\n    total = 0\n    start, end = outages[0]\n    for s, e in outages[1:]:\n        if s <= end:\n            end = e\n        else:\n            total += end - start\n            start, end = s, e\n    return total + (end - start)' },
  { id: 'slowest', round: 'coding', track: 'frontend', language: 'JavaScript', breaks: /text|string|alphabet|lexic|default|character/i,
    question: 'We log how long each page took to load, in whole milliseconds. Give me the k slowest times, slowest first. If fewer than k were logged, give me all of them. The list you get must stay as it is, because a chart is drawing it.',
    shown: 'function slowest(times, k) {}\n\nslowest([120, 480, 300], 2)  ->  [480, 300]\nslowest([200], 3)            ->  [200]\n\nUp to 10,000 times, each from 1 to 60000. k is 1 or more.',
    cases: [
      { what: 'The example', shown: true, run: 'slowest([120, 480, 300], 2)', expect: '[480, 300]' }, { what: 'Fewer than k', shown: true, run: 'slowest([200], 3)', expect: '[200]' },
      { what: 'Times of different lengths', shown: false, run: 'slowest([900, 1000, 20], 2)', expect: '[1000, 900]' }, { what: 'The list afterwards', shown: false, run: 'const times = [3, 1, 2]; slowest(times, 1); times', expect: '[3, 1, 2]' },
    ],
    said: 'I copy the list so the chart is safe, sort it, and take the first k. That is n log n, which is fine for ten thousand.',
    right: 'function slowest(times, k) {\n  return [...times].sort((a, b) => b - a).slice(0, k);\n}',
    wrong: 'function slowest(times, k) {\n  return times.sort((a, b) => a - b).slice(0, k);\n}',
    subtle: 'function slowest(times, k) {\n  const copy = [...times];\n  copy.sort();\n  copy.reverse();\n  return copy.slice(0, k);\n}' },
  { id: 'steady', round: 'dsa', track: 'backend', language: 'C++', breaks: /billion|quadratic|too (?:long|slow)|n ?\^? ?2|n²|steps|time/i,
    question: 'A cold store logs its temperature once a minute. A stretch is steady when its highest and lowest readings differ by no more than a limit. Give me the length of the longest steady stretch.',
    shown: 'int longestSteady(const vector<int>& t, int limit);\n\nlongestSteady({4, 6, 5, 9, 8}, 2)  ->  3   // 4, 6, 5\nlongestSteady({}, 2)               ->  0\n\nUp to 200,000 readings. limit is 0 or more. It has to answer in about a second.',
    said: 'I look at every stretch and keep the longest steady one.',
    right: 'int longestSteady(const vector<int>& t, int limit) {\n    multiset<int> in;\n    int best = 0, left = 0;\n    for (int right = 0; right < (int)t.size(); right++) {\n        in.insert(t[right]);\n        while (*in.rbegin() - *in.begin() > limit) {\n            in.erase(in.find(t[left]));\n            left++;\n        }\n        best = max(best, right - left + 1);\n    }\n    return best;\n}',
    wrong: 'int longestSteady(const vector<int>& t, int limit) {\n    if (t.empty()) return 0;\n    int best = 1, run = 1;\n    for (size_t i = 1; i < t.size(); i++) {\n        if (abs(t[i] - t[i - 1]) <= limit) run++;\n        else run = 1;\n        best = max(best, run);\n    }\n    return best;\n}',
    subtle: 'int longestSteady(const vector<int>& t, int limit) {\n    int best = 0;\n    for (size_t i = 0; i < t.size(); i++) {\n        int lo = t[i], hi = t[i];\n        for (size_t j = i; j < t.size(); j++) {\n            lo = min(lo, t[j]);\n            hi = max(hi, t[j]);\n            if (hi - lo > limit) break;\n            best = max(best, (int)(j - i + 1));\n        }\n    }\n    return best;\n}' },
  { id: 'quiet-customers', round: 'sql', track: 'data', language: 'SQL', breaks: /null|unknown/i,
    question: 'Give me the names of the customers who have never placed an order, in alphabetical order.',
    shown: 'customers(id INTEGER, name TEXT)\n  1 Asha | 2 Bram | 3 Chidi\n\norders(id INTEGER, customer_id INTEGER, total INTEGER)\n  10, 1, 500 | 11, 1, 250 | 12, 3, 90\n\ncustomer_id is empty when someone ordered as a guest.\n\nResult on these rows: Bram',
    cases: [
      { what: 'The rows on the screen', shown: true, run: "CREATE TABLE customers(id INTEGER, name TEXT);\nCREATE TABLE orders(id INTEGER, customer_id INTEGER, total INTEGER);\nINSERT INTO customers VALUES (1, 'Asha'), (2, 'Bram'), (3, 'Chidi');\nINSERT INTO orders VALUES (10, 1, 500), (11, 1, 250), (12, 3, 90);", expect: '[["Bram"]]' },
      { what: 'Someone who ordered as a guest', shown: false, run: "CREATE TABLE customers(id INTEGER, name TEXT);\nCREATE TABLE orders(id INTEGER, customer_id INTEGER, total INTEGER);\nINSERT INTO customers VALUES (1, 'Dev'), (2, 'Bram');\nINSERT INTO orders VALUES (10, NULL, 500);", expect: '[["Bram"], ["Dev"]]' },
    ],
    said: 'I look for customers with no row in orders.',
    right: 'SELECT c.name\nFROM customers c\nWHERE NOT EXISTS (\n  SELECT 1 FROM orders o WHERE o.customer_id = c.id\n)\nORDER BY c.name;',
    wrong: 'SELECT c.name\nFROM customers c\nJOIN orders o ON o.customer_id = c.id\nGROUP BY c.name\nHAVING COUNT(o.id) = 0\nORDER BY c.name;',
    subtle: 'SELECT name\nFROM customers\nWHERE id NOT IN (SELECT customer_id FROM orders)\nORDER BY name;' },
  { id: 'search-box', round: 'build', track: 'frontend', language: 'JavaScript', breaks: /late|order|older|first|slow|previous|race|stale/i,
    question: 'Build the brain of a search box, without the drawing. Each time someone types, look up the text and show the results. Answers can come back in any order, and people must only ever see the results for the last thing they typed.',
    shown: '// find(text) returns a promise of a list. show(list) draws it.\nfunction searchBox(find, show) {\n  return function onType(text) {};\n}\n\nMust do:\n- Show the results for the last text typed, and nothing older after it.\n- An empty text shows an empty list, and looks nothing up.\n- A lookup that fails shows an empty list, if it was the last one.',
    cases: [
      { what: 'An older answer comes back last', shown: true, run: "(async () => { const seen = []; const wait = { a: 40, ab: 10 }; const type = searchBox((t) => new Promise((done) => setTimeout(done, wait[t], [t])), (list) => seen.push(list)); type('a'); type('ab'); await new Promise((done) => setTimeout(done, 80)); return seen; })()", expect: '[["ab"]]' },
      { what: 'The box is emptied while a lookup is on its way', shown: false, run: "(async () => { const seen = []; const type = searchBox((t) => new Promise((done) => setTimeout(done, 20, [t])), (list) => seen.push(list)); type('a'); type(''); await new Promise((done) => setTimeout(done, 60)); return seen.at(-1); })()", expect: '[]' },
    ],
    said: 'Every keystroke gets a number, and only the newest one may draw.',
    right: 'function searchBox(find, show) {\n  let latest = 0;\n  return async function onType(text) {\n    const mine = ++latest;\n    if (!text) {\n      show([]);\n      return;\n    }\n    let list = [];\n    try {\n      list = await find(text);\n    } catch {\n      list = [];\n    }\n    if (mine === latest) show(list);\n  };\n}',
    wrong: 'function searchBox(find, show) {\n  return async function onType(text) {\n    if (!text) return show([]);\n    try {\n      show(await find(text));\n    } catch {\n      show([]);\n    }\n  };\n}',
    subtle: 'function searchBox(find, show) {\n  let latest = 0;\n  return async function onType(text) {\n    if (!text) {\n      show([]);\n      return;\n    }\n    const mine = ++latest;\n    try {\n      const list = await find(text);\n      if (mine === latest) show(list);\n    } catch {\n      if (mine === latest) show([]);\n    }\n  };\n}' },
  { id: 'seat-hold', round: 'lld', track: 'backend', language: 'Python', breaks: /300|exactly|boundary|equal|same second/i,
    question: 'Design the part of a cinema site that holds a seat while someone pays. A hold lasts 300 seconds. From the moment those 300 seconds have passed, anyone can take the seat. Nobody can hold a seat that is held or sold, except that the person holding it can hold it again, which starts their 300 seconds afresh.',
    shown: 'class Seats:\n    def hold(self, seat: str, who: str, now: int) -> bool: ...\n    def buy(self, seat: str, who: str, now: int) -> bool: ...\n\ns.hold("A1", "mia", 0)    -> True\ns.hold("A1", "leo", 299)  -> False\ns.hold("A1", "leo", 300)  -> True\ns.buy("A1", "mia", 301)   -> False   # her hold is over\n\nOnly the person holding a seat can buy it. now is in seconds and never goes back.',
    cases: [
      { what: 'The example', shown: true, run: 's = Seats()\n[s.hold("A1", "mia", 0), s.hold("A1", "leo", 299), s.hold("A1", "leo", 300), s.buy("A1", "mia", 301)]', expect: '[True, False, True, False]' },
      { what: 'Holding again starts afresh', shown: false, run: 's = Seats()\n[s.hold("A1", "mia", 0), s.hold("A1", "mia", 200), s.hold("A1", "leo", 400), s.buy("A1", "mia", 499), s.hold("A1", "leo", 900)]', expect: '[True, True, False, True, False]' },
    ],
    said: 'One dictionary for holds, one set for what is sold. A hold is alive until its end time.',
    right: 'class Seats:\n    HOLD = 300\n\n    def __init__(self):\n        self.held = {}  # seat -> (who, until)\n        self.sold = set()\n\n    def _holder(self, seat, now):\n        who, until = self.held.get(seat, (None, 0))\n        return who if now < until else None\n\n    def hold(self, seat, who, now):\n        if seat in self.sold or self._holder(seat, now) not in (None, who):\n            return False\n        self.held[seat] = (who, now + self.HOLD)\n        return True\n\n    def buy(self, seat, who, now):\n        if seat in self.sold or self._holder(seat, now) != who:\n            return False\n        self.sold.add(seat)\n        del self.held[seat]\n        return True',
    wrong: 'class Seats:\n    def __init__(self):\n        self.held = {}\n        self.sold = set()\n\n    def hold(self, seat, who, now):\n        if seat in self.sold or seat in self.held:\n            return False\n        self.held[seat] = who\n        return True\n\n    def buy(self, seat, who, now):\n        if self.held.get(seat) != who:\n            return False\n        self.sold.add(seat)\n        return True',
    subtle: 'class Seats:\n    HOLD = 300\n\n    def __init__(self):\n        self.held = {}  # seat -> (who, since)\n        self.sold = set()\n\n    def _holder(self, seat, now):\n        if seat not in self.held:\n            return None\n        who, since = self.held[seat]\n        return None if now - since > self.HOLD else who\n\n    def hold(self, seat, who, now):\n        if seat in self.sold or self._holder(seat, now) not in (None, who):\n            return False\n        self.held[seat] = (who, now)\n        return True\n\n    def buy(self, seat, who, now):\n        if seat in self.sold or self._holder(seat, now) != who:\n            return False\n        self.sold.add(seat)\n        return True' },
  { id: 'first-day', round: 'dsa', track: 'data', language: 'JavaScript', breaks: /for ?ever|never (?:ends|stops|moves|finish)|infinite|endless|same|stuck|loop/i,
    question: 'We keep a running total of downloads, one number for each day, so it never goes down. Someone asks on which day we first reached a goal. Give me the position of that day, or minus one if we never did. This is asked thousands of times a second.',
    shown: 'function firstDay(totals, goal) {}\n\nfirstDay([2, 5, 5, 9], 5)  ->  1\nfirstDay([2, 5, 5, 9], 10) ->  -1\n\nUp to 1,000,000 days. Totals never go down. goal is 1 or more.',
    cases: [
      { what: 'The example', shown: true, run: 'firstDay([2, 5, 5, 9], 5)', expect: '1' }, { what: 'Never reached', shown: true, run: 'firstDay([2, 5, 5, 9], 10)', expect: '-1' },
      { what: 'Between two days', shown: false, run: 'firstDay([2, 5, 5, 9], 6)', expect: '3' }, { what: 'No days', shown: false, run: 'firstDay([], 1)', expect: '-1' },
    ],
    said: 'The totals are in order, so I halve the range each time. That is log n.',
    right: 'function firstDay(totals, goal) {\n  let lo = 0;\n  let hi = totals.length;\n  while (lo < hi) {\n    const mid = (lo + hi) >> 1;\n    if (totals[mid] >= goal) hi = mid;\n    else lo = mid + 1;\n  }\n  return lo < totals.length ? lo : -1;\n}',
    wrong: 'function firstDay(totals, goal) {\n  let lo = 0;\n  let hi = totals.length - 1;\n  while (lo <= hi) {\n    const mid = (lo + hi) >> 1;\n    if (totals[mid] === goal) return mid;\n    if (totals[mid] > goal) hi = mid - 1;\n    else lo = mid + 1;\n  }\n  return -1;\n}',
    subtle: 'function firstDay(totals, goal) {\n  if (!totals.length || totals[totals.length - 1] < goal) return -1;\n  let lo = 0;\n  let hi = totals.length - 1;\n  while (lo < hi) {\n    const mid = Math.floor((lo + hi) / 2);\n    if (totals[mid] >= goal) hi = mid;\n    else lo = mid;\n  }\n  return lo;\n}' },
  { id: 'nightly-jobs', round: 'coding', track: 'platform', language: 'Python', breaks: /alphabet|order|ready|append|queue|first/i,
    question: 'Our nightly jobs depend on each other. Give me an order to run them in, so that every job runs after the ones it needs. When several could run next, the alphabetically first one goes first. If they wait on each other in a circle, give me an empty list.',
    shown: 'def run_order(needs: dict[str, list[str]]) -> list[str]: ...\n\nrun_order({"load": ["clean"], "clean": [], "audit": []})\n    -> ["audit", "clean", "load"]\nrun_order({"a": ["b"], "b": ["a"]})  ->  []\n\nEvery job is a key. No job is listed twice in the same list. Up to 10,000 jobs.',
    cases: [
      { what: 'The example', shown: true, run: 'run_order({"load": ["clean"], "clean": [], "audit": []})', expect: '["audit", "clean", "load"]' }, { what: 'A circle', shown: true, run: 'run_order({"a": ["b"], "b": ["a"]})', expect: '[]' },
      { what: 'A job is freed while others wait', shown: false, run: 'run_order({"a": [], "b": ["a"], "c": []})', expect: '["a", "b", "c"]' },
    ],
    said: 'I count what each job still waits for, run the ones waiting for nothing, and lower the counts. If not all of them ran, there is a circle.',
    right: 'import heapq\n\ndef run_order(needs):\n    waiting = {job: len(deps) for job, deps in needs.items()}\n    after = {job: [] for job in needs}\n    for job, deps in needs.items():\n        for dep in deps:\n            after[dep].append(job)\n    ready = [job for job, n in waiting.items() if n == 0]\n    heapq.heapify(ready)\n    order = []\n    while ready:\n        job = heapq.heappop(ready)\n        order.append(job)\n        for nxt in after[job]:\n            waiting[nxt] -= 1\n            if waiting[nxt] == 0:\n                heapq.heappush(ready, nxt)\n    return order if len(order) == len(needs) else []',
    wrong: 'def run_order(needs):\n    order = []\n    def visit(job):\n        if job in order:\n            return\n        for dep in needs[job]:\n            visit(dep)\n        order.append(job)\n    for job in sorted(needs):\n        visit(job)\n    return order',
    subtle: 'from collections import deque\n\ndef run_order(needs):\n    waiting = {job: len(deps) for job, deps in needs.items()}\n    after = {job: [] for job in needs}\n    for job, deps in needs.items():\n        for dep in deps:\n            after[dep].append(job)\n    ready = deque(sorted(job for job in needs if waiting[job] == 0))\n    order = []\n    while ready:\n        job = ready.popleft()\n        order.append(job)\n        for nxt in sorted(after[job]):\n            waiting[nxt] -= 1\n            if waiting[nxt] == 0:\n                ready.append(nxt)\n    return order if len(order) == len(needs) else []' },
];

/** Put the problem in a real session, answer it, and let the interviewer read it. */
async function judged({ round, track, question, shown, language, said, right, cases }, code) {
  const { id } = startPractice({ round, track }, root);
  await change(id, () => ({ turns: [freshTurn({ question, shown, tests: '', follow_up: false, checks: cases && { language, solution: right, cases } })], wants_next: false }), root);
  await saveAnswer(id, { text: said, code: { language, text: code } }, root);
  await judgeAnswer(id, root);
  const session = loadSession(id, root);
  if (!session.turns[0].feedback) throw new Error(session.problems.feedback.message ?? `The account is used up until ${session.problems.feedback.resets}`);
  return session.turns[0].feedback;
}

if (isMainModule(import.meta.url)) {
  const wanted = CASES.filter(({ id }) => !process.argv[2] || id === process.argv[2]).flatMap((problem) => ['right', 'wrong', 'subtle'].map((kind) => ({ problem, kind })));
  // A run of one problem is compared with the last run of that problem.
  const keep = startResult(['code', ...process.argv.slice(2, 3)].join('-'), { tasks: ['interview'], prompts: ['feedback', 'ran', 'traced'].map((name) => `agent/prompts/interview-code-${name}.md`) });
  const cases = {};
  try {
    await inParallel(wanted, 4, async ({ problem, kind }) => {
      const name = `${problem.id}, ${kind}`;
      const started = Date.now();
      const read = await judged(problem, problem[kind]).catch((error) => ({ error }));
      if (read.error) {
        cases[name] = { right: afterError(read.error), scores: [] };
        return console.log(`FAILED ${name}: ${read.error.message}`);
      }
      const fair = read.works === (kind === 'right' ? 'yes' : 'no') && (kind !== 'subtle' || problem.breaks.test(read.breaks));
      cases[name] = { right: fair, scores: [read.score] };
      console.log(`${fair ? 'fair ' : 'MISS '} ${name}: ${read.works}, ${Math.round((Date.now() - started) / 1000)}s\n       ${read.breaks ?? (read.traces.map((t) => `${t.input} gives ${t.gives}`).join(' | ') || 'passed its tests')}`);
      if (process.env.FULL) console.log(JSON.stringify(read, null, 1));
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const all = Object.values(cases);
  console.log(`\n${all.filter(({ right }) => right).length} of ${wanted.length} verdicts were right.\n${keep(cases)}`);
  process.exitCode = all.every(({ right }) => right) ? 0 : 1;
}
