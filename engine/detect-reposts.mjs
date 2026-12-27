/**
 * detect-reposts.mjs — Repost Detector for Callback
 *
 * Takes the rows of data/scan-history.tsv, groups them by company, groups role
 * titles by title identity (see titleIdentityKey), and flags any company+role
 * that appears 2+ times with different URLs, on 2+ distinct scan dates, within a
 * 90-day window. Such clusters are almost certainly the same opening being
 * re-listed by the employer — useful for tracking stale pipelines and
 * ghost postings.
 *
 * Only rows with status `added` are considered. Rows with a non-`added`
 * status (`skipped_expired`, `skipped_invalid_url`, `skipped_blocked_host`)
 * describe dead postings, not reposts, and are skipped.
 *
 * TWO CONSTRAINTS SEPARATE A REPOST FROM A SIBLING REQUISITION. Both were
 * added after the detector reported `reposts-detected` for three companies
 * that had never reposted anything:
 *
 *   1. MINIMUM SPAN. `first_seen` is when the SCANNER first saw a URL, not
 *      when the employer posted it. A whole company is swept at once, so two
 *      URLs sharing a first_seen date were listed CONCURRENTLY — that is the
 *      signature of parallel openings, and the exact opposite of a repost,
 *      which requires the role to reappear later. A cluster whose members all
 *      come from one sweep therefore spans 0 days and cannot be evidence of
 *      reposting at all. See MIN_REPOST_SPAN_DAYS.
 *
 *   2. TITLE IDENTITY, not title similarity. This used to group titles with
 *      roleFuzzyMatch, which merges any two titles clearing a 0.6 Jaccard
 *      ratio. Per-region and per-segment variants of one job land exactly on
 *      that boundary — "Commercial Solutions Engineer - Munich" vs "- Berlin"
 *      share 3 of 5 tokens — so a company that fans one opening out across
 *      cities read as a company reposting. Those are distinct requisitions
 *      hiring distinct headcount, and merging them is a fabricated signal.
 *      Membership now requires the same SET of title words, which still
 *      tolerates word-order and punctuation churn between two listings of one
 *      role but never merges titles that differ by a city, country, language,
 *      segment or seniority word.
 *
 *   3. SAME SOURCE. A repost is the same site listing the role again under a
 *      new URL. scan-history.tsv mixes many sources — the employer's ATS, job
 *      boards, aggregators, alert emails — and one live opening is routinely
 *      picked up by two of them on different days: the ATS scan finds it on
 *      Monday, a job-board copy arrives on Thursday. Grouped across sources,
 *      that reads as a repost even though the opening was listed once and
 *      never changed. Membership therefore also requires the same source host
 *      (see sourceHost); a cross-source sighting is a duplicate, not a repost.
 */

import { normalizeCompanyName, extractCjkLegalForms, stripCjkEdgeForms } from './invite-match.mjs';
import { parseDate } from './lib/parse-date.mjs';
import { parseScanHistoryLine, scanHistoryLineHasColumn } from './lib/scan-history-columns.mjs';

const DEFAULT_WINDOW_DAYS = 90;

// Smallest first_seen span a cluster may have and still count as a repost.
// 1, not a larger figure: scans run on an irregular cadence (this history has
// gaps of 1 to 13 days), so a genuine repost caught on two consecutive scan
// days spans exactly 1 and must survive. The load-bearing part is that 0 is
// excluded — see constraint 1 in the header.
const MIN_REPOST_SPAN_DAYS = 1;

// --- Date helpers ---
function daysBetween(d1, d2) {
  return Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
}

// --- Parse scan-history.tsv ---
// Columns as declared in engine/lib/scan-history-columns.mjs. The normalized_company
// column is preferred as the clustering key when present; rows written before
// it existed simply lack it and carry `normCompany: ''`, so a consumer
// normalizes the raw company on the fly.
export function parseScanHistory(content) {
  const lines = content.split('\n').filter(line => line.trim());
  if (lines.length === 0) return [];
  const rows = [];
  // Only skip the header when it actually looks like one — older
  // headerless scan-history.tsv files and the seed file in the repo
  // do not have a header row, and slice(1) would silently lose row 0.
  const hasHeader = /^\s*url\s*\t/i.test(lines[0]);
  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    if (!scanHistoryLineHasColumn(line, 'company')) continue;
    const row = parseScanHistoryLine(line);
    const date = parseDate(row.first_seen);
    if (!row.url || !date) continue;
    rows.push({
      url: row.url.trim(),
      date,
      dateStr: row.first_seen.trim(),
      portal: row.portal.trim(),
      title: row.title.trim(),
      company: row.company.trim(),
      status: (row.status || 'added').trim(),
      location: row.location.trim(),
      // '' for older rows that predate the normalized_company column —
      // companyKey() falls back to normalizing the raw name so old and new
      // rows still cluster on the same key.
      normCompany: row.normalized_company.trim(),
    });
  }
  return rows;
}

// Canonical clustering key for a row. Prefers the stored normalized-company
// column (written by scan.mjs via normalizeCompanyName) so "Acme Inc." and
// "Acme" cluster without re-deriving anything; falls back to normalizing the
// raw company on the fly for pre-column rows and for row objects built directly
// (e.g. tests). A final fallback to the raw lowercased name preserves the
// pre-normalization behavior for names that fold to empty (e.g. all-CJK or
// all-Cyrillic company names), so those never over-cluster under one '' key.
export function companyKey(row) {
  const stored = typeof row.normCompany === 'string' ? row.normCompany.trim() : '';
  if (stored) return stripCjkEdgeForms(stored) || stored;
  const raw = typeof row.company === 'string' ? row.company.trim() : '';
  const normalized = normalizeCompanyName(raw);
  return (normalized ? stripCjkEdgeForms(normalized) : '') || normalized || raw.toLowerCase();
}

// Canonical identity of a role TITLE, for deciding whether two listings are the
// same opening. The key is the title's set of words: accent-folded, lowercased,
// stripped of punctuation, deduplicated and sorted.
//
// Set equality is the whole point, and it is chosen against the two
// alternatives on either side of it:
//
//   - Raw string equality is too tight. One opening re-listed months later
//     routinely comes back with the words reordered or repunctuated
//     ("Forward Deployed Engineer - Sweden" -> "Forward Deployed Engineer,
//     Sweden"), and a detector that misses those misses real reposts.
//
//   - roleFuzzyMatch (what this used to use) is too loose. It merges titles
//     that merely overlap enough, which is precisely how a family of sibling
//     requisitions — same job, one per city/country/language/segment/level —
//     collapses into a phantom repost cluster.
//
// Set equality sits exactly between them: every word must be accounted for on
// both sides, so any city, country, language or seniority word present in one
// title and absent from the other splits the two apart, while their ORDER and
// punctuation are free to drift.
//
// No length or stopword filtering, deliberately. roleTokens drops words of 3
// characters or fewer, which would erase the only thing distinguishing "…
// Engineer - UK" from "… Engineer - US" and merge two countries' openings.
//
// Word splitting is script-preserving: it keeps any Unicode letter or number
// and treats everything else as a separator, following the same reasoning as
// An earlier change for company names. Restricting to [a-z0-9] would fold every Japanese
// or Cyrillic title to the empty string, and every such title at one company
// would then share a key. A CJK title has no spaces to split on, so it stays a
// single word and matches only its exact self — no over-clustering either way.
//
// A title that folds to nothing (all punctuation) falls back to its lowercased
// raw text, the same guard companyKey uses.
export function titleIdentityKey(title) {
  const raw = String(title ?? '').trim();
  const words = raw
    // Fold accents first: the boundary lookbehind below reads the preceding
    // character, and NFC/NFD forms of the same title must agree on it.
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    // "#" before a (possibly spaced) digit is a version marker when the C/F
    // starts a token or a camel-case hump: "C#7", "C# 7" and "SeniorC#7" are
    // the language. Otherwise the letter sits inside one letter run and "#"
    // is a number marker, so "SOC#2", "SOC# 2" and "SOC#7" are the audit
    // standard and fold like "SOC 2" — case-insensitively: "soc#7" has no
    // hump either, so it folds the same as "SOC#7".
    // The language symbols are spelled out wherever they appear: no real
    // title carries c++/c#/f# word-internally, and rewriting unconditionally
    // keeps every boundary variant on one key by construction — underscores
    // ("Senior_C++_Developer"), camel-case prefixes ("SeniorC++ Developer"),
    // unspaced script text ("シニアC++"), and attached suffixes
    // ("C++Developer"). The surrounding spaces keep the boundaries the
    // symbols carried, so spaced and unspaced forms share a key.
    .replace(/([cf])\+\+/giu, ' $1pp ')
    .replace(/(?<![\p{L}])([cf])#(?=\s*\d)/giu, ' $1sharp ')
    .replace(/(?<=[\p{Ll}])([CF])#(?=\s*\d)/gu, ' $1sharp ')
    .replace(/([cf])#(?!\s*\d)/giu, ' $1sharp ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return raw.toLowerCase();
  return [...new Set(words)].sort().join(' ');
}

// --- Core detection ---
//
// Group rows by company (case-insensitive), then within each company group by
// title identity (titleIdentityKey). Keep a cluster only if (a) it contains 2+
// rows, (b) at least two rows have different URLs, (c) the cluster's first_seen
// dates all fall within `windowDays` of each other, and (d) those dates span at
// least `minSpan` — see constraint 1 in the header.
export function detectReposts(rows, windowDays = DEFAULT_WINDOW_DAYS, minSpan = MIN_REPOST_SPAN_DAYS) {
  if (!Array.isArray(rows)) return [];
  const valid = rows
    .filter(r =>
      r &&
      typeof r === 'object' &&
      r.status === 'added' &&
      typeof r.url === 'string' && r.url.trim() &&
      r.date instanceof Date &&
      !Number.isNaN(r.date.getTime()) &&
      typeof r.company === 'string' && r.company.trim() &&
      typeof r.title === 'string' && r.title.trim()
    )
    .map(r => ({
      ...r,
      url: r.url.trim(),
      company: r.company.trim(),
      title: r.title.trim(),
    }));
  if (valid.length < 2) return [];

  // Group by normalized company key (prefers the stored normalized-company
  // column, falls back to normalizing the raw name — see companyKey). This is
  // what makes "Acme Inc." and "Acme" a single repost cluster instead of two.
  const byCompany = new Map();
  for (const row of valid) {
    const key = companyKey(row);
    if (!byCompany.has(key)) byCompany.set(key, []);
    byCompany.get(key).push(row);
  }

  const clusters = [];
  for (const groupRows of byCompany.values()) {
    if (groupRows.length < 2) continue;
    clusters.push(...detectRepostsInGroup(groupRows, windowDays, minSpan));
  }
  return clusters.sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1));
}

// Cluster rows in a single company group. Rows are first grouped by title
// identity, then each title group is sorted by date and a sliding window finds
// sub-clusters within the windowDays span. This two-phase approach prevents
// non-matching roles (e.g. a Product Manager between two Backend Engineer
// postings) from breaking a valid repost cluster.
function partitionByCjkForm(group) {
  const forms = new Set();
  for (const row of group) {
    const form = extractCjkLegalForms(row.company);
    if (form) forms.add(form);
  }
  if (forms.size <= 1) return [group];
  const buckets = new Map();
  for (const row of group) {
    const bucketKey = extractCjkLegalForms(row.company) || '';
    if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
    buckets.get(bucketKey).push(row);
  }
  return [...buckets.values()];
}

function detectRepostsInGroup(rows, windowDays, minSpan = MIN_REPOST_SPAN_DAYS) {
  const titleGroups = groupRowsByTitle(rows);

  const results = [];
  for (const titleGroup of titleGroups) {
    for (const group of partitionByCjkForm(titleGroup)) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((a, b) => (a.date < b.date ? -1 : 1));
      let cluster = [];

      for (const row of sorted) {
        if (cluster.length === 0) {
          cluster = [row];
          continue;
        }
        const first = cluster[0];
        const span = daysBetween(first.date, row.date);
        if (span <= windowDays) {
          cluster.push(row);
        } else {
          // Span exceeds window. Seal the current cluster if it has 2+ rows,
          // then slide the window: drop the oldest row(s) until the new row
          // fits within windowDays of the new cluster start. This preserves
          // valid overlapping repost pairs that would otherwise be dropped
          // (e.g. Jan 1 + Mar 15 sealed, but Mar 15 + Jun 10 also valid).
          if (cluster.length >= 2) {
            const result = buildRepostCluster(cluster, windowDays, minSpan);
            if (result) results.push(result);
          }
          cluster = cluster.filter(c => daysBetween(c.date, row.date) <= windowDays);
          cluster.push(row);
        }
      }
      if (cluster.length >= 2) {
        const result = buildRepostCluster(cluster, windowDays, minSpan);
        if (result) results.push(result);
      }
    }
  }
  return results;
}

// The site a posting URL belongs to, for constraint 3 of the header: hostname,
// lowercased, without `www.`. A two-letter regional prefix is folded only on
// sites known to serve one board under per-country subdomains
// (`de.linkedin.com` and `www.linkedin.com` are one site), so two unrelated
// tenants such as `ca.example.com` and `www.example.com` stay apart. Greenhouse
// serves the same board under several hosts, so they fold to one. Unparseable URLs keep the raw string, so
// they never merge with anything but themselves.
const REGIONAL_SUBDOMAIN_SITES = new Set(['linkedin.com', 'indeed.com']);
const GREENHOUSE_HOSTS = new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io', 'greenhouse.io']);

export function sourceHost(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return String(url); }
  if (GREENHOUSE_HOSTS.has(host)) return 'greenhouse.io';
  const labels = host.split('.');
  if (labels.length > 2 && labels[0] === 'www') labels.shift();
  else if (labels.length > 2 && /^[a-z]{2}$/.test(labels[0]) && REGIONAL_SUBDOMAIN_SITES.has(labels.slice(1).join('.'))) labels.shift();
  return labels.join('.');
}

// Group one company's rows into title groups: all rows sharing a
// titleIdentityKey and a sourceHost land in one group.
//
// This is a single O(N) bucketing pass. It replaced a nested loop that compared
// every pair of titles with roleFuzzyMatch, and then an inverted token index
// built to make that nested loop affordable on the shape
// scan-history.tsv actually grows into — the file is append-only with one row
// per scanned posting, so a large employer accumulates thousands of DISTINCT
// titles and nothing collapses. Deciding membership by an equality key instead
// of by pairwise similarity removes the quadratic term outright, so the index
// that existed to prune it has nothing left to prune.
//
// The correctness reason for the change, rather than the speed one, is in
// constraint 2 of the header: pairwise similarity merged sibling requisitions.
//
// Ordering is load-bearing downstream and is preserved. The date sort in
// detectRepostsInGroup uses a comparator returning 1 (not 0) for equal dates,
// so same-date rows keep their input order only if the group arrives in input
// order; buildRepostCluster also reads clusterRows[0].company. Groups are
// therefore emitted in first-appearance order of their key, and rows within a
// group stay in input order.
function groupRowsByTitle(rows) {
  const groups = [];
  const groupOfKey = new Map();
  for (const row of rows) {
    const key = `${titleIdentityKey(row.title)}\u0000${sourceHost(row.url)}`;
    let idx = groupOfKey.get(key);
    if (idx === undefined) {
      idx = groups.length;
      groupOfKey.set(key, idx);
      groups.push([]);
    }
    groups[idx].push(row);
  }
  return groups;
}

// A title-identity cluster becomes a repost cluster only when (a) at least two
// distinct URLs are present (same URL means a dedup hit, not a repost), (b)
// every row's first_seen date falls within windowDays of every other row, and
// (c) the span between the earliest and latest first_seen is at least
// minSpan days. We enforce the window by requiring max-min span <= windowDays.
// Rows sharing the same URL are collapsed (only the earliest sighting is kept)
// so a URL seen on multiple scan dates does not inflate the repost count.
//
// (c) is what keeps concurrent openings out. Two URLs first seen on the same
// date were listed side by side in one sweep — that is a company running two
// requisitions at once, which is the opposite of re-listing one requisition
// later, and it is the single largest source of false positives in a real
// history (165 of 252 clusters when it was missing). See header constraint 1.
function buildRepostCluster(clusterRows, windowDays, minSpan = MIN_REPOST_SPAN_DAYS) {
  const byUrl = new Map();
  for (const row of clusterRows) {
    if (!byUrl.has(row.url) || row.date < byUrl.get(row.url).date) {
      byUrl.set(row.url, row);
    }
  }
  const deduped = [...byUrl.values()];

  if (deduped.length < 2) return null;

  const sorted = [...deduped].sort((a, b) => (a.date < b.date ? -1 : 1));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const span = daysBetween(first.date, last.date);
  if (span > windowDays) return null;
  if (span < minSpan) return null;

  const role = last.title;
  const appearances = sorted.map(r => ({ url: r.url, date: r.dateStr, title: r.title }));

  return {
    company: clusterRows[0].company,
    role,
    repostCount: appearances.length,
    firstSeen: first.dateStr,
    lastSeen: last.dateStr,
    daysSpan: span,
    appearances,
  };
}
