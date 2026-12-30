/** One small thing they could do in an evening, on what a company has published. The pitch and the study of a job name one by the same rules. */
import { shape } from './schema.mjs';

const text = { type: 'string' };
export const TRY_FIRST = { anyOf: [{ type: 'null' }, shape({ what: text, where: text })] };

/** Where a company puts what anyone may read and run: its code, its documentation, its API. */
const PUBLIC = /^https?:\/\/(?:[^/]*\.)?(?:github\.com|gitlab\.com|huggingface\.co|npmjs\.com|pypi\.org|readthedocs\.io)\/|^https?:\/\/(?:docs?|developers?|api|dev)\.|^https?:\/\/[^?#]*\/(?:docs?|documentation|developers?|api|reference)(?:[/?#]|$)/i;
/** What is wrong with where it starts, or null. @param {{ where: string } | null | undefined} first @param {string[]} known the addresses I read */
export const notPublic = (first, known) => (!first || (known.includes(first.where) && PUBLIC.test(first.where)) ? null : `"${first.where}" is not public code, documentation or an API from the addresses you were given. Copy one that is, or make \`try_first\` null.`);
