// tests/distributed-licenses.test.mjs — artifacts we redistribute must carry
// the license text their licenses require.
//
// templates/fonts/ ships OFL 1.1 font binaries (embedded in every rendered CV via
// templates/one-page/). OFL 1.1 requires the license to accompany
// redistribution, so every family in templates/fonts/ needs an OFL file.

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { ROOT, pass, fail } from './helpers.mjs';

console.log('\nDistributed license files');

const FONTS = join(ROOT, 'templates', 'fonts');
const families = new Set(
  readdirSync(FONTS)
    .filter(f => f.endsWith('.woff2'))
    .map(f => f.replace(/(-screen)?-(latin(-ext)?|\d+)\.woff2$/, '')),
);
for (const family of families) {
  const license = join(FONTS, `${family}-OFL.txt`);
  if (existsSync(license) && /SIL Open Font License, Version 1\.1/.test(readFileSync(license, 'utf8'))) {
    pass(`templates/fonts/${family}-OFL.txt accompanies the ${family} font files`);
  } else {
    fail(`templates/fonts/ ships ${family} without templates/fonts/${family}-OFL.txt (OFL 1.1 requires the license with redistribution)`);
  }
}
if (existsSync(join(FONTS, 'README.md'))) pass('templates/fonts/README.md names the upstream font sources');
else fail('templates/fonts/README.md is missing — it should name the upstream source of each font family');
