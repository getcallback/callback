// Every tracked YAML file parses. .github/ is read by GitHub, so it may hold several documents; the rest is
// read with yaml.load, as the code does.

import { pass, fail, ROOT } from './helpers.mjs';
import { lstatSync, readFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join, relative } from 'path';
import * as yaml from 'js-yaml';

console.log('\nevery tracked YAML file must parse');

/**
 * @returns {{files: string[], error: string|null}} every tracked *.yml/*.yaml. The error is returned,
 * not thrown, so that it is counted as a failure.
 */
function yamlFiles() {
  try {
    // -z, so an odd path cannot split a record. No pathspec: git's are case sensitive.
    const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], {
      encoding: 'utf-8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const files = out
      .split('\0')
      .filter((p) => {
        const lower = p.toLowerCase();
        return lower.endsWith('.yml') || lower.endsWith('.yaml');
      })
      .map((p) => join(ROOT, p));
    return { files, error: null };
  } catch (err) {
    return { files: [], error: err.message.split('\n')[0] };
  }
}

// Guard the guard: the parse step must reject broken YAML and a second document.
const BROKEN_FIXTURE = "attributes:\n  description: A generic client (`User-agent: *`)?\n";
const FIXED_FIXTURE = 'attributes:\n  description: "A generic client (`User-agent: *`)?"\n';
const MULTIDOC_FIXTURE = 'a: 1\n---\nb: 2\n';
let detectorRejects = false;
try {
  yaml.loadAll(BROKEN_FIXTURE);
} catch {
  detectorRejects = true;
}
let detectorAccepts = true;
try {
  yaml.loadAll(FIXED_FIXTURE);
} catch {
  detectorAccepts = false;
}
let loadRejectsMultiDoc = false;
try {
  yaml.load(MULTIDOC_FIXTURE);
} catch {
  loadRejectsMultiDoc = true;
}
if (detectorRejects && detectorAccepts && loadRejectsMultiDoc) {
  pass('parser rejects an unquoted embedded `: `, accepts the quoted form, and load() rejects a multi-document stream');
} else {
  fail(
    `detector broken: rejects=${detectorRejects} accepts=${detectorAccepts} loadRejectsMultiDoc=${loadRejectsMultiDoc} — it would pass the sweep regardless of the files`,
  );
}

const offenders = [];
// of the tree than it claims.
const unreadable = [];

const { files, error: discoveryError } = yamlFiles();
for (const file of files) {
  const rel = relative(ROOT, file);
  let text;
  try {
    // ls-files lists symlinks too: one to /dev/zero or a FIFO would hang the read. A hard failure, not a skip.
    if (!lstatSync(file).isFile()) {
      unreadable.push(`${rel} (not a regular file)`);
      continue;
    }
    text = readFileSync(file, 'utf-8');
  } catch (err) {
    unreadable.push(`${rel} (${err.code || err.message})`);
    continue;
  }
  const isGithub = rel.split(/[\\/]/)[0] === '.github';
  try {
    if (isGithub) yaml.loadAll(text);
    else yaml.load(text);
  } catch (err) {
    offenders.push(`${rel}: ${err.message.split('\n')[0]}`);
  }
}

if (discoveryError !== null) {
  fail(`could not list tracked YAML files, so the sweep ran against nothing: ${discoveryError}`);
} else if (files.length === 0) {
  fail('git ls-files produced no *.yml/*.yaml — the YAML syntax sweep scanned nothing');
} else if (unreadable.length > 0) {
  fail(`could not read ${unreadable.length} tracked YAML file(s), so the sweep is incomplete: ${unreadable.join(', ')}`);
} else if (offenders.length === 0) {
  pass(`all ${files.length} tracked YAML files parse`);
} else {
  fail(`YAML file(s) that do not parse: ${offenders.join(' · ')}`);
}
