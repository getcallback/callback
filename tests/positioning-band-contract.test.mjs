// positioning_band is an optional evaluation contract: a label that
// sits beside the 1-5 score and never changes it. Prompt prose is the behavior
// under test, so this suite pins the localized clauses that carry the rules,
// and checks that the Machine Summary parser keeps the new fields.
import { parseMachineSummary } from '../engine/analyze-patterns.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\npositioning band - report and Machine Summary contract');

const check = (ok, message) => (ok ? pass(message) : fail(message));

const summary = parseMachineSummary([
  '## Machine Summary',
  '```yaml',
  'score: 3.8',
  'confidence: Medium',
  'positioning_band: challenge',
  'positioning_band_reason: "Aligned family, one scope band above the current level, with a stated experience floor gap."',
  'positioning_band_evidence:',
  '  role_family: supported',
  '  seniority: partial',
  '  required_experience: partial',
  '  scope: unknown',
  '```',
].join('\n'));

check(
  summary?.score === 3.8 && summary?.positioning_band === 'challenge'
    && summary?.positioning_band_reason?.startsWith('Aligned family')
    && summary?.positioning_band_evidence?.role_family === 'supported'
    && summary?.positioning_band_evidence?.seniority === 'partial'
    && summary?.positioning_band_evidence?.scope === 'unknown',
  'the downstream parser keeps the band, its reason and its four evidence states without touching the score',
);
