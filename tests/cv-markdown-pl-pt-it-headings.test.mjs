// tests/cv-markdown-pl-pt-it-headings.test.mjs — a Polish, Portuguese or
// Italian cv.md must expose its Experience section to the checks that read
// cv.md. Without the names in engine/lib/cv-markdown.mjs, cv-title-check and
// verify-cv-structure report "did not run" for such a cv.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const { findExperienceSections, isExperienceHeading, EXPERIENCE_HEADING_NAMES } = await import(
  pathToFileURL(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs')).href
);
const { parseCvExperience, checkTitles } = await import(pathToFileURL(join(ROOT, 'engine/cv-title-check.mjs')).href);

const LANGUAGES = [
  {
    name: 'Polish',
    experience: '## Doświadczenie zawodowe',
    entry: '### Przykład sp. z o.o. — Warszawa',
    company: 'Przykład sp. z o.o.',
    title: 'Inżynier backend',
    newTitle: 'Lider zespołu backend',
    dates: '03/2021 - obecnie',
    skills: '## Umiejętności',
    names: ['Doświadczenie', 'Doświadczenie zawodowe', 'Przebieg kariery'],
    notExperience: ['Doświadczenie projektowe', 'Projekty'],
  },
  {
    name: 'Portuguese',
    experience: '## Experiência Profissional',
    entry: '### Exemplo Ltda — São Paulo',
    company: 'Exemplo Ltda',
    title: 'Engenheiro de Backend',
    newTitle: 'Líder Técnico de Backend',
    dates: '03/2021 - atual',
    skills: '## Competências Técnicas',
    names: ['Experiência', 'Experiência Profissional', 'Experiências Profissionais', 'Histórico Profissional'],
    notExperience: ['Experiência Acadêmica', 'Projetos'],
  },
  {
    name: 'Italian',
    experience: '## Esperienza professionale',
    entry: '### Esempio S.r.l. — Milano',
    company: 'Esempio S.r.l.',
    title: 'Ingegnere backend',
    newTitle: 'Responsabile tecnico backend',
    dates: '03/2021 - oggi',
    skills: '## Competenze tecniche',
    names: ['Esperienza', 'Esperienza professionale', 'Esperienze professionali', 'Esperienza lavorativa', 'Esperienze lavorative', 'Percorso professionale'],
    notExperience: ['Esperienza di volontariato', 'Progetti'],
  },
];

function cv(lang) {
  return [
    '# CV', '',
    lang.experience, '',
    lang.entry, `**${lang.title}**`, lang.dates, '',
    '- Python', '',
    lang.skills, '',
    '- Go, Python',
    '- Kafka, Redis',
  ].join('\n');
}

for (const lang of LANGUAGES) {
  for (const name of lang.names) {
    test(`${lang.name}: "${name}" is an Experience heading`, () => {
      assert.ok(isExperienceHeading(name), `isExperienceHeading(${name})`);
      assert.ok(EXPERIENCE_HEADING_NAMES.includes(name), `EXPERIENCE_HEADING_NAMES lists ${name}`);
    });
  }

  for (const name of lang.notExperience) {
    test(`${lang.name}: "${name}" is not an Experience heading`, () => {
      assert.equal(isExperienceHeading(name), false);
    });
  }

  test(`${lang.name}: the Experience section is found, up to the next level-2 heading`, () => {
    const sections = findExperienceSections(cv(lang));
    assert.equal(sections.length, 1, 'one Experience section found');
    const lines = sections.flat();
    assert.ok(lines.includes(lang.entry), 'the entry heading is inside the section');
    assert.ok(!lines.some((line) => line.includes('Kafka')), 'the skills section is not part of it');
  });

  test(`${lang.name}: cv-title-check compares titles against the cv.md`, () => {
    const cvEntries = parseCvExperience(cv(lang));
    assert.equal(cvEntries.length, 1, 'one cv.md entry parsed');
    const result = checkTitles(cvEntries, [{ company: lang.company, title: lang.newTitle, dates: lang.dates }]);
    assert.equal(result.mismatches.length, 1, 'the changed title is reported');
    assert.equal(result.mismatches[0].cvTitle, lang.title);
    assert.equal(result.mismatches[0].tailoredTitle, lang.newTitle);
  });
}

test('a heading written with combining accents reads as the precomposed name', () => {
  assert.ok(isExperienceHeading('Experie\u0302ncia Profissional'), 'decomposed Experiência Profissional');
  assert.ok(isExperienceHeading('Dos\u0301wiadczenie zawodowe'), 'decomposed Doświadczenie zawodowe');
});
