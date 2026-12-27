// tests/cv-markdown-pl-pt-it-headings.test.mjs — a Polish, Portuguese or
// Italian cv.md must expose its Experience section to the checks that read
// cv.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const { findExperienceSections, isExperienceHeading } = await import(
  pathToFileURL(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs')).href
);

const LANGUAGES = [
  {
    name: 'Polish',
    experience: '## Doświadczenie zawodowe',
    entry: '### Przykład sp. z o.o. — Warszawa',
    title: 'Inżynier backend',
    dates: '03/2021 - obecnie',
    skills: '## Umiejętności',
    names: ['Doświadczenie', 'Doświadczenie zawodowe', 'Przebieg kariery'],
    notExperience: ['Doświadczenie projektowe', 'Projekty'],
  },
  {
    name: 'Portuguese',
    experience: '## Experiência Profissional',
    entry: '### Exemplo Ltda — São Paulo',
    title: 'Engenheiro de Backend',
    dates: '03/2021 - atual',
    skills: '## Competências Técnicas',
    names: ['Experiência', 'Experiência Profissional', 'Experiências Profissionais', 'Histórico Profissional'],
    notExperience: ['Experiência Acadêmica', 'Projetos'],
  },
  {
    name: 'Italian',
    experience: '## Esperienza professionale',
    entry: '### Esempio S.r.l. — Milano',
    title: 'Ingegnere backend',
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
}

test('a heading written with combining accents reads as the precomposed name', () => {
  assert.ok(isExperienceHeading('Experie\u0302ncia Profissional'), 'decomposed Experiência Profissional');
  assert.ok(isExperienceHeading('Dos\u0301wiadczenie zawodowe'), 'decomposed Doświadczenie zawodowe');
});
