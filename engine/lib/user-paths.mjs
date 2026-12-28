/**
 * The person's own files: a backup copies them, an update never writes over them (docs/DATA_CONTRACT.md).
 * A path that ends in "/" is a whole folder.
 */
export const USER_PATHS = [
  '.callback-web/',
  '.env',
  'cv.md',
  'config/profile.yml',
  'config/cv-facts.json',
  'config/privacy.yml',
  'config/benchmarks.yml',
  'modes/_profile.md',
  'modes/_custom.md',
  'modes/_brief.md',
  'voice-dna.md',
  'portals.yml',
  'article-digest.md',
  'interview-prep/',
  'documents/',
  'data/',
  // A tracker in the main folder, with its two companions (resolveTrackerPath).
  'applications.md',
  'status-log.tsv',
  'follow-ups.md',
  'reports/',
  'batch/tracker-additions/',
  'output/',
  'jds/',
  'writing-samples/',
];

const slashed = (file) => String(file || '').replace(/\\/g, '/').replace(/^\.\//, '');

// templates/ holds both the shipped templates and the user's files, so names tell them apart: every shipped
// one is `cv-template*` (once also `cover-letter-template*`), and one written for an application never is.
const GENERATED_RE = /^templates\/(?:cv-(?!template(?:[.-]|$))|cover-(?!letter-template(?:[.-]|$)))[^/]+\.html$/;
export const isGeneratedTemplateArtifact = (file) => GENERATED_RE.test(slashed(file));

// A named variant, in templates/ or in a pack one folder down.
const VARIANT_RE = /^templates\/(?:[^/]+\/)?cv-template\.([a-z0-9-]+)\.html$/;

/** Whether `file` is a named design that a profile picked. `configured` has the names. "standard" is the shipped one, so a file with that name is not in use. */
export function isUserConfiguredTemplateVariant(file, configured) {
  const [, name] = slashed(file).match(VARIANT_RE) ?? [];
  return Boolean(name) && name !== 'standard' && configured.includes(name);
}
