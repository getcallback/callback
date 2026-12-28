/** A skill in plain words on a CV: a language is held to their history like a tool, and what nothing there shows is theirs to check. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { unproven } from '../../agent/cv.mjs';
import { deniedClaim, says } from '../../agent/untrue.mjs';

const approved = { candidate: { title: 'Engineer' }, experience: [{ company: 'Kitebird Labs', role: 'Engineer', dates: '2021 - 2026', bullets: [] }], skills: [{ category: '', items: 'Python | Fire safety' }] };
const page = (...items) => ({ ...approved, projects: [], awards: [], certifications: [], skills: [{ category: 'Skills', items: ['Python', ...items].join(' | ') }] });
const HISTORIES = {
  english: `# Tara Quill\n\n## Kitebird Labs\n- Mentored two engineers and led the on-call rota\n- Analysed claims data and presented it to stakeholders\n- Served German customers from the Leeds office\n- Wrote the runbooks\n- Published a library and hired its first maintainer\n\n## Publications\n\n## Languages\n- English (native), Hindi: mother tongue\n- French, B1. Basic Spanish\n- No Italian yet`,
  german: '# Jonas Feld\n\n- Betreute 40 Kunden\n- Leitete drei Projekte und führte fünf Mitarbeiter\n- Wertete Daten der Werkstatt aus\n\n## Sprachen\n- Deutsch (Muttersprache), Englisch (B2)\n- Französisch: Grundkenntnisse',
  list: 'Skills: Negotiation | Budget planning | Python | Fluent in English, Tamil and Telugu | Polish and Czech, both basic',
};
const result = (history, item) => {
  const { wrong, fresh } = unproven(page(item), approved, HISTORIES[history]);
  return wrong?.includes(`"${item}"`) ? 'refused' : wrong ?? (fresh.length ? `marked ${fresh}` : 'passes');
};
const TABLE = {
  english: {
    refused: ['Fluent German', 'Italian', 'Fluent Mandarin', 'Fluent French', 'French C1', 'Spanish (B2)', 'Native Bengali'],
    marked: ['German', 'Public speaking', 'Salsa dancing', 'Negotiation', 'Community building', 'American Sign Language', 'UI polish'],
    passes: ['English', 'Native English', 'Hindi (native)', 'French (B1)', 'Intermediate French', 'Spanish', 'Mentoring', 'Data analysis', 'Stakeholder communication', 'Leadership', 'Technical writing', 'Hiring', 'Fire safety', 'Presentation skills'],
  },
  german: {
    refused: ['Spanisch fließend', 'Englisch (C1)', 'Fluent French'],
    marked: ['Vertragsrecht'],
    passes: ['Deutsch', 'German (native)', 'Englisch, gut', 'Grundkenntnisse Französisch', 'Kundenbetreuung', 'Projektleitung', 'Mitarbeiterführung', 'Datenauswertung'],
  },
  list: {
    refused: ['Fluent Hindi', 'Native Telugu', 'Fluent Polish'],
    marked: ['Event hosting'],
    passes: ['Fluent Tamil', 'Telugu', 'Basic Polish', 'Budgeting', 'Negotiating'],
  },
};

test('a skill in plain words that their history does not show is refused or marked, and a fair other word passes', () => {
  for (const [history, sorts] of Object.entries(TABLE)) for (const [sort, items] of Object.entries(sorts)) for (const item of items) assert.equal(result(history, item), sort === 'marked' ? `marked ${item}` : sort, `${history}: ${item}`);
});

test('a skill they say is not true is found on the page, and the next page may not have it', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'plain-skills-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const [denied, other] = ['Public speaking', 'Salsa dancing'];
  assert.deepEqual([says(page(denied), denied), says(page(other), denied)], [true, false]);
  assert.equal(deniedClaim(page(other), [other], root), null, 'they have said nothing yet');
  writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify({ a: { q: { kind: 'line', quote: denied }, answer: { value: 'no' } } }));
  assert.equal(deniedClaim(page(other), [other], root), null);
  assert.match(deniedClaim(page(denied), [denied], root), /not true of them: "Public speaking"/);
});
