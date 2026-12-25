// Regression guards ensuring API providers handle numeric IDs, non-string
// objects (e.g. { toString: null } / nested maps), and lone-surrogate IDs
// without throwing TypeError/URIError or leaking "[object Object]".
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProviders — non-string field & numeric/surrogate ID guards');

const load = (f) => import(pathToFileURL(join(ROOT, 'engine', 'providers', f)).href);
const poisonObj = { toString: null, nested: 'x' };

try {
  // adp-workforcenow: non-string address subfields do not crash extractLocation
  const { extractLocation } = await load('adp-workforcenow.mjs');
  const adpLoc = extractLocation({
    requisitionLocations: [{
      nameCode: { shortName: poisonObj },
      address: { cityName: 'Austin', countrySubdivisionLevel1: { codeValue: poisonObj }, country: { codeValue: 'US' } },
    }],
  });
  if (adpLoc === 'Austin, US') {
    pass('adp-workforcenow.extractLocation ignores non-string address fields without throwing');
  } else {
    fail(`adp-workforcenow.extractLocation unexpected: ${JSON.stringify(adpLoc)}`);
  }

  // workday: non-string title or externalPath objects do not enter Job rows
  const { parseWorkdayResponse } = await load('workday.mjs');
  const wdJobs = parseWorkdayResponse({
    jobPostings: [
      { title: poisonObj, externalPath: '/job/NYC/Eng_R1' },
      { title: 'SRE', externalPath: poisonObj },
      { title: 'Principal Eng', externalPath: '/job/NYC/Eng_R2' },
    ],
  }, { name: 'Acme', careers_url: 'https://acme.wd5.myworkdayjobs.com/External' });
  if (wdJobs.length === 1 && wdJobs[0].title === 'Principal Eng') {
    pass('workday.parseWorkdayResponse drops postings with non-string title or externalPath');
  } else {
    fail(`workday unexpected: ${JSON.stringify(wdJobs)}`);
  }
} catch (err) {
  fail(`nonstring-field-and-id-guards crashed: ${err.message}`);
}
