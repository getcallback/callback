/** The employers' own boards behind the jobs that a search found for this person, from data/scan-history.tsv. With them I can read an employer without the feed that showed me the job, and find the new board of one that moved. */
import path from 'node:path';
import { atsBoardUrlOf } from '../engine/lib/board-of-link.mjs';
import { forEachScanHistoryLine, scanHistoryCell } from '../engine/lib/scan-history-columns.mjs';
import { loadProviders, resolveProvider } from '../engine/providers/_registry.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';

const PROVIDERS = path.join(import.meta.dirname, '..', 'engine', 'providers');
const SEEN_WITHIN_DAYS = 60;

/**
 * Boards with a job that fitted in the last two months, the ones with most of them first.
 * @param {{ source?: string, today?: string }} [want] `source`: only jobs that this connector found
 * @returns {Promise<{ name: string, careers_url: string, provider: string, jobs: number }[]>}
 */
export async function boardsFound(root, { source, today = new Date().toISOString().slice(0, 10) } = {}) {
  const from = new Date(Date.parse(today) - SEEN_WITHIN_DAYS * 86_400_000).toISOString().slice(0, 10);
  const boards = new Map();
  forEachScanHistoryLine(path.join(root, 'data', 'scan-history.tsv'), (line) => {
    if (scanHistoryCell(line, 'status') !== 'added' || !(scanHistoryCell(line, 'first_seen') >= from)) return;
    if (source && scanHistoryCell(line, 'portal') !== `${source}-api`) return;
    const link = scanHistoryCell(line, 'url');
    const name = scanHistoryCell(line, 'company');
    const url = atsBoardUrlOf(link);
    // An address that is still the one job's own is no board.
    if (!name || !url || url === link || refusesSoftware(url)) return;
    const board = boards.get(url);
    if (board) board.jobs += 1;
    else boards.set(url, { name, careers_url: url, jobs: 1 });
  });
  const providers = await loadProviders(PROVIDERS);
  return [...boards.values()].flatMap((board) => {
    const provider = resolveProvider(board, providers, { skipIds: ['local-parser'] })?.provider;
    return provider ? [{ ...board, provider: provider.id }] : [];
  }).sort((a, b) => b.jobs - a.jobs);
}
