// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { execFile } from 'child_process';
import { realpathSync } from 'fs';
import { join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { getCallbackRoot } from '../path-resolver.mjs';
import { toEpochMs } from './_dates.mjs';

const execFileAsync = promisify(execFile);

const LOCAL_PARSER_TIMEOUT_MS = 20_000;
const LOCAL_PARSER_MAX_BUFFER_BYTES = 2_000_000;

// `parser.command` and `parser.script` come from portals.yml, which can be somebody else's. So the command must be a known
// interpreter or a file of this project or of the data root's local/ folder, never any program (`rm`, `curl`).
const PROJECT_ROOT = realpathSync(resolve(fileURLToPath(new URL('../..', import.meta.url))));
const ALLOWED_INTERPRETERS = new Set(['python3', 'python', 'node', 'deno', 'bun', 'sh', 'bash']);

// These values become arguments of the parser, and must never be read as an option.
function safeCareersUrl(value) {
  if (!value) return '';
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new Error(`local-parser: careers_url is not a valid URL: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`local-parser: careers_url must be http(s): ${value}`);
  }
  return url.href;
}

function safeCompany(value) {
  if (!value) return '';
  const name = String(value).trim();
  // No shell is involved, so only a value that starts like an option is a danger.
  if (name.startsWith('-')) {
    throw new Error(`local-parser: company name cannot start with '-': ${value}`);
  }
  return name;
}

// Checked only when the argument uses the value.
function expandParserArg(value, entry) {
  let out = String(value);
  if (out.includes('{careers_url}')) out = out.replaceAll('{careers_url}', safeCareersUrl(entry.careers_url));
  if (out.includes('{company}')) out = out.replaceAll('{company}', safeCompany(entry.name));
  return out;
}

// Where the script stands in buildParserArgs()'s output, or -1.
function parserScriptIndex(entry) {
  const parser = entry.parser || {};
  if (parser.script) return 0;

  const args = Array.isArray(parser.args) ? parser.args : [];
  return args.findIndex(arg => {
    const value = String(arg);
    return !value.startsWith('-') && /\.(py|mjs|js|sh)$/.test(value);
  });
}

function buildParserArgs(entry) {
  const parser = entry.parser || {};
  const args = [];

  if (parser.script) args.push(parser.script);
  if (Array.isArray(parser.args)) args.push(...parser.args);

  return args.map(arg => expandParserArg(arg, entry));
}

function isInside(path, root) {
  return path !== root && path.startsWith(root + sep);
}

// Only local/, never the whole data root: portals.yml must not run a saved job post or a report.
function dataLocalRoot() {
  let dataRoot;
  let localDir;
  try {
    dataRoot = realpathSync(getCallbackRoot());
    localDir = realpathSync(join(dataRoot, 'local'));
  } catch {
    return null;
  }
  if (dataRoot === PROJECT_ROOT) return null;
  // A local/ that is a link to elsewhere (/usr/bin) would allow everything there.
  if (!isInside(localDir, dataRoot)) return null;
  return { dataRoot, localDir };
}

// The real path, inside the project or the local/ folder, and the folder to run in. A relative path is looked for in the
// project first.
function resolveAllowedPath(rawPath) {
  const raw = String(rawPath);
  let projectError;
  try {
    const resolved = realpathSync(resolve(PROJECT_ROOT, raw));
    if (resolved === PROJECT_ROOT || isInside(resolved, PROJECT_ROOT)) {
      return { path: resolved, cwd: PROJECT_ROOT };
    }
  } catch (err) {
    projectError = err;
  }

  const data = dataLocalRoot();
  if (data) {
    let resolved = null;
    try {
      resolved = realpathSync(resolve(data.dataRoot, raw));
    } catch {
      // Reported below.
    }
    if (resolved && isInside(resolved, data.localDir)) {
      return { path: resolved, cwd: data.dataRoot };
    }
  }

  if (projectError) throw projectError;
  throw new Error(`local-parser: path is outside the project root and the data root's local/ folder: ${raw}`);
}

function isInterpreter(command) {
  return !command.includes('/') && ALLOWED_INTERPRETERS.has(command);
}

// Throws on anything unsafe. The checked paths go on as full paths, so that the file that was checked is the one that runs.
function resolveInvocation(entry) {
  const rawCommand = String(entry.parser?.command || '');
  if (!rawCommand) throw new Error('local-parser: parser.command is required');
  const args = buildParserArgs(entry);
  const scriptIndex = parserScriptIndex(entry);

  let command = rawCommand;
  let cwd = PROJECT_ROOT;
  if (isInterpreter(rawCommand)) {
    // The script must come first: anything before it is an option (node --eval, python -c) that can run any code.
    if (scriptIndex < 0) throw new Error('local-parser: interpreter command requires a parser script');
    if (scriptIndex !== 0) {
      throw new Error('local-parser: the parser script must be the interpreter\'s first argument');
    }
    const script = resolveAllowedPath(args[0]);
    args[0] = script.path;
    cwd = script.cwd;
  } else {
    const resolvedCommand = resolveAllowedPath(rawCommand);
    command = resolvedCommand.path;
    cwd = resolvedCommand.cwd;
    // The command is an allowed file. A script among its arguments must be one too.
    if (scriptIndex >= 0) args[scriptIndex] = resolveAllowedPath(args[scriptIndex]).path;
  }

  return { command, args, cwd };
}

function trimStr(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeJobUrl(rawUrl, baseUrl) {
  const trimmed = trimStr(rawUrl);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed, baseUrl || undefined);
    // No javascript:, data: or file:.
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function normalizeLocation(value) {
  if (!value) return '';
  if (Array.isArray(value)) return value.map(normalizeLocation).filter(Boolean).join(', ');
  if (typeof value === 'object') return value.name || value.text || '';
  return String(value).trim();
}

// The first one that is a date: a broken value in one field does not hide a good one in the next.
function firstPostedAt(...candidates) {
  for (const candidate of candidates) {
    const parsed = toEpochMs(candidate);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

export function normalizeParserJob(job, entry) {
  if (!job || typeof job !== 'object') return null;

  const title = trimStr(job.title) || trimStr(job.name);
  const url = normalizeJobUrl(
    trimStr(job.url) || trimStr(job.jobUrl) || trimStr(job.job_url) || trimStr(job.applyUrl) || trimStr(job.apply_url),
    entry.careers_url,
  );
  if (!title || !url) return null;

  // Everything else the parser gives goes along (a department, a requisition number). The fields built here are taken out
  // first, and every name of the date too, so that no unreadable date slips through.
  const {
    title: _title, name: _name,
    url: _url, jobUrl: _jobUrl, job_url: _jobUrlSnake,
    applyUrl: _applyUrl, apply_url: _applyUrlSnake,
    company: _company, location: _location, locations: _locations,
    postedAt: _postedAt, posted_at: _postedAtSnake,
    publishedAt: _publishedAt, published_at: _publishedAtSnake,
    published_date: _publishedDate, datePosted: _datePosted, date_posted: _datePostedSnake,
    ...rest
  } = job;

  const out = {
    ...rest,
    title,
    url,
    company: trimStr(job.company) || trimStr(entry.name),
    location: normalizeLocation(job.location || job.locations),
  };

  const postedAt = firstPostedAt(
    job.postedAt, job.posted_at, job.publishedAt, job.published_at,
    job.published_date, job.datePosted, job.date_posted,
  );
  if (postedAt !== undefined) out.postedAt = postedAt;

  return out;
}

async function runLocalParser(entry) {
  const parser = entry.parser || {};
  const { command, args, cwd } = resolveInvocation(entry);
  const timeout = Number(parser.timeout_ms || LOCAL_PARSER_TIMEOUT_MS);
  const maxBuffer = Number(parser.max_buffer_bytes || LOCAL_PARSER_MAX_BUFFER_BYTES);

  // The parser's relative paths (data/parser-output/…) start where it came from.
  const { stdout } = await execFileAsync(command, args, {
    cwd,
    timeout,
    maxBuffer,
    windowsHide: true,
  });

  let payload;
  try {
    payload = JSON.parse(stdout);
  } catch {
    throw new Error('local parser returned invalid JSON');
  }

  const rawJobs = Array.isArray(payload) ? payload : payload.jobs || payload.results;
  if (!Array.isArray(rawJobs)) {
    throw new Error('local parser JSON must be an array or contain jobs[]/results[]');
  }

  return rawJobs
    .map(job => normalizeParserJob(job, entry))
    .filter(Boolean);
}

/** @type {Provider} */
export default {
  id: 'local-parser',

  detect(entry) {
    if (!entry.parser?.command) return null;

    // Not safe to run, so it is skipped.
    try {
      resolveInvocation(entry);
    } catch {
      return null;
    }

    return { url: entry.careers_url || 'local-parser' };
  },

  async fetch(entry) {
    return runLocalParser(entry);
  },
};
