// The SSRF rules of engine/providers/ADDING_A_PROVIDER.md, checked on every provider: a host
// guard that is a no-op lets a portals.yml entry or a redirect reach another host.
// Comments are stripped first, since a provider may quote the rule it follows.

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from '../helpers.mjs';

console.log('\nProvider — SSRF host-guard anchoring (ADDING_A_PROVIDER.md section 2)');

const PROVIDERS_DIR = join(ROOT, 'engine', 'providers');

function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

// `_` files are shared helpers; _http.mjs holds the redirect default.
const providerFiles = readdirSync(PROVIDERS_DIR)
  .filter((f) => f.endsWith('.mjs') && !f.startsWith('_'))
  .sort();

// Or every check below passes over an empty list.
if (providerFiles.length >= 50) {
  pass(`${providerFiles.length} providers discovered`);
} else {
  fail(`only ${providerFiles.length} providers discovered — the scan has lost its subject`);
}

const sources = new Map(
  providerFiles.map((f) => [f, codeOnly(readFileSync(join(PROVIDERS_DIR, f), 'utf-8'))]),
);

{
  const offenders = [...sources]
    // `\s*` on both sides of the colon.
    .filter(([, code]) => /redirect\s*:\s*['"]follow['"]/.test(code))
    .map(([f]) => f);

  if (offenders.length === 0) {
    pass("no provider passes redirect:'follow'");
  } else {
    fail(
      "these providers pass redirect:'follow', so a redirect can reach an address the IP guard "
      + `cleared for a different host (ADDING_A_PROVIDER.md section 2): ${offenders.join(', ')}`,
    );
  }
}

// A host guard is a regex applied to a host: `.test(…hostname)`, inline or a named constant.
// Recognized by use, not by shape: a guard that lost its `^` must still be examined, and
// host-shaped regexes that only extract need no anchor.
{
  // Tolerates escapes and `[...]`, so a `/` inside one does not cut the literal.
  const REGEX_LITERAL = String.raw`\/(?:[^\/\n\\\[]|\\.|\[(?:[^\]\\]|\\.)*\])+\/[a-z]*`;
  const testedRe = new RegExp(`(${REGEX_LITERAL}|[A-Za-z_$][\\w$]*)\\s*\\.test\\(\\s*([^)]{0,60})`, 'g');
  const literalRe = new RegExp(`^${REGEX_LITERAL}$`);

  // Anchored at the end, and at the start by ^, (^|\.) or a leading dot.
  // /[a-z0-9-]+\.taleo\.net/ would accept eviltaleo.net.
  const hasEndAnchor = (body) => /\$$/.test(body.trimEnd());
  const hasStartAnchor = (body) => body.startsWith('^')
    || /^\((?:\?:)?\^\|\\\./.test(body)
    || body.startsWith('\\.');

  // Keyed by file and pattern: one constant is tested at several call sites.
  const byGuard = new Map();
  const unresolved = [];
  const addGuard = (file, body, shown) => {
    byGuard.set(`${file}::${shown}`, { file, body, shown });
  };

  for (const [file, code] of sources) {
    for (const m of code.matchAll(testedRe)) {
      const [, receiver, arg] = m;
      if (!/host/i.test(arg)) continue; // not applied to a hostname

      if (literalRe.test(receiver)) {
        const body = receiver.slice(1, receiver.lastIndexOf('/'));
        addGuard(file, body, receiver);
        continue;
      }
      const decl = code.match(
        new RegExp(`\\b${receiver}\\s*=\\s*(${REGEX_LITERAL})`),
      );
      if (decl) {
        const lit = decl[1];
        addGuard(file, lit.slice(1, lit.lastIndexOf('/')), `${receiver} = ${lit}`);
      } else {
        // Reported, never dropped silently.
        unresolved.push(`${file}: ${receiver}.test(${arg.trim()})`);
      }
    }
  }

  const guards = [...byGuard.values()];

  // Or "0 offenders" means nothing.
  if (guards.length >= 20) {
    pass(`${guards.length} host-validation regexes examined`);
  } else {
    fail(
      `only ${guards.length} host-validation regexes found — the detection has rotted, and the `
      + 'anchor checks below are passing over an empty list',
    );
  }

  if (unresolved.length === 0) {
    pass('every host-validation regex resolved to a pattern');
  } else {
    fail(
      'these regexes are tested against a hostname but their pattern could not be resolved, so '
      + `they are NOT covered by the anchor checks below: ${unresolved.join(' | ')}`,
    );
  }

  const missingEnd = guards.filter((g) => !hasEndAnchor(g.body)).map((g) => `${g.file}: ${g.shown}`);
  if (missingEnd.length === 0) {
    pass('every host-validation regex is anchored at the end');
  } else {
    fail(
      'these host guards have no trailing $, so tenant.vendordomain.com.evil.example passes: '
      + missingEnd.join(' | '),
    );
  }

  const missingStart = guards.filter((g) => !hasStartAnchor(g.body)).map((g) => `${g.file}: ${g.shown}`);
  if (missingStart.length === 0) {
    pass('every host-validation regex is anchored at the start');
  } else {
    fail(
      'these host guards have no leading ^, no (^|\\.) alternation and no leading dot, so '
      + `evilvendordomain.com passes: ${missingStart.join(' | ')}`,
    );
  }

  // `.` matches any character, so `vendordomainXcom` would pass.
  const unescapedDot = guards
    .filter((g) => /(?<!\\)\.(?=[a-z]{2,}(\$|\\|$|\)))/.test(g.body))
    .map((g) => `${g.file}: ${g.shown}`);
  if (unescapedDot.length === 0) {
    pass('every host-validation regex escapes its dots');
  } else {
    fail(
      'these host guards leave a dot unescaped, so vendordomainXcom passes: '
      + unescapedDot.join(' | '),
    );
  }
}

// Recognized by the argument (a dotted suffix), not the receiver's name: the host is often
// aliased first.
{
  const endsWithRe = /([A-Za-z_$][\w$]*)\s*\.endsWith\(\s*['"]([^'"]+)['"]/g;
  let examined = 0;
  const dotless = [];

  for (const [file, code] of sources) {
    for (const m of code.matchAll(endsWithRe)) {
      const [, receiver, value] = m;
      if (!/^\.?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) continue; // not a domain suffix
      examined += 1;
      if (!value.startsWith('.')) {
        dotless.push(`${file}: ${receiver}.endsWith('${value}')`);
      }
    }
  }

  if (examined >= 5) {
    pass(`${examined} endsWith() suffix guards examined`);
  } else {
    fail(
      `only ${examined} endsWith() suffix guards found — the suffix detection has rotted`,
    );
  }

  if (dotless.length === 0) {
    pass('every endsWith() suffix guard keeps its leading dot');
  } else {
    fail(
      'these suffix guards omit the leading dot, so evilvendordomain.com passes: '
      + dotless.join(' | '),
    );
  }
}
