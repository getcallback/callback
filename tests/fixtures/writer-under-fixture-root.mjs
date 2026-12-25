// Child process for tests/suite-ignores-inherited-tracker.test.mjs. It is
// started WITH an inherited CALLBACK_TRACKER, loads the shared helpers the way
// a suite does, pins the fixture root given as argv[2], reports the tracker
// that root resolves to, and changes a status there through run().
import { run, NODE } from '../helpers.mjs';
import { resolveTrackerPathForWrite } from '../../engine/path-resolver.mjs';

const fixtureRoot = process.argv[2];
process.env.CALLBACK_ROOT = fixtureRoot;
console.log(`RESOLVED=${resolveTrackerPathForWrite(fixtureRoot)}`);
run(NODE, ['engine/set-status.mjs', '--row', '1', 'Responded']);
