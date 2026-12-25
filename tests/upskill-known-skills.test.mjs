// tests/upskill-known-skills.test.mjs: the functions of upskill.mjs, imported
// directly. Everything here is a string in and a value out.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { load as yamlLoad } from 'js-yaml';

console.log('\nupskill.mjs known-skills helpers');

try {
  const {
    yamlValueText,
    stripMarkdownComments,
    knownSkillsText,
    aggregateGaps,
  } = await import(pathToFileURL(join(ROOT, 'engine/upskill.mjs')).href);
  const { extractSkills } = await import(pathToFileURL(join(ROOT, 'engine/skill-extract.mjs')).href);

  // ── yamlValueText ─────────────────────────────────────────────────────────
  // The bug this exists for: a skill named in a YAML COMMENT must not become a
  // known skill, because known skills are SUPPRESSED from the gap map. The
  // comment forms below are ordinary config hygiene, and two of them say the
  // user does NOT have the thing.
  const commented = yamlValueText([
    '# not using Kubernetes anymore, moved to ECS',
    '# considering a Snowflake migration in 2027',
    'skills:',
    '  - Python',
  ].join('\n'));
  if (!/Kubernetes|Snowflake/.test(commented) && /Python/.test(commented)) {
    pass('yamlValueText drops comment-only skills (Kubernetes/Snowflake) and keeps real values (Python)');
  } else {
    fail(`yamlValueText comment handling => ${JSON.stringify(commented)}`);
  }

  // A `#` inside a quoted string is data, not a comment — the reason this parses
  // YAML instead of stripping with a regex.
  const hashInString = yamlValueText('note: "C# and F# on .NET"');
  if (hashInString.includes('C# and F# on .NET')) pass('yamlValueText keeps a "#" that lives inside a quoted string');
  else fail(`yamlValueText quoted-hash => ${JSON.stringify(hashInString)}`);

  // Keys count as text: `skills: {Python: expert}` puts the skill in key position.
  const keyPosition = yamlValueText('skills:\n  Terraform: expert\n');
  if (keyPosition.includes('Terraform')) pass('yamlValueText emits mapping KEYS, not just values');
  else fail(`yamlValueText key position => ${JSON.stringify(keyPosition)}`);

  // Unparseable YAML falls back to raw text — degrade to over-eager suppression,
  // never to "no known skills", which would flood the map with false gaps.
  const broken = 'this: [is: not: valid: yaml\n  - Kubernetes';
  if (yamlValueText(broken) === broken) pass('yamlValueText falls back to raw text on a YAML parse error');
  else fail('yamlValueText should return the raw text when yamlLoad throws');

  // The fixture has to actually be cyclic, or the walk assertion below proves
  // nothing. Assert the loop on a SINGLE load: two loads build two independent
  // object trees, so a cross-load identity check could never hold.
  {
    const cyclicDoc = yamlLoad('root: &a\n  name: Python\n  self: *a\n');
    if (cyclicDoc?.root?.self === cyclicDoc?.root) {
      pass('the cyclic-alias fixture really produces a cycle, so the walk below has one to terminate on');
    } else {
      fail('cyclic fixture no longer produces a cycle — rewrite it, not the guard');
    }
  }

  // A cyclic anchor/alias graph must terminate, not RangeError the whole run.
  // The try//catch around yamlLoad cannot help — the throw would happen in the walk.
  try {
    const cyclic = yamlValueText('root: &a\n  self: *a\n  skill: Kafka\n');
    if (cyclic.includes('Kafka')) {
      pass('yamlValueText walks a cyclic YAML alias graph without recursing forever');
      if (extractSkills(cyclic).has('Kafka')) {
        pass('extractSkills retains a skill from cyclic yamlValueText output');
      } else {
        fail(`extractSkills cyclic YAML => ${JSON.stringify(cyclic)}`);
      }
    } else fail(`yamlValueText cyclic alias => ${JSON.stringify(cyclic)}`);
  } catch (e) {
    fail(`yamlValueText threw on a cyclic alias graph: ${e.message}`);
  }

  if (yamlValueText('') === '' && yamlValueText(null) === '' && yamlValueText(undefined) === '') {
    pass('yamlValueText returns "" for empty/null/undefined');
  } else {
    fail('yamlValueText should return "" for empty/null/undefined');
  }

  // ── stripMarkdownComments ─────────────────────────────────────────────────
  // cv.md ships from a template full of <!-- guidance -->, and users leave notes
  // in the same form.
  const md = stripMarkdownComments('# CV\n<!-- removed the CISSP line, was never accurate -->\nPython, AWS\n');
  if (!md.includes('CISSP') && md.includes('Python') && md.includes('AWS')) {
    pass('stripMarkdownComments removes <!-- ... --> guidance and keeps real content');
  } else {
    fail(`stripMarkdownComments => ${JSON.stringify(md)}`);
  }

  const multi = stripMarkdownComments('A\n<!--\nKubernetes\nSnowflake\n-->\nB\n<!-- Kafka -->C');
  if (!/Kubernetes|Snowflake|Kafka/.test(multi) && multi.includes('A') && multi.includes('B') && multi.includes('C')) {
    pass('stripMarkdownComments handles multi-line and multiple comment blocks');
  } else {
    fail(`stripMarkdownComments multi-block => ${JSON.stringify(multi)}`);
  }

  // The replacement is a NEWLINE, not '': `<!-- x -->` between two skills must
  // not fuse them into one token for the extractor downstream.
  if (stripMarkdownComments('Go<!-- note -->Rust').trim().split('\n').length === 2) {
    pass('stripMarkdownComments replaces a comment with a newline, so neighbours cannot fuse');
  } else {
    fail(`stripMarkdownComments should separate neighbours: ${JSON.stringify(stripMarkdownComments('Go<!-- note -->Rust'))}`);
  }

  if (stripMarkdownComments(null) === '' && stripMarkdownComments(undefined) === '') {
    pass('stripMarkdownComments returns "" for null/undefined');
  } else {
    fail('stripMarkdownComments should return "" for null/undefined');
  }

  // ── knownSkillsText ───────────────────────────────────────────────────────
  // One definition, so the aggregate and targeted paths cannot drift.
  const known = knownSkillsText(
    '# CV\n<!-- dropped Kubernetes in 2025 -->\nPython\n',
    '# considering Snowflake\nskills:\n  - Terraform\n',
  );
  if (known.includes('Python') && known.includes('Terraform')
      && !known.includes('Kubernetes') && !known.includes('Snowflake')) {
    pass('knownSkillsText composes both strippers: markdown + YAML comments gone, real skills kept');
  } else {
    fail(`knownSkillsText => ${JSON.stringify(known)}`);
  }

  // The same composition asserted through the extractor the CLI actually uses:
  // what reaches the known set is what suppresses gaps downstream. `leaked` is
  // the baseline — if raw concatenation stopped leaking, the fixture would be
  // asserting nothing and this block would go green for the wrong reason.
  {
    const profile = [
      'candidate:',
      '  full_name: "Test User"',
      '# We dropped Kubernetes last year and never picked up Terraform.',
      'skills:',
      '  - Python',
    ].join('\n');
    const cv = '# CV\n\n<!-- template note: list Snowflake if you have used it -->\n\n## Skills\nSQL, AWS\n';

    const leaked = extractSkills([cv, profile].join('\n'));
    if (leaked.has('Kubernetes') && leaked.has('Snowflake')) {
      pass('raw concatenation still leaks comment-only skills, so the fixture below is meaningful');
    } else {
      fail(`the raw-concat fixture no longer reproduces the leak: ${[...leaked].join(',')}`);
    }

    const fixed = extractSkills(knownSkillsText(cv, profile));
    const ghosts = ['Kubernetes', 'Terraform', 'Snowflake'].filter(skill => fixed.has(skill));
    const reals = ['Python', 'SQL', 'AWS'].filter(skill => !fixed.has(skill));
    if (ghosts.length === 0 && reals.length === 0) {
      pass('extractSkills over knownSkillsText drops every comment-only skill and keeps Python/SQL/AWS');
    } else {
      fail(`known-skills composition => leaked=${ghosts.join(',')} dropped=${reals.join(',')}`);
    }

    // A skill in KEY position stays known — dropping keys would narrow what
    // counts as known, a different behaviour change than removing comments.
    if (extractSkills(yamlValueText('skills:\n  Python: expert\n')).has('Python')) {
      pass('a skill in KEY position survives into the known set');
    } else {
      fail('a skill in key position was dropped from the known set');
    }
  }

  // ── aggregateGaps ─────────────────────────────────────────────────────────
  {
    // Weighting is (5.0 − score) per report, counted once per report regardless
    // of how many times a report repeats the skill.
    const { gaps } = aggregateGaps(
      [
        { num: 3, score: 2.0, gapText: 'Kubernetes Kubernetes Kubernetes' },
        { num: 4, score: 4.5, gapText: 'Kubernetes' },
      ],
      new Set(),
    );
    const k = gaps.find(g => g.skill === 'Kubernetes');
    if (k && k.reports === 2 && Math.abs(k.weightedScore - 3.5) < 1e-9) {
      pass('aggregateGaps weights by (5 − score) and counts presence once per report, not once per mention');
    } else {
      fail(`aggregateGaps weighting => ${JSON.stringify(k)}`);
    }
  }

  {
    // Known-skill suppression must be canonical-to-canonical: "Java" in the CV
    // must not swallow a "JavaScript" gap.
    const { gaps, excludedAsKnown } = aggregateGaps(
      [{ num: 1, score: 2.0, gapText: 'Missing JavaScript and Kubernetes' }],
      new Set(['Java', 'Kubernetes']),
    );
    const names = gaps.map(g => g.skill);
    if (names.includes('JavaScript') && !names.includes('Kubernetes')
        && excludedAsKnown.some(e => e.skill === 'Kubernetes')) {
      pass('aggregateGaps excludes known Kubernetes without letting known "Java" swallow the JavaScript gap');
    } else {
      fail(`aggregateGaps suppression => gaps=${names.join(',')} excluded=${excludedAsKnown.map(e => e.skill).join(',')}`);
    }
  }

  {
    // Tiers are fixed, explainable thresholds over the low-fit share — not
    // quantiles, which are noise at N=5.
    const { gaps, totalLowFit } = aggregateGaps([
      { num: 10, score: 2.0, gapText: 'Terraform' },
      { num: 11, score: 2.5, gapText: 'Terraform' },
      { num: 12, score: 3.0, gapText: 'Terraform and Spark' },
      { num: 13, score: 3.5, gapText: 'nothing here' },
      { num: 14, score: 3.9, gapText: 'nothing here' },
    ], new Set());
    const terraform = gaps.find(g => g.skill === 'Terraform');
    const spark = gaps.find(g => g.skill === 'Spark');
    if (totalLowFit === 5 && terraform?.tier === 'Critical' && spark?.tier === 'Low') {
      pass('aggregateGaps tiers 3/5 low-fit reports as Critical and 1/5 as Low');
    } else {
      fail(`aggregateGaps tiering => lowFit=${totalLowFit} terraform=${terraform?.tier} spark=${spark?.tier}`);
    }
  }
} catch (e) {
  fail(`upskill known-skills tests crashed: ${e.stack || e.message}`);
}
