/**
 * Finds jobs that an employer lists again and again: the same company and title under two or more addresses within 90 days.
 *
 * What looks the same and is not:
 *   - two addresses first seen on one day: the company was read once, so they are two open jobs (MIN_REPOST_SPAN_DAYS)
 *   - one job for each city, language or level (titleIdentityKey)
 *   - one job seen at the employer on Monday and on a job board on Thursday (sourceHost)
 */

import { normalizeCompanyName, extractCjkLegalForms, stripCjkEdgeForms } from './invite-match.mjs';
import { parseDate } from './lib/parse-date.mjs';
import { parseScanHistoryLine, scanHistoryLineHasColumn } from './lib/scan-history-columns.mjs';

const DEFAULT_WINDOW_DAYS = 90;

// 1 and not more, because a job can be listed again between the scans of two days in a row.
const MIN_REPOST_SPAN_DAYS = 1;

function daysBetween(d1, d2) {
  return Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
}

export function parseScanHistory(content) {
  const lines = content.split('\n').filter(line => line.trim());
  if (lines.length === 0) return [];
  const rows = [];
  // Older files have no header.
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
      // '' in older rows, and companyKey() then works it out.
      normCompany: row.normalized_company.trim(),
    });
  }
  return rows;
}

// "Acme Inc." and "Acme" are one company. A name that folds to nothing keeps its own spelling, or all such names would be one.
export function companyKey(row) {
  const stored = typeof row.normCompany === 'string' ? row.normCompany.trim() : '';
  if (stored) return stripCjkEdgeForms(stored) || stored;
  const raw = typeof row.company === 'string' ? row.company.trim() : '';
  const normalized = normalizeCompanyName(raw);
  return (normalized ? stripCjkEdgeForms(normalized) : '') || normalized || raw.toLowerCase();
}

// The set of words of a title. A job listed again often has its words in another order or with other punctuation, but a city,
// language or level that only one title has makes two jobs. Short words stay: they tell "Engineer - UK" from "Engineer - US".
// Letters of every script count, or all Japanese titles of a company would be one.
export function titleIdentityKey(title) {
  const raw = String(title ?? '').trim();
  const words = raw
    // Accents go first: the patterns below look at the letter before, which must be the same in both forms of Unicode.
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    // C++, C# and F# are written out, also inside a word ("SeniorC++", "シニアC++"). Before a number, "C#7" is the language only
    // when the letter starts a word or a capital follows a small letter: "SOC#2" is the audit standard "SOC 2".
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

// Two legal forms (株式会社, 合同会社) around one name are two companies.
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
          // Only the rows that are too old go: January 1 and March 15 are one pair, and March 15 and June 10 another.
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

// de.linkedin.com and www.linkedin.com are one site. Elsewhere two letters in front can be another employer (ca.example.com).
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

// The rows of a group stay in their order: rows of one day keep it when they are sorted, and the first row names the company.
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

// One address seen on several days counts once, on its first day.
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
