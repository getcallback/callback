/** Without one of them, is the rest in the same order? @param {unknown[]} a @param {unknown[]} b */
function oneMoved(a, b) {
  const at = a.findIndex((key, i) => key !== b[i]);
  const without = (/** @type {unknown} */ gone) => a.filter((key) => key !== gone).every((key, i) => key === b.filter((one) => one !== gone)[i]);
  return at < 0 || without(a[at]) || without(b[at]);
}

/**
 * How far each thing in a list has to come when rows left it or came to it, and what is new in it. `was` and `now` say where its top is, a row by its id.
 * Null when more than one row has another place among the rest: then it is another order, and rows that cross each other explain nothing.
 * @template T @param {Map<string | T, number>} was @param {Map<string | T, number>} now @returns {{ from: Map<string | T, number>, fresh: (string | T)[] } | null}
 */
export function glide(was, now) {
  const rows = (/** @type {Map<string | T, number>} */ a, /** @type {Map<string | T, number>} */ b) => [...a.keys()].filter((key) => typeof key === "string" && b.has(key));
  if (!oneMoved(rows(was, now), rows(now, was))) return null;
  const from = new Map([...now].filter(([key]) => was.has(key)).map(([key, top]) => [key, was.get(key) - top]));
  return { from: new Map([...from].filter(([, far]) => Math.abs(far) >= 1)), fresh: [...now.keys()].filter((key) => !was.has(key)) };
}
