/**
 * upload-name.mjs: the file name an employer sees for the CV, `First-Last-Role-CV.pdf`. The PDF on disk keeps its own name,
 * because the manifest and the matchers depend on it.
 */

import fs from 'node:fs';

/**
 * "José Müller" -> "Jose-Muller": Latin accents dropped, any run that is not a letter, mark or digit becomes "-". Letters
 * of every script stay, and only a Latin letter loses its mark: the breve of "й" is part of the letter.
 * With recaseCaps (the candidate's name), a surname in capitals is recased: "Jane DOE" -> "Jane-Doe". Not for the role,
 * where BI or COBOL stay as written.
 * @param {string} s
 * @param {{ recaseCaps?: boolean }} [opts]
 * @returns {string}
 */
export function fileWords(s, { recaseCaps = false } = {}) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => (recaseCaps && w.length >= 2 && /\p{Lu}/u.test(w) && !/\p{Ll}/u.test(w)
      ? w[0] + w.slice(1).toLowerCase()
      : w))
    .join('-');
}

/**
 * The role, cut at its first qualifier: "Data Engineer, Data Quality" -> "Data Engineer", "Analyst (Remote)" -> "Analyst".
 * A form title such as "Data Engineer @ Acme" or "Analyst at Acme" loses the company first.
 * @param {string} role
 * @returns {string}
 */
export function shortRole(role) {
  const withoutCompany = String(role ?? '').split(/\s+@\s+|\s+at\s+(?=[A-Z])/)[0];
  return withoutCompany.replace(/\s*\([^()]*\)/g, '').split(/\s*(?:,|\(|\s[-–—|·•]\s)/)[0].trim();
}

/**
 * `First-Last-Role-CV.pdf`, without whichever part is unknown.
 * @param {{ fullName?: string, role?: string }} opts
 * @returns {string}
 */
export function cvUploadName({ fullName, role } = {}) {
  return [fileWords(fullName ?? '', { recaseCaps: true }), fileWords(shortRole(role ?? '')), 'CV'].filter(Boolean).join('-') + '.pdf';
}

/** `First-Last-Letter-Company.pdf`. @param {{ fullName?: string, company?: string }} opts */
export const letterUploadName = ({ fullName, company } = {}) => `${fileWords(`${fullName ?? ''} Letter ${company ?? ''}`)}.pdf`;

/**
 * What fillSession passes to setInputFiles: the path, or with a name to show, Playwright's payload of that name and the bytes.
 * @param {string} cvPath
 * @param {string} [uploadName]
 * @returns {string | { name: string, mimeType: string, buffer: Buffer }}
 */
export function cvUploadFile(cvPath, uploadName) {
  if (!uploadName) return cvPath;
  return { name: uploadName, mimeType: 'application/pdf', buffer: fs.readFileSync(cvPath) };
}
