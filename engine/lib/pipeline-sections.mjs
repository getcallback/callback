/**
 * pipeline-sections.mjs — the Pending and Processed headings of data/pipeline.md.
 *
 * Each modes/<lang>/pipeline.md tells the agent to write these two sections in
 * its own language, and to keep the language an existing file already uses.
 * Every script that reads or writes that file shares this one table.
 */

const SECTION_PAIRS = [
  ['Pending', 'Processed'],
  ['Pendientes', 'Procesadas'],
  ['Pendentes', 'Processadas'],
  ['Offen', 'Verarbeitet'],
  ['En attente', 'Traitees'],
  ['In attesa', 'Elaborati'],
  ['In afwachting', 'Verwerkt'],
  ['Afventer', 'Behandlede'],
  ['Venter', 'Behandlet'],
  ['Oczekujące', 'Przetworzone'],
  ['Bekleyenler', 'İşlenenler'],
  ['Menunggu', 'Diproses'],
  ['Ожидающие', 'Обработанные'],
  ['Очікуючі', 'Оброблені'],
  ['लंबित', 'संसाधित'],
  ['대기', '처리 완료'],
];

// Accents and case are folded, so a hand-typed "Traitées" matches the
// "Traitees" that modes/fr writes.
const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const KIND = new Map(SECTION_PAIRS.flatMap(([pending, processed]) => [
  [fold(pending), 'pending'],
  [fold(processed), 'processed'],
]));

/**
 * @param {string} line - One line of pipeline.md.
 * @returns {'pending'|'processed'|null} The section a `## ` heading opens, or null.
 */
export function sectionKind(line) {
  const m = /^##[ \t]+(.+?)[ \t]*\r?$/.exec(line);
  return m ? KIND.get(fold(m[1])) ?? null : null;
}
