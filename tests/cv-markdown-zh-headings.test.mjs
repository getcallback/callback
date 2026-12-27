// tests/cv-markdown-zh-headings.test.mjs — a Chinese cv.md must expose its
// Experience and Skills sections to the checks that read cv.md.
//
// generate-pdf.mjs and verify-ats.mjs already read 工作经历 and 技能 as the
// Experience and Skills sections, and jd-skill-gap.mjs reads Chinese
// requirement headings in a JD. The cv.md readers did not: engine/lib/cv-markdown.mjs
// knew English and Spanish Experience names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const { findExperienceSections, isExperienceHeading } = await import(
  pathToFileURL(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs')).href
);

function cvWithSkillsHeading(heading) {
  return [
    '# 张三',
    '',
    '## 工作经历',
    '',
    '### 示例科技 — 上海',
    '**后端工程师**',
    '2021年3月 - 至今',
    '',
    '- 使用 Python 开发内部工具',
    '',
    heading,
    '',
    '- 编程语言：Go、Python',
    '- 中间件：Kafka、Redis',
  ].join('\n');
}

for (const name of ['工作经历', '工作经验', '专业经历', '工作經歷', '工作經驗', '專業經歷']) {
  test(`"${name}" is an Experience heading`, () => {
    assert.ok(isExperienceHeading(name), `isExperienceHeading(${name})`);
  });
}

for (const name of ['项目经历', '教育经历', '实习经历与工作经历', '工作经历总结', '經歷']) {
  test(`"${name}" is not an Experience heading`, () => {
    assert.equal(isExperienceHeading(name), false);
  });
}

test('a Chinese Experience section is found, up to the next level-2 heading', () => {
  const sections = findExperienceSections(cvWithSkillsHeading('## 技能'));
  assert.equal(sections.length, 1, 'one Experience section found');
  const lines = sections.flat();
  assert.ok(lines.includes('### 示例科技 — 上海'), 'the entry heading is inside the section');
  assert.ok(!lines.some((line) => line.includes('编程语言')), 'the skills section is not part of it');
});
