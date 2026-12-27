const MAX_UNHANDED_AGE_MS = 15 * 60_000;

/** @param {{ createdAt: number, handedOff?: boolean }} session @param {number} now */
export function shouldPruneSession(session, now) {
  return !session.handedOff && now - session.createdAt > MAX_UNHANDED_AGE_MS;
}

/** @param {{ handedOff?: boolean }} session */
export function markSessionHandedOff(session) {
  session.handedOff = true;
}
