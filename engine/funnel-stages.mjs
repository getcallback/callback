// The stages of an application, for the statistics and the app. It reads no file: the caller passes the text.
const RANKS = new Map([
  ['APPLIED', 1], ['RESPONDED', 2], ['REJECTED', 2],
  ['ASSESSMENT', 3], ['INTERVIEW', 4], ['OFFER', 5], ['HIRED', 6],
]);

export function funnelStageRank(status) {
  return RANKS.get(String(status ?? '').trim().toUpperCase()) || 0;
}

/**
 * The stages in a status log ({num}\t{date}\t{from}\t{to}), without broken lines. A `correction` replaces
 * the latest entry of the same stage, and a `to` of `-` takes the latest one back, as in
 * funnel-velocity.mjs. The next line's `from` names the stage that was taken back, so it proves nothing.
 */
export function parseStatusLogStages(content) {
  const byNum = new Map();
  const retracted = new Map();
  for (const line of String(content ?? '').replace(/\r/g, '').split('\n')) {
    const [rawNum, date, from, to, source] = line.split('\t').map(s => s.trim());
    if (!/^\d+$/.test(rawNum || '') || !date || !from || !to) continue;
    const num = Number(rawNum);
    if (!byNum.has(num)) byNum.set(num, []);
    const observations = byNum.get(num);
    if (to === '-') {
      const dropped = observations.pop();
      // From a stage to itself: taking that back does not take the stage back.
      if (dropped && dropped.from.toUpperCase() !== dropped.to.toUpperCase()) {
        if (!retracted.has(num)) retracted.set(num, new Set());
        retracted.get(num).add(dropped.to.toUpperCase());
      }
      continue;
    }
    const stale = retracted.get(num);
    retracted.delete(num);
    const observation = { num, from: stale?.has(from.toUpperCase()) ? '-' : from, to };
    const corrected = source === 'correction' ? observations.map(o => o.to).lastIndexOf(to) : -1;
    if (corrected === -1) observations.push(observation);
    else {
      // A correction changes the date and has `-` as its `from`, so the old one stays.
      observation.from = observations[corrected].from;
      observations[corrected] = observation;
    }
  }
  return [...byNum.values()].flat();
}

/**
 * The highest stage each row has reached. A row without a number counts with its status only, and a SKIP
 * row not at all, whatever its history.
 */
export function recoverFunnelStages(statusByNum, ledger) {
  const reached = new Map();
  const bump = (num, status) => reached.set(num, Math.max(reached.get(num) || 0, funnelStageRank(status)));
  for (const [num, status] of statusByNum) {
    if (String(status ?? '').trim().toUpperCase() !== 'SKIP') bump(num, status);
  }
  for (const { num, from, to } of ledger) {
    if (!reached.has(num)) continue;
    bump(num, from);
    bump(num, to);
  }
  return reached;
}
