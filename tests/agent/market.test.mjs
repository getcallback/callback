import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marketOf, marketRules } from '../../agent/market.mjs';

const from = (country, modes_dir) => ({ location: { country }, language: { modes_dir } });

test('the country picks the rules, and a set they chose wins over it', () => {
  assert.equal(marketOf(from('India')), 'modes/in');
  assert.equal(marketOf(from('India', 'modes/sg')), 'modes/sg');
  assert.equal(marketOf(from('Brazil')), null);
  assert.equal(marketOf(from('Constructor')), null, 'only a country in my list has rules');
  assert.equal(marketRules('offer', from('Brazil')), '');
});

test('a task gets only the part it needs', () => {
  const [offer, reply, form] = ['offer', 'reply', 'form'].map((part) => marketRules(part, from('India')));
  assert.match(offer, /CTC is not take-home pay[\s\S]*Notice period\.[\s\S]*Relieving letter/);
  assert.doesNotMatch(offer, /### Freshers|WebSearch/);
  assert.match(reply, /do you support a buyout/);
  assert.doesNotMatch(reply, /CTC is not take-home pay/);
  assert.match(form, /Current CTC/);
  assert.match(marketRules('reply', from('Germany', 'modes/at')), /Probemonat/);
  const study = marketRules('study', from('India'));
  assert.match(study, /CTC is not take-home pay/);
  assert.doesNotMatch(study, /Negotiation scripts/);
  const read = (years_of_experience) => marketRules('read', { ...from('India'), candidate: { years_of_experience } });
  assert.match(read(4), /For every Indian posting[\s\S]*Experience band/);
  assert.doesNotMatch(read(4), /Freshers|Relieving letter/);
  assert.match(read(0), /Batch eligibility/);
  assert.doesNotMatch(read(0), /Experience band/);
});
