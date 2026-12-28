// The shared flag reader: `--flag=value` must not be read as an absent flag.
import { pass, fail, NODE, ROOT } from './helpers.mjs';
import { spawnSync } from 'child_process';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\ncli-flags — value-taking flags in both forms');

try {
  const { flagValue, hasFlag } = await import(pathToFileURL(join(ROOT, 'engine/lib/cli-flags.mjs')).href);

  const check = (label, actual, expected) => {
    if (actual === expected) pass(label);
    else fail(`${label} => ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };

  check('space-separated form', flagValue(['--file', 'a.md'], '--file'), 'a.md');
  check('equals form', flagValue(['--file=a.md'], '--file'), 'a.md');
  check('an absent flag is undefined', flagValue(['--summary'], '--file'), undefined);

  // Empty is not absent: the script must be able to reject it instead of using the default.
  check('an explicitly empty value is empty, not absent', flagValue(['--file='], '--file'), '');

  check('only the first = separates', flagValue(['--file=a=b.md'], '--file'), 'a=b.md');

  check('a trailing flag with no value is undefined', flagValue(['--file'], '--file'), undefined);

  check('a longer flag sharing the prefix does not match', flagValue(['--filename', 'x'], '--file'), undefined);
  check('the equals form respects the prefix boundary too', flagValue(['--filename=x'], '--file'), undefined);

  check('the equals form is found even after a bare flag', flagValue(['--file', 'space.md', '--file=eq.md'], '--file'), 'eq.md');

  check('a non-array argv yields undefined', flagValue(null, '--file'), undefined);
  check('a non-string entry is skipped', flagValue([42, '--file=a.md'], '--file'), 'a.md');

  check('hasFlag sees the space form', hasFlag(['--only', 'x'], '--only'), true);
  check('hasFlag sees a bare trailing flag', hasFlag(['--only'], '--only'), true);
  check('hasFlag sees the equals form', hasFlag(['--only=x'], '--only'), true);
  check('hasFlag sees an explicitly empty value', hasFlag(['--only='], '--only'), true);
  check('hasFlag is false when absent', hasFlag(['--summary'], '--only'), false);
  check('hasFlag respects the prefix boundary', hasFlag(['--only-me'], '--only'), false);
  check('hasFlag on a non-array is false', hasFlag(null, '--only'), false);

  const { validateFlags } = await import(pathToFileURL(join(ROOT, 'engine/lib/cli-flags.mjs')).href);

  // Safe in process: the valid path never calls process.exit.
  try {
    validateFlags(['--dry-run'], ['--dry-run', '--help', '-h'], 'usage');
    pass('a fully-valid args array returns normally, without exiting');
  } catch (e) {
    fail(`validateFlags threw on valid args: ${e.message}`);
  }
  try {
    validateFlags([], ['--dry-run', '--help', '-h'], 'usage');
    pass('an empty args array returns normally');
  } catch (e) {
    fail(`validateFlags threw on empty args: ${e.message}`);
  }

  // What exits the process runs in a child, or it would kill the test runner.
  const cliFlagsUrl = JSON.stringify(pathToFileURL(join(ROOT, 'engine/lib/cli-flags.mjs')).href);
  const runValidate = (args, knownFlags, usage, options) => {
    const script = `
      const { validateFlags } = await import(${cliFlagsUrl});
      validateFlags(${JSON.stringify(args)}, ${JSON.stringify(knownFlags)}, ${JSON.stringify(usage)}${options ? `, ${JSON.stringify(options)}` : ''});
      console.log('REACHED-END');
    `;
    return spawnSync(NODE, ['--input-type=module', '-e', script], { encoding: 'utf-8', timeout: 15000 });
  };

  {
    const r = runValidate(['--bogus'], ['--help', '-h'], 'USAGE-TEXT');
    if (r.status === 1 && /unrecognized flag\(s\): --bogus\. Valid flags: --help, -h/.test(r.stderr || '') && !/REACHED-END/.test(r.stdout || '')) {
      pass('an unrecognized flag exits 1 with the expected error');
    } else {
      fail(`unrecognized-flag case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const r = runValidate(['--help'], ['--help', '-h'], 'USAGE-TEXT');
    if (r.status === 0 && /USAGE-TEXT/.test(r.stdout || '')) {
      pass('--help prints usage and exits 0');
    } else {
      fail(`--help case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const r = runValidate(['-h'], ['--help', '-h'], 'USAGE-TEXT');
    if (r.status === 0 && /USAGE-TEXT/.test(r.stdout || '')) {
      pass('-h prints usage and exits 0');
    } else {
      fail(`-h case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const r = runValidate(['--help', '--bogus'], ['--help', '-h'], 'USAGE-TEXT');
    if (r.status === 1 && /unrecognized flag\(s\): --bogus/.test(r.stderr || '') && !/USAGE-TEXT/.test(r.stdout || '')) {
      pass('--help plus an unrecognized flag still errors (unrecognized check runs before --help)');
    } else {
      fail(`--help + unrecognized order case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const r = runValidate(['--since', '-5'], ['--since', '--help', '-h'], 'USAGE-TEXT', { valueFlags: ['--since'] });
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '')) {
      pass('a valueFlags-listed flag\'s negative-number-shaped value is not misread as unrecognized');
    } else {
      fail(`valueFlags negative-value case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    // Callers check args.includes('--dry-run'), so `--dry-run=1` would run with no dry run at all.
    const r = runValidate(['--dry-run=1'], ['--dry-run', '--help', '-h'], 'USAGE-TEXT');
    if (r.status === 1 && /unrecognized flag\(s\): --dry-run=1/.test(r.stderr || '')) {
      pass('--dry-run=1 is rejected — a boolean flag not in valueFlags may not take =value');
    } else {
      fail(`--dry-run=1 case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const r = runValidate(['--since=-5'], ['--since', '--help', '-h'], 'USAGE-TEXT', { valueFlags: ['--since'] });
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '')) {
      pass('--since=-5 is accepted — the equals form of a valueFlags-listed flag');
    } else {
      fail(`--since=-5 case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }
  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since', '--help'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 1 && /--since requires a value/.test(r.stderr || '') && !/USAGE-TEXT/.test(r.stdout || '')) {
      pass('requireOperand: --since --help is a missing operand, not a help request');
    } else {
      fail(`requireOperand before-help case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 1 && /--since requires a value/.test(r.stderr || '')) {
      pass('requireOperand: a value-taking flag ending argv reports its missing operand');
    } else {
      fail(`requireOperand end-of-argv case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  for (const next of ['-h', '-v', '-o=notes.txt']) {
    const opts = { valueFlags: ['--since', '-o'], requireOperand: true };
    const r = runValidate(['--since', next], ['--since', '--help', '-h', '-v', '-o'], 'USAGE-TEXT', opts);
    if (r.status === 1 && /--since requires a value/.test(r.stderr || '') && !/USAGE-TEXT|REACHED-END/.test(r.stdout || '')) {
      pass(`requireOperand: recognized short flag ${next} cannot supply an operand`);
    } else {
      fail(`requireOperand short-flag case ${next} => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since', '-h=1'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 1 && /unrecognized flag\(s\): -h=1/.test(r.stderr || '') && !/USAGE-TEXT|REACHED-END/.test(r.stdout || '')) {
      pass('a malformed short boolean flag is still rejected before missing-operand validation');
    } else {
      fail(`short boolean equals case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  for (const args of [['--since', '-notes.txt'], ['--since=-h']]) {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(args, ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '') && !/USAGE-TEXT/.test(r.stdout || '')) {
      pass(`requireOperand: literal dash-prefixed value survives (${args.join(' ')})`);
    } else {
      fail(`literal dash-prefixed value case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  for (const args of [['--since', ''], ['--since', '', '--help'], ['--since=', '--help']]) {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(args, ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 1 && /--since requires a value/.test(r.stderr || '') && !/USAGE-TEXT|REACHED-END/.test(r.stdout || '')) {
      pass(`requireOperand: an empty operand is missing (${JSON.stringify(args)})`);
    } else {
      fail(`empty operand case ${JSON.stringify(args)} => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    // A value of spaces is still an operand: the caller judges it.
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since', ' '], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '')) {
      pass('requireOperand: a non-empty operand of spaces still reaches the caller');
    } else {
      fail(`spaces operand case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    // requireOperand is opt-in: scan.mjs checks its values itself.
    const r = runValidate(['--since'], ['--since', '--help', '-h'], 'USAGE-TEXT', { valueFlags: ['--since'] });
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '')) {
      pass('without requireOperand a missing operand still falls through to the caller');
    } else {
      fail(`opt-in guard case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--help'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 0 && /USAGE-TEXT/.test(r.stdout || '')) {
      pass('requireOperand: --help alone still prints usage and exits 0');
    } else {
      fail(`requireOperand help-alone case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since', '-5'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 0 && /REACHED-END/.test(r.stdout || '')) {
      pass('requireOperand: --since -5 passes through, a negative value is an operand');
    } else {
      fail(`requireOperand negative case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const r = runValidate(['--since=7', '--help'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (r.status === 0 && /USAGE-TEXT/.test(r.stdout || '')) {
      pass('requireOperand: --since=7 --help shows help, the equals form is complete');
    } else {
      fail(`requireOperand equals-then-help case => status=${r.status} stdout=${r.stdout} stderr=${r.stderr}`);
    }
  }

  {
    const opts = { valueFlags: ['--since'], requireOperand: true };
    const rEmpty = runValidate(['--since='], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (rEmpty.status === 1 && /--since requires a value/.test(rEmpty.stderr || '')) {
      pass('requireOperand: --since= (empty value) is rejected as a missing operand');
    } else {
      fail(`requireOperand empty equals case => status=${rEmpty.status} stdout=${rEmpty.stdout} stderr=${rEmpty.stderr}`);
    }

    const rValid = runValidate(['--since=2026-01-01'], ['--since', '--help', '-h'], 'USAGE-TEXT', opts);
    if (rValid.status === 0 && /REACHED-END/.test(rValid.stdout || '')) {
      pass('requireOperand: --since=2026-01-01 passes with non-empty operand');
    } else {
      fail(`requireOperand valid equals case => status=${rValid.status} stdout=${rValid.stdout} stderr=${rValid.stderr}`);
    }
  }

} catch (e) {
  fail(`cli-flags tests crashed: ${e.message}`);
}
