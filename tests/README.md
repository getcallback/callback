# The tests

Each `*.test.mjs` file is one test file, and a file passes when `node <file>` ends without an error. There is nothing to
install and nothing to register: a new file runs as soon as it is in the right folder.

| Folder | What it tests | What runs it |
|---|---|---|
| `tests/agent/` (not in a folder inside it) | The agent and the installer | `node --import ./tests/temp-folder.mjs --test tests/agent/*.test.mjs` |
| `web/tests/` | The app | `npm --prefix web test` |
| `tests/providers/` | The readers of the job boards, see [ADDING_A_PROVIDER.md](../engine/providers/ADDING_A_PROVIDER.md) | `node tests/test-all.mjs` |
| the rest of `tests/` | The engine, and the files that everyone gets | `node tests/test-all.mjs` |

## Run them

```bash
node tests/test-all.mjs --quick                    # all of them, without the slow check of a PDF headline
node tests/test-all.mjs --only providers/jobicy    # only the files with this in their path
node tests/test-all.mjs --quick --jobs 4           # at most 4 files at a time
node tests/calibrate.test.mjs                      # one file
```

All that a run writes into the temporary folder of the computer goes into one folder in it, `cb-test-…`, which is removed
at the end, also when a test fails. `helpers.mjs` and the commands above load `temp-folder.mjs`, which does that.

The run prints one line for each file, and at the end everything that a failed file said. A file that runs for more than
5 minutes is stopped and counts as failed.

Some files need a browser. Without one they say what they left out, with `⚠️`. With `CALLBACK_REQUIRE_BROWSER=1` a
missing browser is a failure.

## Add one

Name it after its script, or after what it holds in place. Use `node:test`, or the `pass` and `fail` of `helpers.mjs`:

```js
import { pass, fail, ROOT } from './helpers.mjs';
```

Several files run at the same time, each in a process of its own. So:

- Make a new folder with `mkdtempSync` in `tmpdir()`, never one with a fixed name. A folder that must be inside the
  checkout starts with `SCRATCH_PREFIX` from `engine/lib/walk-tree.mjs`, which git and the other tests skip.
- Close each server and timer, or the file never ends.
- Leave room in a time limit: with every processor busy, a script takes several times longer.
- Where the code reads the clock, count each day from today ("in three days"), or the test fails once that day has
  passed. It holds at any hour too, also between midnight and two.
- Hold a limit on pure computing against `cpuMs()` of `helpers/cpu-ms.mjs`, not against the clock: a busy computer cannot break it.

## The person's files stay untouched

The tests run inside real workspaces. When `helpers.mjs` loads, it makes an empty folder, sets `CALLBACK_ROOT` to it and
removes it at the end. All files of one run, and the scripts they start, share it.

- **A test that needs data** writes it into a new folder and gives that folder to the script:
  `env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' }`. Never write over a file of the checkout and put it
  back later: a run that is stopped does not put it back, and `data/` is not in git.
- **A test that copies scripts into a folder** which must be its own data folder starts them with `env: ownRootEnv()`.
- **A test that changes the variable in its own process** calls `pinSandboxDataRoot()` when it is done.
- `SANDBOX_DATA_ROOT` is the empty folder, for a file that must be in its `output/` or `jds/`.

`data-root-guard.mjs` looks at the person's real files before the run and at the end, also after Ctrl-C. When one is
different, the run fails and names it.
