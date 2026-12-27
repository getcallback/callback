/**
 * listing-fingerprint.mjs: one key for one posting, whatever its URL is.
 * docs/listing-fingerprint.md has the rules.
 */
import { createHash } from 'node:crypto';

const LISTING_FINGERPRINT_VERSION = 1;
const TRIPLE_FIELDS = ['ats_provider', 'board_slug', 'posting_id'];

function object(value, name, fields) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`${name} must be an object`);
  }
  if (Reflect.ownKeys(value).some(key => !fields.includes(key))) {
    throw new TypeError(`${name} contains unsupported fields`);
  }
  if (Object.values(Object.getOwnPropertyDescriptors(value)).some(descriptor => !Object.hasOwn(descriptor, 'value'))) {
    throw new TypeError(`${name} must contain data properties, not accessors`);
  }
  if (fields.some(field => field in value && !Object.hasOwn(value, field))) {
    throw new TypeError(`${name} must use own properties`);
  }
}

// Keep board/posting identifiers opaque: no casing, Unicode normalization,
// punctuation removal, URL decoding or numeric coercion can merge two IDs.
function triple(value) {
  object(value, 'strong', TRIPLE_FIELDS);
  let missing = false;
  for (const field of TRIPLE_FIELDS) {
    const part = value[field];
    if (part === undefined) {
      missing = true;
      continue;
    }
    if (typeof part !== 'string') throw new TypeError(`strong.${field} must be a string`);
    if (!part.trim()) {
      missing = true;
      continue;
    }
    if (part !== part.trim() || /[\u0000-\u001f\u007f]/u.test(part)) {
      throw new TypeError(`strong.${field} must not contain controls or surrounding whitespace`);
    }
    if (field === 'ats_provider' && !/^[a-z][a-z0-9_-]*$/.test(part)) {
      throw new TypeError('strong.ats_provider must be a lowercase provider slug');
    }
  }
  if (missing) return null;
  return Object.fromEntries(TRIPLE_FIELDS.map(field => [field, value[field]]));
}

/**
 * The key of a posting, or null when its identity is incomplete. Unknown
 * fields and malformed values throw; the input is never modified.
 * @param {{ats_provider?: string, board_slug?: string, posting_id?: string}} identity
 * @returns {string|null}
 */
export function listingKeyOf(identity) {
  const strong = triple(identity);
  if (!strong) return null;
  const bytes = JSON.stringify(['listing-fingerprint', LISTING_FINGERPRINT_VERSION,
    ...TRIPLE_FIELDS.map(field => strong[field])]);
  return `listing_v1_${createHash('sha256').update(bytes, 'utf8').digest('hex')}`;
}
