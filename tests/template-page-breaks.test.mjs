// tests/template-page-breaks.test.mjs: in every CV template a project's tech line is never left alone
// at the top of a page. The CSS is checked, not a render, so it runs with only Node. It cannot show
// that the renderer obeys the rule.
import { readFileSync, existsSync } from 'fs';
import { relative, join, dirname } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';
import { SHIPPED_DESIGNS } from './helpers/shipped-designs.mjs';

console.log('\nCV template page-break control — no orphaned project tech line');

/**
//  * Innermost CSS rules as {selectors, declarations} pairs, also inside `@media print`.
//  * Comments and `{{PLACEHOLDER}}` are removed first: their braces would break the matching.
//  *
//  * @param {string} css - Stylesheet text (a full template file is fine).
//  * @returns {Array<{selectors: string[], decls: string}>}
//  */
function rules(css) {
  const clean = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\{[^{}]*\}\}/g, 'PLACEHOLDER');
  const out = [];
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({
      selectors: m[1].split(',').map((s) => s.trim()).filter(Boolean),
      decls: m[2],
    });
  }
  return out;
}

/** Whether any rule targeting `selector` declares `prop: value`. */
function declares(parsed, selector, prop, value) {
  const exact = new RegExp(`(^|\\s|>|\\+|~)${selector.replace('.', '\\.')}(\\s|$|:)`);
  const decl = new RegExp(`(^|[;{\\s])${prop}\\s*:\\s*${value}\\s*(;|$)`);
  return parsed.some((r) => r.selectors.some((s) => exact.test(s)) && decl.test(r.decls));
}

/**
//  * Whether a template renders `.project-tech`, styled or not. Only a template pack whose own
//  * sections/projects.html has no such class does not.
//  */
function emitsProjectTech(t) {
  if (!t.pack) return true;
  const partial = join(dirname(t.path), 'sections', 'projects.html');
  if (!existsSync(partial)) return true; // built-in builder still emits it
  return /project-tech/.test(readFileSync(partial, 'utf-8'));
}

if (SHIPPED_DESIGNS.length === 0) {
  fail('no HTML CV templates discovered');
} else {
  pass(`discovered ${SHIPPED_DESIGNS.length} HTML CV templates to check`);
}

const templates = [];
for (const t of SHIPPED_DESIGNS) {
  if (emitsProjectTech(t)) {
    templates.push(t);
    continue;
  }
  pass(
    `${relative(ROOT, t.path).replace(/\\/g, '/')}: pack authors its own sections/projects.html `
      + 'with no .project-tech — nothing to orphan, page-break rules not applicable'
  );
}

for (const t of templates) {
  const rel = relative(ROOT, t.path).replace(/\\/g, '/');
  const css = readFileSync(t.path, 'utf-8');
  const parsed = rules(css);

  // A template with no .project-tech rule still renders the div, so it is not skipped.

  // A .project that never splits is also enough.
  const atomicProject = declares(parsed, '.project', 'break-inside', 'avoid');

  // Either side of the break may forbid it.
  const guarded = declares(parsed, '.project-tech', 'break-before', 'avoid')
    || declares(parsed, '.project-desc', 'break-after', 'avoid');

  if (atomicProject) {
    pass(`${rel}: .project is atomic (break-inside: avoid) — cannot split before the tech line`);
  } else if (guarded) {
    pass(`${rel}: forbids a break immediately before .project-tech`);
  } else {
    fail(`${rel}: .project may split across pages but nothing forbids a break before `
      + `.project-tech — a bare tech line can land alone atop the next page. Add `
      + `\`.project-tech { break-before: avoid; page-break-before: avoid; }\``);
  }

  // Each modern break property keeps its older alias.
  for (const [selector, prop] of [
    ['.project-tech', 'break-before'],
    ['.project-desc', 'break-after'],
    ['.project-title', 'break-after'],
    ['.project', 'break-inside'],
  ]) {
    if (declares(parsed, selector, prop, 'avoid')
      && !declares(parsed, selector, `page-${prop}`, 'avoid')) {
      fail(`${rel}: ${selector} has ${prop}: avoid without the paired page-${prop}: avoid`);
    }
  }

  // A project title is not the last thing on a page.
  if (declares(parsed, '.project-title', 'break-after', 'avoid')) {
    pass(`${rel}: .project-title still carries break-after: avoid`);
  } else if (!atomicProject) {
    fail(`${rel}: .project-title lost break-after: avoid — a title can be orphaned at the bottom of a page`);
  }
}
