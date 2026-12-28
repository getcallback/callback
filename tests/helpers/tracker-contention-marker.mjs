import { existsSync, readFileSync } from 'node:fs';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function readMarker(markerPath) {
  if (!existsSync(markerPath)) return null;
  try {
    return JSON.parse(readFileSync(markerPath, 'utf-8'));
  } catch {
    // A concurrent writer may still be finishing its JSON write.
    return null;
  }
}

/**
 * Wait for a contention marker to become valid JSON: the file can exist before its bytes are visible.
 * `stopWhen` ends the wait early (the writer has exited), after one last read.
 */
export async function waitForContentionMarker(markerPath, timeoutMs, { stopWhen } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const stopping = stopWhen?.() === true;
    const marker = readMarker(markerPath);
    if (marker || stopping) return marker;
    await sleep(10);
  }
  return null;
}
