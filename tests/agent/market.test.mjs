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
  assert.match(offer, /CTC is not take-home pay[\s\S]*Relieving letter[\s\S]*section 27/);
  assert.doesNotMatch(offer, /### New graduates|### Every Indian post|WebSearch/);
  assert.match(reply, /CTC is not take-home pay[\s\S]*do you support a buyout/);
  assert.match(form, /Current CTC[\s\S]*Aadhaar/);
  assert.match(marketRules('reply', from('Germany', 'modes/at')), /Probemonat/);
  const study = marketRules('study', from('India'));
  assert.match(study, /CTC is not take-home pay[\s\S]*Bonds and fees[\s\S]*Work permits/);
  assert.doesNotMatch(study, /Asking about pay|Terms of an offer/);
  assert.match(marketRules('study', from('Austria')), /Probemonat/, 'an Austrian post speaks of contract terms itself');
  const read = (years_of_experience) => marketRules('read', { ...from('India'), candidate: { years_of_experience } });
  assert.match(read(4), /Every Indian post[\s\S]*Experience band/);
  assert.doesNotMatch(read(4), /New graduates|Relieving letter|Work permits/);
  assert.match(read(0), /Batch\./);
  assert.doesNotMatch(read(0), /Experience band/);
});

test('every country gives an offer its pay, its terms and its words, and a post its pay', () => {
  for (const country of ['India', 'Austria', 'Singapore']) {
    assert.match(marketRules('offer', from(country)), /### Pay[\s\S]*### (?:Contract terms|Terms of an offer)[\s\S]*### Asking about pay/, country);
    assert.match(marketRules('read', from(country)), /### Pay/, country);
    assert.match(marketRules('study', from(country)), /### Work permits/, country);
  }
});

test('a rule goes where the prompt that reads it has a place for it, and names nothing that prompt was never given', () => {
  assert.match(marketRules('read', from('India')), /`ask_first`[\s\S]*`top_worry`[\s\S]*`scam_sign`/);
  assert.match(marketRules('study', from('India')), /`ask_first`[\s\S]*`ask_you`[\s\S]*`legitimacy`/);
  assert.match(marketRules('form', from('India')), /set `needs_you`/);
  for (const country of ['India', 'Austria', 'Singapore']) {
    for (const part of ['offer', 'reply', 'form', 'read', 'study']) {
      const rules = marketRules(part, from(country));
      assert.doesNotMatch(rules, /Block [A-G]|Signal \d|advertised_comp|guardrail|profile\.yml|cv\.md|_profile\.md|at runtime|in the Notes|`critical`/, `${country}, ${part}`);
      assert.doesNotMatch(rules, /market data|higher range/, `${country}, ${part}: a claim nobody can prove`);
    }
  }
});
