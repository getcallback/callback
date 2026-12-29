// Runs inside the page that agent/run-code.mjs opens. Their code can reach only what is in this worker.
const post = self.postMessage.bind(self);
/** An Int32Array is a list to whoever asked for one. */
const listed = (v) => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
/** So is what a generator or map.values() gives. It is read here, because their code runs while it is read. */
const whole = (v) => (typeof v?.next === 'function' && typeof v[Symbol.iterator] === 'function' ? Iterator.from(v).take(1e6).toArray() : v);

/** `left`: how many more it writes out. Only the first 300 letters are shown, and a list of nodes can lead back to its start. */
const show = (v, left = { n: 500 }) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') return 'a function';
  if (v === null || typeof v !== 'object') return Object.is(v, -0) ? '0' : typeof v === 'bigint' ? `${v}n` : String(v);
  if (left.n-- <= 0) return '…';
  if (listed(v)) return `[${Array.from(v.slice(0, 500), (one) => show(one, left)).join(', ')}]`;
  if (v instanceof Map || v instanceof Set) return `${v.constructor.name}(${show([...v], left)})`;
  if (v instanceof Date || v instanceof RegExp) return String(v);
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  return `{ ${Object.entries(v).map(([key, value]) => `${key}: ${show(value, left)}`).join(', ')} }`.replace('{  }', '{}');
};
const short = (text) => (text.length > 300 ? `${text.slice(0, 300)} …` : text);

const kindOf = (v) => (listed(v) ? Array : [Map, Set, Date, RegExp, Error].find((kind) => v instanceof kind) ?? Object);
/** Step by step, and no pair twice: a list of nodes can be long, or lead back to its start. `one` is theirs, and `other` is right. */
function same(one, other) {
  const [todo, seen] = [[[one, other]], new Map()];
  while (todo.length) {
    let [a, b] = todo.pop();
    if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) { // a count that is one too high is wrong, however large it is
      if (a !== b) return false;
    } else if (typeof a === 'number' && typeof b === 'number') {
      if (!(a === b || (Number.isFinite(a - b) && Math.abs(a - b) <= Math.max(1e-9, 1e-6 * Math.max(Math.abs(a), Math.abs(b)))) || (a !== a && b !== b))) return false;
    } else if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
      // Nothing is nothing: map.get() says undefined where another says null. And 8n is 8.
      if (a !== b && !((a ?? b ?? null) === null || (/^(?:bigintnumber|numberbigint)$/.test(typeof a + typeof b) && a == b))) return false;
    } else if (!seen.get(a)?.has(b)) {
      seen.set(a, (seen.get(a) ?? new Set()).add(b));
      if (b instanceof Set && listed(a) && new Set(a).size === a.length) a = new Set(a); // whoever asks for a Set does not ask for an order
      const kind = kindOf(a);
      if (kind !== kindOf(b)) return false;
      if (kind === Array) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) todo.push([a[i], b[i]]); // by its place, because a match of a RegExp has fields too, and an array can have holes
      } else if (kind === Map || kind === Set) { // what is in it, whatever went in first
        if (a.size !== b.size) return false;
        const is = kind === Map ? ([key, value], its) => its.has(key) && same(value, its.get(key)) : (it, its) => its.has(it); // quick, for a list of a hundred thousand
        if (!sameItems([...a].filter((it) => !is(it, b)), [...b].filter((it) => !is(it, a)))) return false;
      } else if (kind !== Object) {
        const says = { Date: Number, RegExp: String, Error: (error) => error.constructor.name }[kind.name]; // the words of an error are their own
        if (!Object.is(says(a), says(b))) return false;
      } else {
        const keys = new Set([...Object.keys(a), ...Object.keys(b)]); // a field left out is the same as one that holds undefined
        const shut = !keys.size && [a, b].find((v) => ![Object.prototype, null].includes(Object.getPrototypeOf(v)));
        if (shut) throw new Error(`I cannot look into this ${shut.constructor?.name ?? 'object'}, because nothing it holds is public. The test has to end with a value that it gives.`);
        for (const key of keys) if ((a[key] === null && !(key in b)) || (b[key] === null && !(key in a))) return false;
        for (const key of keys) todo.push([a[key], b[key]]);
      }
    }
  }
  return true;
}

const sorted = (all, turn = 1) => Array.from(all, (one) => [show(one), one]).sort(([a], [b]) => (a < b ? -turn : a > b ? turn : 0)).map(([, one]) => one);
/** The same things in any order. Sorted first only for speed, because { a, b } and { b, a } do not sort alike. */
function sameItems(a, b) {
  const rest = sorted(b, -1);
  return sorted(a).every((one) => { const at = rest.findLastIndex((its) => same(one, its)); return at >= 0 && rest.splice(at, 1); }) && !rest.length;
}
const unordered = (v) => listed(v) || v instanceof Set;
/** The same whatever the order in it, also in a list of groups. */
const loose = (v) => (unordered(v) ? sorted(Array.from(v, loose))
  : v !== null && typeof v === 'object' && kindOf(v) === Object ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => [key, loose(value)])) : v);

/** Their code and the test share one function, so nothing it declares is there for the next test. */
async function attempt(source, run) {
  const printed = [];
  const say = (...what) => { if (printed.length < 50) printed.push(what.map((v) => (typeof v === 'string' ? v : show(v))).join(' ').slice(0, 500)); };
  const quiet = { ...console, log: say, info: say, warn: say, error: say, debug: say, table: say, dir: say, group: say };
  const started = performance.now();
  const done = (rest) => ({ ...rest, printed: printed.join('\n').slice(0, 2000) });
  try {
    const value = await (0, eval)(`(async (console, module, exports, theTest) => {${source}\n; return eval(theTest); })\n//# sourceURL=code.js`)(quiet, { exports: {} }, {}, run);
    return done({ value: whole(value), ms: Math.round(performance.now() - started) });
  } catch (error) {
    return done({ error: short(error instanceof Error ? `${error.name}: ${error.message}` : show(error)), line: [...String(error?.stack).matchAll(/code\.js:(\d+)/g)].map((at) => Number(at[1])).find((line) => line <= source.split('\n').length) });
  }
}

async function script({ code, solution, any_order }, { run, expect }, started) {
  let wanted;
  if (solution === null) {
    try { wanted = { value: expect === null ? undefined : (0, eval)(`(${expect})`) }; } catch (error) { return { ok: false, broken: `\`expect\` cannot be read: ${error.message}` }; }
  } else {
    wanted = await attempt(solution, run);
    if ('error' in wanted) return { ok: false, broken: wanted.error };
  }
  started(wanted.ms);
  const { value, ...got } = await attempt(code, run);
  const anything = solution === null && expect === null;
  const result = { ...got, ...(!anything && { should: short(show(wanted.value)) }) };
  if ('error' in got) return { ...result, ok: false };
  const right = wanted.value;
  if (anything) same(value, value); // a value that I cannot look into is said now, and not when their answer is held against it
  const ok = anything || same(value, right) || Boolean(any_order && unordered(value) && listed(right) && sameItems(value, right));
  // Whether an order matters is for the problem to say. I only say that nothing else is different.
  const mixed = !ok && !((value?.size ?? value?.length) > 10_000) && same(loose(value), loose(right));
  return { ...result, got: short(show(value)), ok, ...(mixed && { mixed }) };
}

let python;
const startPython = () => (python ??= (async () => {
  const { loadPyodide } = await import('/pyodide.mjs');
  const started = await loadPyodide({ indexURL: `${location.origin}/` });
  started.runPython(await (await fetch('/cases.py')).text());
  return started;
})());

self.onmessage = async ({ data: { ready, job, from } }) => {
  if (ready) return void startPython().catch(() => {}); // whoever gives it the tests hears what is wrong
  let one = (test, started) => script(job, test, started);
  if (job.language === 'Python' || job.language === 'SQL') {
    const call = (await startPython()).globals.get('one');
    // On a stack of its own Python can wait, as asyncio.run does, and has the room that `run-code.mjs` gives it. An old browser has none.
    const ask = 'Suspending' in WebAssembly ? (...all) => call.callPromising(...all) : call;
    one = async (test, started) => JSON.parse(await ask(job.language, job.code, job.solution ?? undefined, test.run, test.expect ?? undefined, job.any_order, started));
  }
  post({ next: from });
  for (let i = from; i < job.cases.length; i += 1) {
    try {
      post({ i, result: await one(job.cases[i], (right = 0) => post({ next: i, right })) });
    } catch (error) { // an answer that cannot be shown or compared, such as an object that holds itself
      // Python does not live on after its stack is full, so the next test needs a new one.
      if (job.language === 'Python' && /call stack/.test(error.message)) return post({ i, over: { ok: false, error: 'RecursionError: it calls itself too deep' } });
      post({ i, result: { ok: false, error: short(String(error.message).trim().split('\n').at(-1)) } });
    }
  }
};
