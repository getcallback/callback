// The full sweep hands a provider that pays extra per posting (Workday's detail
// requests) the title decision processJobs() applies afterwards, so no request
// goes to a title the sweep then drops.
import { readFileSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\nscan-ats-full — title decision for the provider');

if (/provider\.fetch\(entry, \{ \.\.\.ctx, titleWanted: titleFilter \}\)/.test(readFileSync(join(ROOT, 'engine/scan-ats-full.mjs'), 'utf-8'))) pass('the provider gets the title filter');
else fail('the provider is not told which titles are wanted');
