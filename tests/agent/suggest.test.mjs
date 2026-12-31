/** What a suggested answer may say. Made-up people only. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { notBacked, saysLeftOut, spoken } from '../../agent/suggest.mjs';

const answer = (...sentences) => ({ asks_about: 'them', sentences: sentences.map(([says, ...from]) => ({ says, from })) });

test('the pay in their own post is a reason anybody can give, and nothing else in it becomes theirs', () => {
  const known = { given: 'I want 55 lakh fixed.', question: 'My reason is one thing. Your own post gives this range, and my figure lies inside it.', job: 'We pay ₹50 to 62 lakh fixed. You know React and Rust.' };
  const reason = answer(['My reason is that your own post gives ₹50 to 62 lakh fixed.', '₹50 to 62 lakh fixed']);
  assert.equal(notBacked(reason, known), null);
  assert.equal(spoken(reason, known), 'My reason is that your own post gives ₹50 to 62 lakh fixed.', 'and no gap in brackets stands in its place');
  assert.match(notBacked(answer(['I know React and Rust, as your post asks.', 'You know React and Rust']), known), /is the company's/);
  assert.match(notBacked(answer(['I built a service that your post pays ₹50 to 62 lakh for.', '₹50 to 62 lakh fixed']), known), /is the company's/);
});

test('a stronger answer does not say what the advice on it, or on one before it, tells them to leave out', () => {
  const again = answer(['I was hoping for 55 lakh fixed.']);
  const before = 'Say "I am asking for 55 lakh fixed", and leave out "a bit low" and "I was hoping". Then ask if it is possible.';
  assert.match(saysLeftOut(again, [before, 'Give the range in the post.']), /says "I was hoping", and your advice tells them to leave that out/);
  assert.equal(saysLeftOut(answer(['I am asking for 55 lakh fixed.']), [before]), null, 'what it tells them to say is fine');
  assert.equal(saysLeftOut(again, ['Leave out the bonus, and say "I was hoping for 55 lakh fixed".', undefined]), null);
});
