/**
 * The Pending and Processed headings of data/pipeline.md. Each modes/<lang>/pipeline.md lets the agent write them in its own
 * language, so all who read or write that file use this table.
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

// Without accents and case, so "Traitées" is the "Traitees" that modes/fr writes.
const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const KIND = new Map(SECTION_PAIRS.flatMap(([pending, processed]) => [
  [fold(pending), 'pending'],
  [fold(processed), 'processed'],
]));

/**
 * @param {string} line - One line of pipeline.md.
 * @returns {'pending'|'processed'|null} The section that a `## ` heading opens.
 */
export function sectionKind(line) {
  const m = /^##[ \t]+(.+?)[ \t]*\r?$/.exec(line);
  return m ? KIND.get(fold(m[1])) ?? null : null;
}
