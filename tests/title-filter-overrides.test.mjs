// One company can accept more titles than the general filter.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('Title filter overrides (scan-ats-full.mjs per-company broadening)');
try {
  const { buildTitleFilterOverrides, buildTitleFilterWithOverrides } =
    await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { buildTitleFilter } = await import(pathToFileURL(join(ROOT, 'engine/title-keywords.mjs')).href);

  const titleFilterConfig = {
    positive: ['instructional designer', 'edtech'],
    negative: ['intern'],
  };
  const overridesConfig = [
    {
      companies: ['uwaterloo', 'UBC'], // mixed case — matching must be case-insensitive
      positive_extra: ['Administrator', 'Coordinator', 'Registrar'],
    },
  ];
  const overridesMap = buildTitleFilterOverrides(overridesConfig);
  const filter = buildTitleFilterWithOverrides(titleFilterConfig, overridesMap);

  // A company matching an override gets the broadened net applied.
  if (filter('Program Administrator', 'uwaterloo') === true) {
    pass('title_filter_overrides: an override-listed company matches on positive_extra keywords');
  } else {
    fail('title_filter_overrides: override-listed company should match on positive_extra');
  }
  if (filter('Program Administrator', 'UBC') === true) {
    pass('title_filter_overrides: company-slug matching is case-insensitive');
  } else {
    fail('title_filter_overrides: company-slug matching should be case-insensitive');
  }

  // The global negative list still applies even under an override.
  if (filter('Administrator Intern', 'uwaterloo') === false) {
    pass('title_filter_overrides: global negative keywords still reject override matches');
  } else {
    fail('title_filter_overrides: global negative list should still apply under an override');
  }

  // A company NOT in any override list is completely unaffected — regression
  // guard: the override mechanism must be a strict no-op for everyone else.
  if (filter('Program Administrator', 'some-other-company') === false) {
    pass('title_filter_overrides: a non-listed company is unaffected by positive_extra');
  } else {
    fail('title_filter_overrides: a non-listed company must not get the broadened net');
  }
  if (filter('Program Administrator', undefined) === false) {
    pass('title_filter_overrides: no company slug at all behaves like the plain global filter');
  } else {
    fail('title_filter_overrides: missing company slug should fall back to the global filter only');
  }
  // Titles that already pass the global filter still pass, override or not.
  const plain = buildTitleFilter(titleFilterConfig);
  if (filter('Instructional Designer', 'some-other-company') === plain('Instructional Designer')) {
    pass('title_filter_overrides: global-filter-passing titles are unaffected by the override mechanism');
  } else {
    fail('title_filter_overrides: global filter behavior must be identical outside overrides');
  }

  // An override with an empty/missing positive_extra does not crash and adds nothing.
  const emptyOverridesMap = buildTitleFilterOverrides([
    { companies: ['uwaterloo'], positive_extra: [] },
    { companies: ['fanshawec'] }, // positive_extra missing entirely
  ]);
  const emptyFilter = buildTitleFilterWithOverrides(titleFilterConfig, emptyOverridesMap);
  if (emptyFilter('Program Administrator', 'uwaterloo') === false && emptyFilter('Program Administrator', 'fanshawec') === false) {
    pass('title_filter_overrides: empty/missing positive_extra does not crash and adds no matches');
  } else {
    fail('title_filter_overrides: empty/missing positive_extra should be a no-op, not a crash');
  }

  // Malformed title_filter_overrides (not an array, junk entries) must not crash.
  const junkMap = buildTitleFilterOverrides('not-an-array');
  const junkMap2 = buildTitleFilterOverrides([null, 42, { companies: 'not-an-array' }, { companies: ['x'], positive_extra: 'not-an-array' }]);
  if (junkMap.size === 0 && junkMap2.size === 0) {
    pass('buildTitleFilterOverrides ignores malformed title_filter_overrides without crashing');
  } else {
    fail('buildTitleFilterOverrides should ignore malformed entries and produce an empty map');
  }

  // No overrides at all (absent config) → identical behavior to buildTitleFilter directly.
  const noOverridesFilter = buildTitleFilterWithOverrides(titleFilterConfig, buildTitleFilterOverrides(undefined));
  if (noOverridesFilter('Coordinator', 'uwaterloo') === plain('Coordinator') && noOverridesFilter('Coordinator', 'uwaterloo') === false) {
    pass('title_filter_overrides: absent title_filter_overrides is a strict no-op');
  } else {
    fail('title_filter_overrides: absent config should behave exactly like buildTitleFilter alone');
  }
} catch (e) {
  fail(`title filter overrides tests crashed: ${e.message}`);
}
