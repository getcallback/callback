// A disk without room, for a program started with `--require` of this file: a write to a path that matches CALLBACK_TEST_FULL
// leaves half of its text there and then fails, as the system does.
const fs = require('node:fs');
const full = new RegExp(process.env.CALLBACK_TEST_FULL);
for (const name of ['writeFileSync', 'appendFileSync']) {
  const write = fs[name];
  fs[name] = (file, text, ...rest) => {
    if (!full.test(String(file))) return write(file, text, ...rest);
    write(file, String(text).slice(0, String(text).length / 2), ...rest);
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
}
require('node:module').syncBuiltinESMExports();
