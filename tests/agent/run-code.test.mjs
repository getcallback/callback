import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';
import { getReady, runCases as runInTime } from '../../agent/run-code.mjs';
import { CASES } from './quality-code.mjs';

const oks = (results) => results.map((result) => result.ok);

/** In most tests here only the answer counts, however slow the computer is: one of GitHub's needed more than 30 seconds to start Python. A test about a limit names it. */
const runCases = (job, limits) => runInTime(job, { bootMs: 120_000, eachMs: 60_000, allMs: 240_000, ...limits });

// One problem in each language here. RUN=all node --test tests/agent/run-code.test.mjs runs the seven.
test('right answers pass every test, and wrong or nearly right ones fail', { timeout: 300_000 }, async () => {
  for (const { id, language, cases, ...answers } of CASES.filter((problem) => problem.cases && (process.env.RUN === 'all' || ['outages', 'first-day', 'quiet-customers'].includes(problem.id)))) {
    const [right, ...others] = await Promise.all(['right', 'wrong', 'subtle'].map((kind) => runCases({ language, code: answers[kind], ...(kind !== 'right' && { solution: answers.right }), cases }, kind !== 'right' && { eachMs: 5_000 }))); // one of them never ends
    assert.deepEqual(right.filter((r) => !r.ok), [], `${id}: the tests agree with the right answer`);
    for (const [i, kind] of ['wrong', 'subtle'].entries()) assert.ok(oks(others[i]).includes(false), `${id}: the ${kind} answer fails`);
  }
});

test('an endless loop is stopped, and the tests after it still run', async () => {
  const code = 'function f(n) { while (n) {} return 1; }';
  const [first, second, third] = await runCases({ language: 'JavaScript', code, cases: ['f(0)', 'f(1)', 'f(0)'].map((run) => ({ run, expect: '1' })) }, { eachMs: 700 });
  assert.deepEqual([first.ok, second.stopped, third.ok], [true, 1, true]);
  const all = await runCases({ language: 'JavaScript', code, cases: ['f(1)', 'f(1)', 'f(0)'].map((run) => ({ run, expect: '1' })) }, { eachMs: 700 });
  assert.equal(all[2].skipped, true, 'after two that never end, the rest wait');
});

test('running out of memory or time is said once, and what came out before it is kept', { timeout: 120_000 }, async () => {
  const code = 'async function f(n) { const all = []; while (n === 1) all.push(new Array(1e5).fill(n)); while (n === 2) { await 0; } return 1; }';
  const cases = (...runs) => runs.map((run) => ({ run, expect: '1' }));
  const [first, second, third] = await runCases({ language: 'JavaScript', code, cases: cases('f(0)', 'f(1)', 'f(0)') });
  assert.deepEqual([first.ok, second.error, third], [true, 'It used more memory than I give it.', { ok: false, skipped: true }]);
  const late = await runCases({ language: 'JavaScript', code, cases: cases('f(0)', 'f(2)', 'f(0)') }, { eachMs: 60_000, allMs: 3_000 });
  assert.deepEqual([late[0].ok, late[1].error, late[2].skipped], [true, 'All the tests together took too long.', true]);
});

test('Python calls itself as often as on a computer, waits with asyncio, and lives on after a call that never ends', { timeout: 120_000 }, async () => {
  const code = `import asyncio, sys
from functools import lru_cache
sys.setrecursionlimit(10 ** 9)
@lru_cache(None)
def steps(n):
    return 0 if n == 0 else 1 + steps(n - 1)
def endless(n):
    return max(map(endless, [n + 1]))
async def one(n):
    await asyncio.sleep(0)
    return n
def both():
    async def ask():
        return await asyncio.gather(one(1), one(2))
    return asyncio.run(ask())`;
  const [deep, waits, over, after] = await runCases({ language: 'Python', code, cases: [['steps(900)', '900'], ['both()', '[1, 2]'], ['endless(1)', '1'], ['steps(5)', '5']].map(([run, expect]) => ({ run, expect })) });
  assert.deepEqual([deep.got, waits.got, after.got], ['900', '[1, 2]', '5']);
  assert.match(over.error, /^RecursionError: /);
});

test('the page that starts while they write takes the first press', { timeout: 120_000 }, async (t) => {
  const { mock } = t.mock.method(chromium, 'launch');
  getReady('Python');
  getReady('Python');
  assert.deepEqual(oks(await runCases({ language: 'Python', code: 'def f():\n    return 1', cases: [{ run: 'f()', expect: '1' }] })), [true]);
  assert.equal(mock.callCount(), 1);
});

test('the page kept for the next press runs it, holds nothing of the press before, and closes by itself', { timeout: 120_000 }, async () => {
  const press = (code) => runCases({ language: 'Python', code, cases: [{ run: 'f()', expect: 'False' }] }, { spareMs: 3_000 });
  const seen = 'import builtins\ndef f():\n    return hasattr(builtins, "left")\n';
  assert.deepEqual(oks(await press(`${seen}was = f()\nbuiltins.left = 1\ndef f():\n    return was`)), [true]);
  await new Promise((resolve) => { setTimeout(resolve, 1_500); }); // the next page is there, or on its way
  assert.deepEqual(oks(await press(seen)), [true]);
});

test('a query that ends in a comment gives its rows, and a quote that never ends is a mistake', async () => {
  const run = async (code) => (await runCases({ language: 'SQL', code, cases: [{ run: 'CREATE TABLE t (id INT); INSERT INTO t VALUES (1);', expect: '[[1]]' }] }))[0];
  assert.deepEqual([(await run('SELECT id FROM t -- all of them')).got, (await run('SELECT id FROM t /* all of them')).got], ['[[1]]', '[[1]]']);
  assert.match((await run("SELECT id FROM t WHERE 'a = 1")).error, /^OperationalError: unrecognized token/);
});

test('rows without an order are the same when 10 is written 10.0, and never when one is there twice', async () => {
  const run = 'CREATE TABLE t (a INT); INSERT INTO t VALUES (1), (10), (2);';
  const ask = async (code, solution) => (await runCases({ language: 'SQL', code, solution, cases: [{ run }] }))[0].ok;
  assert.equal(await ask('SELECT a * 1.0 FROM t', 'SELECT a FROM t'), true);
  assert.equal(await ask('SELECT a FROM t ORDER BY a', 'SELECT a FROM t -- no order by here'), true);
  assert.equal(await ask('SELECT a FROM t', 'SELECT a FROM t ORDER BY a'), false);
  assert.equal(await ask('SELECT MIN(a, 2) FROM t', 'SELECT MAX(1, MIN(a, 2)) - (a = 10) FROM t'), false);
});

test('rows that tie in the order the solution asks for may come in any order, also at the edge of a LIMIT', async () => {
  const run = "CREATE TABLE t (id INTEGER, city TEXT, n INTEGER); INSERT INTO t VALUES (1, 'Oslo', 5), (2, 'Bern', 5), (3, 'Rome', 9), (4, 'Kyiv', 1);";
  const oneSql = async (solution, code) => (await runCases({ language: 'SQL', solution, code, cases: [{ run }] }))[0];
  const best = 'SELECT city FROM t ORDER BY n DESC'; // its column is not in the answer
  assert.deepEqual([await oneSql(best, `${best}, id`), await oneSql(best, `${best}, id DESC`)].map((result) => result.ok), [true, true]);
  assert.deepEqual([await oneSql(`${best} LIMIT 2`, `${best}, id LIMIT 2`), await oneSql(`${best} LIMIT 2`, `${best}, id DESC LIMIT 2`)].map((result) => result.ok), [true, true]);
  const wrong = await Promise.all([[best, 'SELECT city FROM t ORDER BY n'], [`${best}, id`, `${best}, id DESC`], [`${best} LIMIT 2`, "SELECT city FROM t WHERE city IN ('Rome', 'Kyiv') ORDER BY n DESC"]].map((pair) => oneSql(...pair)));
  assert.deepEqual(wrong.map(({ ok, mixed = false }) => [ok, mixed]), [[false, true], [false, true], [false, false]], 'and I say when only the order is another one');
});

test('a right answer in another kind of value is right', { timeout: 120_000 }, async () => {
  const each = async (language, pairs) => {
    const all = (at) => (language === 'Python' ? `def f(i): return [${pairs.map((pair) => `lambda: (${pair[at]})`)}][i]()` : `const f = (i) => [${pairs.map((pair) => `() => (${pair[at]})`)}][i]();`);
    const results = await runCases({ language, solution: all(0), code: all(1), cases: pairs.map((_, i) => ({ run: `f(${i})` })) });
    assert.deepEqual(pairs.filter(([, , ok = true], i) => results[i].ok !== ok), []);
  };
  await each('Python', [['[1, 2]', '(n for n in (1, 2))'], ['[1, 2]', 'map(int, "12")'], ['[0, 1]', 'range(2)'], ['{1, 2}', '[2, 1]'], ['{1, 2}', '[2, 1, 1]', false], ['[1, 2]', '(n for n in (2, 1))', false], ['10000000', '10000001.0', false]]);
  await each('JavaScript', [['[1, 2]', '[1, 2].values()'], ['[1, 2]', 'new Int32Array([1, 2])'], ['new Set([1, 2])', '[2, 1]'], ['null', 'undefined'], ['8', '8n'], ['{ a: 1 }', '{ a: 1, b: undefined }'],
    ['Infinity', '7', false], ['/a/', '/b/', false], ['new TypeError("a")', 'new RangeError("a")', false], ['[1, 2]', '[2, 1].values()', false], ['{ a: 1 }', '{ a: 1, b: null }', false]]);
  const code = 'class Box { #held; constructor(held) { this.#held = held; } } const f = (n) => new Box(n);';
  for (const expect of [null, '{}']) assert.match((await runCases({ language: 'JavaScript', code, cases: [{ run: 'f(1)', expect }] }))[0].error, /cannot look into this Box/, 'two of these always look alike');
});

test('JavaScript calls itself as often as in Node, and without an end it is still stopped', { timeout: 120_000 }, async () => {
  const [deep, endless] = await runCases({ language: 'JavaScript', code: 'const f = (n) => (n ? 1 + f(n - 1) : 0);', cases: [{ run: 'f(9000)', expect: '9000' }, { run: 'f(-1)', expect: '0' }] });
  assert.equal(deep.ok, true);
  assert.match(endless.error, /Maximum call stack/);
});

test('where the problem leaves the order open, every order is right', async () => {
  for (const [language, right, theirs] of [['Python', 'def f(): return [1, 2]', 'def f(): return [2, 1]'], ['JavaScript', 'const f = () => [1, 2];', 'const f = () => [2, 1];']]) {
    const [strict, free] = await Promise.all([false, true].map((any_order) => runCases({ language, solution: right, code: theirs, any_order, cases: [{ run: 'f()' }] })));
    assert.deepEqual([strict[0].ok, strict[0].mixed, free[0].ok], [false, true, true], language);
  }
});

test('a large whole number that is one off is wrong, and a fraction may differ by a hair', async () => {
  const cases = [['f(2000000)', '2000000'], ['f(2000001)', '2000000'], ['f(0.1) + f(0.2)', '0.3']].map(([run, expect]) => ({ run, expect }));
  for (const [language, code] of [['JavaScript', 'const f = (n) => n;'], ['Python', 'def f(n):\n    return n']]) assert.deepEqual(oks(await runCases({ language, code, cases })), [true, false, true], language);
});

test('money as a Decimal is the same as 0.3', async () => {
  const cases = [['Decimal("0.3")', '0.3'], ['Decimal("0.31")', '0.3']].map(([run, expect]) => ({ run, expect }));
  assert.deepEqual(oks(await runCases({ language: 'Python', code: 'from decimal import Decimal', cases })), [true, false]);
});

test('an object of their own class is held against the one of the solution by what is in it', async () => {
  const code = (last) => `class Node:\n    def __init__(self, value, next=None):\n        self.value, self.next = value, next\ndef chain():\n    return Node(1, Node(${last}))`;
  const ask = async (last) => (await runCases({ language: 'Python', code: code(last), solution: code(2), cases: [{ run: 'chain()' }] }))[0].ok;
  assert.deepEqual([await ask(2), await ask(3)], [true, false]);
  const ring = (n) => `class Node:\n    def __init__(self, value):\n        self.value, self.next, self.before = value, None, None\ndef ring():\n    nodes = [Node(i) for i in range(${n})]\n    for one, two in zip(nodes, nodes[1:] + nodes[:1]):\n        one.next, two.before = two, one\n    return nodes[0]`;
  const [round] = await runCases({ language: 'Python', code: ring(900), solution: ring(900), cases: [{ run: 'ring()' }] });
  assert.equal(round.ok, true, round.error ?? 'a long list that leads back to its start');
  const long = 'from dataclasses import dataclass\n@dataclass\nclass Node:\n    value: int\n    next: object = None\ndef chain():\n    node = None\n    for i in range(900):\n        node = Node(i, node)\n    return node';
  const [chain] = await runCases({ language: 'Python', code: long, solution: long, cases: [{ run: 'chain()' }] });
  assert.deepEqual([chain.ok, chain.got], [true, 'a long Node']);
  const inJs = `function ring() { const all = Array.from({ length: 9000 }, (_, i) => ({ i, next: null })); all.forEach((one, i) => { one.next = all[(i + 1) % all.length]; }); return all[0]; }`;
  const [js] = await runCases({ language: 'JavaScript', code: inJs, solution: inJs, cases: [{ run: 'ring()' }] });
  assert.equal(js.ok, true, js.error ?? 'the same in JavaScript');
});

test('a class with __slots__, an Enum, a set of their own objects and d.values() are right when they hold the same', async () => {
  const code = (last) => `from dataclasses import dataclass\nfrom enum import Enum\nclass Node:\n    __slots__ = ('value',)\n    def __init__(self, value):\n        self.value = value\nclass Light(Enum):\n    RED, GREEN = 1, 2\n@dataclass(frozen=True)\nclass Spot:\n    x: int\ndef slots(): return Node(${last})\ndef light(): return Light(${last})\ndef spots(): return {Spot(5), Spot(${last}), 0.1 + 0.2}\ndef words(): return {'a': [1], 'b': [${last}]}.values()`;
  const cases = ['slots()', 'light()', 'spots()', 'words()'].map((run) => ({ run }));
  const ask = async (last) => oks(await runCases({ language: 'Python', code: code(last), solution: code(2).replace("{'a': [1], 'b': [2]}.values()", '[[1], [2]]').replace('0.1 + 0.2', '0.3'), cases }));
  assert.deepEqual([await ask(2), await ask(1)], [[true, true, true, true], [false, false, false, false]]);
});

test('a sum that is off by less than half is wrong when a whole number was asked for, however large it is', async () => {
  const ask = async (sum) => oks(await runCases({ language: 'Python', code: `def total(): return ${sum}`, solution: 'def total(): return 1234567', cases: [{ run: 'total()' }] }));
  assert.deepEqual([await ask('1234567.4'), await ask('1234567.0'), await ask('1234566.9999999998')], [[false], [true], [true]]);
});

test('input() says that nobody types here', async () => {
  const [asks] = await runCases({ language: 'Python', code: 'def f():\n    return int(input())', cases: [{ run: 'f()', expect: '1' }] });
  assert.deepEqual([asks.error, asks.line], ['EOFError: EOF when reading a line', 2]);
});

test('a Set and a Map are the same in any order, and an array is not', async () => {
  const code = 'const a = () => new Set([2, 1]), b = () => new Map([[2, new Set([1])], [1, null]]), c = () => [2, 1];';
  const cases = [['a()', 'new Set([1, 2])'], ['b()', 'new Map([[1, null], [2, new Set([1])]])'], ['a()', 'new Set([1, 3])'], ['a()', 'new Set([1])'], ['c()', '[1, 2]']].map(([run, expect]) => ({ run, expect }));
  assert.deepEqual(oks(await runCases({ language: 'JavaScript', code, cases })), [true, true, false, false, false]);
  const large = [`const f = (n) => new Set(Array.from({ length: n }, (_, i) => i));`, `const f = (n) => new Set(Array.from({ length: n }, (_, i) => n - 1 - i));`];
  assert.deepEqual(oks(await runCases({ language: 'JavaScript', code: large[1], solution: large[0], cases: [{ run: 'f(200000)' }] })), [true], 'also when it is large');
});

test('an export on a line of its own changes nothing', async () => {
  const cases = [{ run: 'f(1)', expect: '2' }];
  for (const [language, code] of [['JavaScript', 'const f = (n) => n + 1;\nexport default f;'], ['JavaScript', 'const f = (n) => n + 1;\nexport { f };'], ['TypeScript', 'const f = (n: number) => n + 1;\nexport { f };\nexport default f;']]) assert.deepEqual(oks(await runCases({ language, code, cases })), [true], code);
});

test('all of console works', async () => {
  const code = 'function f() {\n  console.time("a");\n  console.dir({ a: 1 });\n  console.group("all");\n  console.count();\n  console.groupEnd();\n  return 1;\n}';
  const [result] = await runCases({ language: 'JavaScript', code, cases: [{ run: 'f()', expect: '1' }] });
  assert.deepEqual([result.ok, result.error, result.printed], [true, undefined, '{ a: 1 }\nall']);
});

test('a mistake in the test, such as a name they did not use, has no line of their code', async () => {
  const [result] = await runCases({ language: 'JavaScript', code: 'function g() {\n  return 1;\n}', cases: [{ run: 'f()', expect: '1' }] });
  assert.deepEqual([result.error, result.line], ['ReferenceError: f is not defined', undefined]);
});

test('their code cannot reach the network, this computer or the app', async (t) => {
  const asked = [];
  const server = createServer((req, res) => { asked.push(req.url); res.setHeader('access-control-allow-origin', '*').end('hello'); });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  t.after(() => server.close());
  const at = `127.0.0.1:${server.address().port}`;
  const tried = await runCases({ language: 'JavaScript', code: '', cases: [`fetch("http://${at}/a")`, `import("http://${at}/b.js")`, `new Promise((yes, no) => { const s = new WebSocket("ws://${at}/c"); s.onopen = yes; s.onerror = () => no(new Error("closed")); })`, 'fetch("file:///etc/hosts")', 'process.version'].map((run) => ({ run })) });
  assert.deepEqual(tried.map((result) => Boolean(result.error)), [true, true, true, true, true]);
  const [python] = await runCases({ language: 'Python', code: `from pyodide.http import open_url\ndef f():\n    return open_url("http://${at}/d").read()`, cases: [{ run: 'f()' }] });
  assert.ok(python.error);
  assert.deepEqual(asked, []);
});

test('a mistake is said with its line, and what they print comes back', async () => {
  const [js] = await runCases({ language: 'JavaScript', code: 'function f(a) {\n  console.log("got", a);\n  return a.length;\n}', cases: [{ run: 'f(null)', expect: '0' }] });
  assert.deepEqual([js.line, js.printed, js.ok], [3, 'got null', false]);
  assert.match(js.error, /^TypeError: /);
  const [python] = await runCases({ language: 'Python', code: 'def f(a):\n    return a[5]', cases: [{ run: 'f([])', expect: '0' }] });
  assert.deepEqual([python.error, python.line], ['IndexError: list index out of range', 2]);
});

test('TypeScript runs with its types, its enums and its short constructors, and a slip has its line', async () => {
  const code = 'enum Kind { A = 1 }\nexport class Box<T> {\n  constructor(private items: T[]) {}\n  first(): T { return this.items[0]!; }\n}';
  assert.deepEqual(oks(await runCases({ language: 'TypeScript', code, cases: [{ run: 'const box: Box<number> = new Box([4]); box.first() + Kind.A', expect: '5' }] })), [true]);
  const [slip] = await runCases({ language: 'TypeScript', code: 'let a = 1;\nfunction f(b: number { }', cases: [{ run: 'f(1)', expect: '1' }] });
  assert.deepEqual([slip.line, /^SyntaxError: /.test(slip.error)], [2, true]);
});
