// tests/upskill-company-names.test.mjs: a company in the user's own tracker is never reported as a
// missing skill (reports name companies in their gap notes), and the exclusion is listed, not silent.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nupskill.mjs company-name exclusion (a tracked employer is not a skill gap)');

try {
  const { aggregateGaps, knownSkillsText } = await import(pathToFileURL(join(ROOT, 'engine/upskill.mjs')).href);
  const { extractSkills } = await import(pathToFileURL(join(ROOT, 'engine/skill-extract.mjs')).href);

  {
    const reports = [
      {
        num: 34,
        score: 4.5,
        gapText: "ABM program ownership named ('martech ecosystem to support ABM') — "
          + 'RECURRING GAP, third+ occurrence (Acme logged it; Snowflake earlier). '
          + 'Demandbase in cv.md skills is the honest adjacent',
      },
      {
        num: 35,
        score: 4.1,
        gapText: "ABM: 'Building a world-class Account-Based Marketing capability' is a "
          + 'CORE REMIT — a recurring gap (4th log: Snowflake, Acme, Globex, now here)',
      },
    ];
    const companyNames = new Set(['snowflake', 'acme', 'globex', 'initech']);
    const { gaps, excludedAsCompanyName } = aggregateGaps(reports, new Set(), companyNames);
    const names = gaps.map(g => g.skill);

    if (!names.includes('Snowflake')) {
      pass('a company from the user\'s own tracker is not reported as a skill gap');
    } else {
      fail(`Snowflake still reported as a skill gap => ${names.join(',')}`);
    }

    if (excludedAsCompanyName?.some(e => e.skill === 'Snowflake' && e.reports === 2)) {
      pass('the excluded company name is REPORTED (2 reports), not silently dropped');
    } else {
      fail(`excludedAsCompanyName => ${JSON.stringify(excludedAsCompanyName)}`);
    }

    const abm = gaps.find(g => g.skill === 'ABM');
    if (abm && abm.reports === 2) {
      pass('ABM surfaces from the same two sentences that used to yield only the vendor name');
    } else {
      fail(`ABM not aggregated => ${JSON.stringify(gaps.map(g => [g.skill, g.reports]))}`);
    }
  }

  {
    const { gaps } = aggregateGaps(
      [{ num: 1, score: 3.0, gapText: 'No exposure to Snowflake or Kubernetes' }],
      new Set(),
      new Set(['  SNOWFLAKE  ']),
    );
    const names = gaps.map(g => g.skill);
    if (!names.includes('Snowflake') && names.includes('Kubernetes')) {
      pass('company matching is case/whitespace-insensitive and excludes only the company');
    } else {
      fail(`case-insensitive company match => ${names.join(',')}`);
    }
  }

  // A company that is also a known skill is listed as known.
  {
    const { excludedAsKnown, excludedAsCompanyName } = aggregateGaps(
      [{ num: 1, score: 3.0, gapText: 'Needs Salesforce administration' }],
      new Set(['Salesforce']),
      new Set(['salesforce']),
    );
    if (excludedAsKnown.some(e => e.skill === 'Salesforce')
        && !excludedAsCompanyName.some(e => e.skill === 'Salesforce')) {
      pass('known-skill exclusion takes precedence over company-name exclusion');
    } else {
      fail(`bucket precedence => known=${JSON.stringify(excludedAsKnown)} company=${JSON.stringify(excludedAsCompanyName)}`);
    }
  }

  // Callers with two arguments behave the same.
  {
    const reports = [{ num: 1, score: 3.0, gapText: 'Needs Snowflake and Kubernetes' }];
    const legacy = aggregateGaps(reports, new Set());
    const explicit = aggregateGaps(reports, new Set(), new Set());
    if (legacy.gaps.map(g => g.skill).includes('Snowflake')
        && JSON.stringify(legacy.gaps) === JSON.stringify(explicit.gaps)) {
      pass('aggregateGaps stays backward-compatible when no company set is supplied');
    } else {
      fail(`backward compatibility => legacy=${JSON.stringify(legacy.gaps.map(g => g.skill))}`);
    }
  }

  // Demandbase is an ABM platform: it must not count as knowing ABM, or the gap disappears.
  {
    const knownText = knownSkillsText('## Marketing platforms\n**Paid:** Google Ads, Demandbase\n', '');
    const known = extractSkills(knownText);
    const { gaps, excludedAsKnown } = aggregateGaps(
      [{ num: 1, score: 4.1, gapText: 'ABM program ownership not claimed (Demandbase tooling listed)' }],
      known,
    );
    const names = gaps.map(g => g.skill);
    if (names.includes('ABM') && excludedAsKnown.some(e => e.skill === 'Demandbase')) {
      pass('Demandbase on the CV is excluded as known WITHOUT suppressing the ABM gap');
    } else {
      fail(`Demandbase/ABM end to end => gaps=${names.join(',')} known=${excludedAsKnown.map(e => e.skill).join(',')}`);
    }
  }
} catch (e) {
  fail(`upskill company-name tests crashed: ${e.stack || e.message}`);
}
