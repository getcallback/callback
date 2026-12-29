// Runs inside the page that agent/run-code.mjs opens. Their code can reach only what is in this worker.
const post = self.postMessage.bind(self);
/** `left`: how many more it writes out. Only the first 300 letters are shown, and a list of nodes can lead back to its start. */
const show = (v, left = { n: 500 }) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'function') return 'a function';
  if (v === null || typeof v !== 'object') return Object.is(v, -0) ? '0' : typeof v === 'bigint' ? `${v}n` : String(v);
  if (left.n-- <= 0) return '…';
  if (Array.isArray(v)) return `[${v.map((one) => show(one, left)).join(', ')}]`;
  if (v instanceof Map || v instanceof Set) return `${v.constructor.name}(${show([...v], left)})`;
  if (v instanceof Date || v instanceof RegExp) return String(v);
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  return `{ ${Object.entries(v).map(([key, value]) => `${key}: ${show(value, left)}`).join(', ')} }`.replace('{  }', '{}');
};
const short = (text) => (text.length > 300 ? `${text.slice(0, 300)} …` : text);

/** Step by step, and no pair twice: a list of nodes can be long, or lead back to its start. */
function same(one, other) {
  const [todo, seen] = [[[one, other]], new Map()];
  while (todo.length) {
    const [a, b] = todo.pop();
    if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) { // a count that is one too high is wrong, however large it is
      if (a !== b) return false;
    } else if (typeof a === 'number' && typeof b === 'number') {
      if (!(a === b || Math.abs(a - b) <= Math.max(1e-9, 1e-6 * Math.max(Math.abs(a), Math.abs(b))) || (a !== a && b !== b))) return false;
    } else if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
      if (a !== b) return false;
    } else if (!seen.get(a)?.has(b)) {
      seen.set(a, (seen.get(a) ?? new Set()).add(b));
      if (Array.isArray(a) !== Array.isArray(b)) return false;
      if (a instanceof Date) {
        if (!(b instanceof Date && +a === +b)) return false;
      } else if (a instanceof Map || a instanceof Set) { // what is in it, whatever went in first
        if (a.constructor !== b.constructor || a.size !== b.size) return false;
        const is = a instanceof Map ? ([key, value], its) => its.has(key) && same(value, its.get(key)) : (it, its) => its.has(it); // quick, for a list of a hundred thousand
        const rest = [...b].filter((it) => !is(it, a));
        if (![...a].filter((it) => !is(it, b)).every((it) => { const at = rest.findIndex((its) => same(it, its)); return at >= 0 && rest.splice(at, 1); })) return false;
      } else {
        const keys = Object.keys(a);
        if (keys.length !== Object.keys(b).length || !keys.every((key) => key in b)) return false;
        for (const key of keys) todo.push([a[key], b[key]]);
      }
    }
  }
  return true;
}

/** Their code and the test share one function, so nothing it declares is there for the next test. */
async function attempt(source, run) {
  const printed = [];
  const say = (...what) => { if (printed.length < 50) printed.push(what.map((v) => (typeof v === 'string' ? v : show(v))).join(' ').slice(0, 500)); };
  const quiet = { ...console, log: say, info: say, warn: say, error: say, debug: say, table: say, dir: say, group: say };
  const started = performance.now();
  const done = (rest) => ({ ...rest, printed: printed.join('\n').slice(0, 2000) });
  try {
    const value = await (0, eval)(`(async (console, module, exports, theTest) => {${source}\n; return eval(theTest); })\n//# sourceURL=code.js`)(quiet, { exports: {} }, {}, run);
    return done({ value, ms: Math.round(performance.now() - started) });
  } catch (error) {
    return done({ error: short(error instanceof Error ? `${error.name}: ${error.message}` : show(error)), line: [...String(error?.stack).matchAll(/code\.js:(\d+)/g)].map((at) => Number(at[1])).find((line) => line <= source.split('\n').length) });
  }
}

async function script({ code, solution }, { run, expect }, started) {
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
  return 'error' in got ? { ...result, ok: false } : { ...result, got: short(show(value)), ok: anything || same(value, wanted.value) };
}

self.onmessage = async ({ data: { job, from } }) => {
  let one = (test, started) => script(job, test, started);
  if (job.language === 'Python' || job.language === 'SQL') {
    const { loadPyodide } = await import('/pyodide.mjs');
    const python = await loadPyodide({ indexURL: `${location.origin}/` });
    python.runPython(await (await fetch('/cases.py')).text());
    const call = python.globals.get('one');
    // On a stack of its own Python can wait, as asyncio.run does, and has the room that `run-code.mjs` gives it. An old browser has none.
    const ask = 'Suspending' in WebAssembly ? (...all) => call.callPromising(...all) : call;
    one = async (test, started) => JSON.parse(await ask(job.language, job.code, job.solution ?? undefined, test.run, test.expect ?? undefined, started));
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
