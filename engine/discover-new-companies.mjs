#!/usr/bin/env node
/**
 * Prints the companies that a scan met and portals.yml does not have, from data/scan-history.tsv.
 * agent/watching.mjs then looks for their boards. Writes nothing and reads only local files.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadYaml } from './lib/yaml-document.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { findBlacklistEntry, loadBlacklist } from './scan.mjs';
import { parseScanHistoryLine, scanHistoryLineHasColumn } from './lib/scan-history-columns.mjs';
import { atsVendorOf } from './ats-vendor.mjs';
import { atsBoardUrlOf, atsFromUrl } from './lib/board-of-link.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';

const DATA_ROOT = getCallbackRoot();
const HISTORY_PATH = process.env.CALLBACK_SCAN_HISTORY || join(DATA_ROOT, 'data', 'scan-history.tsv');
const PORTALS_PATH = process.env.CALLBACK_PORTALS || join(DATA_ROOT, 'portals.yml');
const BLACKLIST_PATH = process.env.CALLBACK_BLACKLIST || join(DATA_ROOT, 'data', 'blacklist.md');

const USAGE = `Usage: node engine/discover-new-companies.mjs [options]

Reads data/scan-history.tsv, subtracts every company already tracked in
portals.yml or on data/blacklist.md, and prints the rest as JSON.

Options:
  --since <n>       Only companies first seen in the last N days (default: 30)
  --min-rows <n>    Only companies with >= N history rows (default: 2)
  --limit <n>       Cap the output list (default: 40)
  --json            Print JSON (the only output)
  --help            This message
`;

const args = process.argv.slice(2);
const KNOWN_FLAGS = ['--since','--min-rows','--limit','--json','--help','-h'];
const VALUE_FLAGS = ['--since','--min-rows','--limit'];
// `--limit ""` (an empty shell variable) would count as 0. Before validateFlags, so it also fails next to --help.
for (const flag of VALUE_FLAGS) {
  const value = flagValue(args, flag);
  if (typeof value === 'string' && value.trim() === '') {
    console.error(`Error: ${flag} requires a value`);
    process.exit(1);
  }
}
validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

// `--since 7` and `--since=7` are the same flag.
const seenFlags = new Set();
for (const arg of args) {
  if (typeof arg !== 'string' || !arg.startsWith('-')) continue;
  const flag = arg.split('=')[0];
  if (!KNOWN_FLAGS.includes(flag)) continue;
  if (seenFlags.has(flag)) {
    console.error(`ERROR: ${flag} may only be specified once`);
    process.exit(1);
  }
  seenFlags.add(flag);
}

const has = (f) => hasFlag(args, f);
const val = (f, d = null) => flagValue(args, f) ?? d;

if (has('--help')) {
  console.log(USAGE);
  process.exit(0);
}

const SINCE_DAYS = Number(val('--since', '30'));
const MIN_ROWS   = Number(val('--min-rows', '2'));
const LIMIT      = Number(val('--limit', '40'));

for (const [flag, v] of [['--since', SINCE_DAYS], ['--min-rows', MIN_ROWS], ['--limit', LIMIT]]) {
  if (!Number.isFinite(v) || v < 0) {
    console.error(`ERROR: ${flag} must be a non-negative number; got ${JSON.stringify(val(flag))}`);
    process.exit(1);
  }
}

if (!existsSync(HISTORY_PATH)) {
  console.error(`ERROR: ${HISTORY_PATH} not found — run a scan first.`);
  process.exit(1);
}

// A disabled entry counts as tracked, because the person turned it off. Its board counts too:
// scan-ats-full.mjs names a company by its board ("injective-labs"), not by its name in portals.yml.
const portalsRaw = existsSync(PORTALS_PATH)
  ? (loadYaml(readFileSync(PORTALS_PATH, 'utf-8')) || {})
  : {};
const canon = (name) => name.trim().toLowerCase();

// atsFromUrl knows no JOIN board, so those go by the address of the board.
const boardOf = (url) => {
  const board = atsFromUrl(url);
  if (board.slug) return `${board.ats}:${board.slug}`;
  const boardUrl = atsVendorOf(url) === 'join' ? atsBoardUrlOf(url, 'join') : null;
  return boardUrl ? `join:${boardUrl.toLowerCase()}` : null;
};

const tracked = new Set();
const trackedBoards = new Set();
for (const entry of portalsRaw.tracked_companies || []) {
  if (entry && typeof entry.name === 'string') tracked.add(canon(entry.name));
  for (const field of ['careers_url', 'api']) {
    const board = typeof entry?.[field] === 'string' ? boardOf(entry[field]) : null;
    if (board) trackedBoards.add(board);
  }
}

// The do-not-apply list, by the scanner's own rule. One matching row takes out the whole company.
const blacklist = loadBlacklist(BLACKLIST_PATH);
const blacklisted = new Set();

// Some old files have no header line, and skipping one there would lose the first company.
const rows = readFileSync(HISTORY_PATH, 'utf-8').split('\n');
const hasHeader = /^\s*url\s*\t/i.test(rows[0] ?? '');

const cutoffMs = SINCE_DAYS > 0 ? Date.now() - SINCE_DAYS * 86_400_000 : null;

/** @type {Map<string, {name:string, rows:number, added:number, lastSeen:string, titles:Set<string>, hosts:Set<string>}>} */
const found = new Map();

for (let i = hasHeader ? 1 : 0; i < rows.length; i++) {
  if (!scanHistoryLineHasColumn(rows[i], 'status')) continue;
  const row = parseScanHistoryLine(rows[i]);

  // This company posted something the person does not want.
  if (row.status.trim() === 'skipped_title') continue;

  const rawName = row.company.trim();
  if (!rawName) continue;

  const key = canon(rawName);
  if (!key || tracked.has(key) || blacklisted.has(key)) continue;
  // One row on a tracked board settles the company. Before the --since check, because age does not matter here.
  if (trackedBoards.has(boardOf(row.url))) {
    tracked.add(key);
    found.delete(key);
    continue;
  }

  const seen = row.first_seen.trim();
  if (cutoffMs != null) {
    const t = Date.parse(seen);
    // A row without a date passes.
    if (Number.isFinite(t) && t < cutoffMs) continue;
  }
  if (findBlacklistEntry(blacklist, rawName, row.url)) {
    blacklisted.add(key);
    found.delete(key);
    continue;
  }

  if (!found.has(key)) {
    found.set(key, { name: rawName, rows: 0, added: 0, lastSeen: seen, titles: new Set(), hosts: new Set() });
  }
  const rec = found.get(key);
  rec.rows++;
  if (row.status.trim() === 'added') rec.added++;
  if (seen > rec.lastSeen) rec.lastSeen = seen;
  const title = row.title.trim();
  if (title && rec.titles.size < 3) rec.titles.add(title);
  try { rec.hosts.add(new URL(row.url).hostname); } catch { /* no address */ }
}

// Companies whose jobs reached the pipeline come first.
let candidates = [...found.values()]
  .filter((c) => c.rows >= MIN_ROWS)
  .sort((a, b) => b.added - a.added || b.rows - a.rows || a.name.localeCompare(b.name));

const totalBeforeLimit = candidates.length;
candidates = candidates.slice(0, LIMIT);

// No process.exit() after this: it would cut the output to a pipe off at 64 KiB.
console.log(JSON.stringify({
  metadata: { candidates: totalBeforeLimit, emitted: candidates.length, blacklistedSkipped: blacklisted.size, sinceDays: SINCE_DAYS, minRows: MIN_ROWS },
  companies: candidates.map((c) => ({
    name: c.name, rows: c.rows, added: c.added, lastSeen: c.lastSeen,
    hosts: [...c.hosts], sampleTitles: [...c.titles],
  })),
}, null, 2));
