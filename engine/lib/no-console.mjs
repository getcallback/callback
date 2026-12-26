// engine/lib/no-console.mjs: loaded first in a program that runs apart from its starter on Windows.
//
// Such a program has no console, so Windows would open a black window for every program it starts, over what the person
// is doing. Every way to start one that does not wait ends here, also inside Playwright. One that waits says it itself.

import { ChildProcess } from 'node:child_process';

const { spawn } = ChildProcess.prototype;
ChildProcess.prototype.spawn = function hidden(options) { return spawn.call(this, { ...options, windowsHide: true }); };
