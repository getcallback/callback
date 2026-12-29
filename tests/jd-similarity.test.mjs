import { jaccardSimilarity, tokenize } from '../engine/jd-similarity.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\njd-similarity.mjs — how alike two job posts are');

function ok(label, cond) {
  if (cond) pass(label);
  else fail(label);
}

ok('tokenization is case-insensitive', tokenize('React react TypeScript').size === 2);
ok('tokenization keeps technical punctuation', tokenize('Node.js C++ C# F#').has('node.js'));
ok('tokenization preserves plus/hash language suffixes', ['c++', 'c#', 'f#'].every(token => tokenize(`Build with ${token}`).has(token)));
ok('dots and dashes around a word are no part of it', [...tokenize('-ci/cd- and node.js. (pre-train) ... --')].join() === 'ci/cd,node.js,pre-train');
ok('identical text scores 1', jaccardSimilarity('Vue React Node', 'Vue React Node') === 1);
ok('unrelated text scores 0', jaccardSimilarity('Flutter mobile', '法律 财务') === 0);

// Chinese has no spaces between words, so a run of Han characters is split into
// overlapping character pairs instead of being kept as one clause-long token.
const ZH_POSTING = '岗位职责：负责后端服务开发，使用Go和Kubernetes构建高并发系统。任职要求：三年以上后端开发经验，熟悉MySQL和Redis。';
const ZH_REWORDED = '职位描述：参与后端系统的设计与开发，基于Go与Kubernetes搭建高并发服务。我们希望你：熟悉MySQL、Redis，有三年以上后端经验。';
ok('Latin terms inside Chinese text become their own tokens',
  ['go', 'kubernetes', 'mysql', 'redis'].every(token => tokenize(ZH_POSTING).has(token)));
ok('Chinese text is tokenized into character pairs', tokenize('后端开发').has('后端') && tokenize('后端开发').has('开发'));
{
  // 𠮷 is outside the BMP (two UTF-16 units), so pairs are built by code point.
  const tokens = [...tokenize('𠮷野家')];
  ok('a Han character outside the BMP pairs whole',
    tokens.length === 2 && tokens[0] === '𠮷野' && tokens[1] === '野家');
}
// Japanese mixes kanji and kana in one word, so the verbs must not be cut off.
ok('a Japanese word that mixes kanji and kana stays whole',
  tokenize('設計を行う').has('設計を行う')
  && jaccardSimilarity('ソフトウェア 設計を行う', 'ソフトウェア 設計を学ぶ') < 0.5);
ok('Chinese stop words are removed inside a run', !tokenize('负责后端开发').has('负责'));
ok('one changed character in a Chinese posting keeps a high score',
  jaccardSimilarity(ZH_POSTING, ZH_POSTING.replace('三年', '五年')) > 0.8);
const ZH_UNRELATED = '财务审计岗位：负责年度报表审计与税务申报，熟悉会计准则。';
ok('a reworded Chinese posting for the same role scores above an unrelated one',
  jaccardSimilarity(ZH_POSTING, ZH_REWORDED) > 0.25 && jaccardSimilarity(ZH_POSTING, ZH_UNRELATED) < 0.1);
