// The shipped title negatives reject support-agent jobs, not senior roles that name a support team.
// Negatives are substrings, so a bare domain word also catches every level above.

import { readFileSync } from 'fs';
import { join } from 'path';
import * as yaml from 'js-yaml';
import { pass, fail, ROOT } from './helpers.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';

console.log('\nexample config — support negatives name the role, not the domain');

const cfg = yaml.load(readFileSync(join(ROOT, 'templates/portals.example.yml'), 'utf-8'));
const matches = buildTitleFilter(cfg.title_filter);

const mustReject = ['Customer Care Agent', 'Senior Customer Care Agent'];
const leaked = mustReject.filter((t) => matches(t) !== false);
if (leaked.length === 0) {
  pass('the example config still rejects customer-care agent roles');
} else {
  fail(`support-agent titles leaked through: ${JSON.stringify(leaked)}`);
}

const mustKeep = ['AI Agents Manager: Customer Care', 'AI Support Delivery Manager: Customer Care'];
const dropped = mustKeep.filter((t) => matches(t) !== true);
if (dropped.length === 0) {
  pass('a senior AI role naming customer care as its domain is not vetoed');
} else {
  fail(`domain-qualified senior roles rejected: ${JSON.stringify(dropped)}`);
}

const negatives = (cfg.title_filter?.negative || []).filter((k) => typeof k === 'string');
if (!negatives.includes('Customer Care')) {
  pass('the bare domain negative is not present');
} else {
  fail('"Customer Care" is back as a bare negative — it vetoes senior roles in that domain');
}
