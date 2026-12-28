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

  // A skill named in a YAML comment must not become a known skill: known skills are left out of the gap map.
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

  const hashInString = yamlValueText('note: "C# and F# on .NET"');
  if (hashInString.includes('C# and F# on .NET')) pass('yamlValueText keeps a "#" that lives inside a quoted string');
  else fail(`yamlValueText quoted-hash => ${JSON.stringify(hashInString)}`);

  const keyPosition = yamlValueText('skills:\n  Terraform: expert\n');
  if (keyPosition.includes('Terraform')) pass('yamlValueText emits mapping KEYS, not just values');
  else fail(`yamlValueText key position => ${JSON.stringify(keyPosition)}`);

  // Unreadable YAML falls back to raw text, never to "no known skills", which would invent gaps.
  const broken = 'this: [is: not: valid: yaml\n  - Kubernetes';
  if (yamlValueText(broken) === broken) pass('yamlValueText falls back to raw text on a YAML parse error');
  else fail('yamlValueText should return the raw text when yamlLoad throws');

  // The fixture must really be cyclic. Checked on one load: two loads share no objects.
  {
    const cyclicDoc = yamlLoad('root: &a\n  name: Python\n  self: *a\n');
    if (cyclicDoc?.root?.self === cyclicDoc?.root) {
      pass('the cyclic-alias fixture really produces a cycle, so the walk below has one to terminate on');
    } else {
      fail('cyclic fixture no longer produces a cycle — rewrite it, not the guard');
    }
  }

  // A cycle must end. The try around yamlLoad would not catch it: the walk would throw.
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

  // `leaked` is the baseline: the fixture must leak when text is only joined.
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

    if (extractSkills(yamlValueText('skills:\n  Python: expert\n')).has('Python')) {
      pass('a skill in KEY position survives into the known set');
    } else {
      fail('a skill in key position was dropped from the known set');
    }
  }

  {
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
    // Fixed thresholds, not quantiles, which are noise for five reports.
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
