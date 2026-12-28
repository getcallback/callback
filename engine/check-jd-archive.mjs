// Whether a report holds the words of the job post, because its link stops working when the job is filled. A heading alone,
// a placeholder, a pointer to a file in jds/, a sign-in or error page and a summary do not count.

import { JD_HEADING_RE, NEXT_REPORT_SECTION_RE } from './lib/jd-archive-section.mjs';

// A shorter section is no post, but a note like "(see URL above)".
export const MIN_ARCHIVE_CHARS = 40;

// Longer than MIN_ARCHIVE_CHARS, so the length alone would let it pass.
const UNFILLED_TEMPLATE_PLACEHOLDER =
  "(the posting's full text, pasted verbatim — see requirement below)";

// Removed and not made one space: a line break between two Chinese or Japanese characters stands for no space.
const normalizePlaceholder = (text) => text.replace(/\s+/g, '');

// The placeholder of older batch reports. It names a file, so only its shape can be matched.
// The "Posted: ..." line above and the --- below can be there although nobody filled in the text.
const BATCH_TEMPLATE_PLACEHOLDER_RE = /^\{the JD text from .+ pasted here verbatim\}$/i;
function isUnfilledTemplatePlaceholder(strippedSection) {
  const withoutPostedLine = strippedSection.replace(POSTED_LINE_RE, '');
  return normalizePlaceholder(withoutPostedLine) === normalizePlaceholder(UNFILLED_TEMPLATE_PLACEHOLDER)
    || BATCH_TEMPLATE_PLACEHOLDER_RE.test(withoutPostedLine.replace(/^-{3,}\s*$/gm, '').trim().replace(/\s+/g, ' '));
}

// A section may point to a file in jds/ when the post is too long. That is not the text, and the file may not be there, so the
// caller has to look. Only when the sentence is all there is: a real post can mention such a path.
const POSTED_LINE_RE = /^Posted:.*$/im;
const POINTER_SENTENCE_RE =
  /^See\s+jds\/[^\s()]+\.(?:md|pdf)\s+for the full archive(?:\s*\(archive-posting\.mjs\s+--report=\d+\))?\.?$/i;

function isPathOnlyPointer(strippedSection) {
  const withoutPostedLine = strippedSection.replace(POSTED_LINE_RE, '').trim();
  return POINTER_SENTENCE_RE.test(withoutPostedLine);
}

// Pages that came back in place of the post and are long enough to pass for one. Each rule matches a sentence of such a page and
// never a name or one word: a security job can ask for Cloudflare, Imperva or CAPTCHA. "This posting has closed" is
// not here, because a closed post can still hold its text.
const NON_CONTENT_MARKERS = [
  {
    category: 'service-unavailable',
    reason: 'looks like a service interruption, not a posting',
    re: /(?:Workday is currently unavailable|We are experiencing a service interruption|your service will be restored as quickly as possible)/i,
  },
  {
    category: 'login-wall',
    reason: 'looks like a sign-in/login wall, not a posting',
    re: /(sign in to view this job|join linkedin to see who you know at|please log in to continue|sign in to continue)/i,
  },
  {
    category: '404-shell',
    reason: 'looks like a 404 / page-not-found shell, not a posting',
    re: /(404\s*(?:error|not found)|page not found|this job posting is no longer available)/i,
  },
  {
    category: 'access-denied',
    reason: 'looks like an Access Denied bot-block page, not a posting',
    re: /(you don['’]t have permission to access\b[^\n]*\bon this server|reference\s*#([\w.]+)\s+https?:\/\/errors\.edgesuite\.net\/\2\b)/i,
  },
  {
    category: 'access-denied',
    // A support job can quote the first half, so the second is needed too. On the page they stand on two lines.
    reason: 'looks like a PerimeterX/HUMAN Access Denied page, not a posting',
    re: /access to this page has been denied[\s\S]{0,120}?\b(?:automation tools|press (?:&|and) hold)\b/i,
  },
  {
    category: 'access-denied',
    // Both halves: "request unsuccessful" alone is any server error.
    reason: 'looks like an Imperva/Incapsula denial, not a posting',
    re: /request unsuccessful[\s\S]{0,120}?incapsula incident id/i,
  },
  {
    category: 'access-denied',
    // The title of the page, with its dash: a post can name the product.
    reason: 'looks like a Sucuri firewall denial, not a posting',
    re: /sucuri website firewall\s*(?:-|–|—|\|)\s*access denied/i,
  },
  {
    category: 'paywall',
    reason: 'looks like a paywall/subscription interstitial, not a posting',
    re: /(subscribe to continue reading|this content is for subscribers)/i,
  },
  {
    category: 'js-required',
    reason: 'looks like a "please enable JavaScript" shell, not a posting',
    // "Enable JavaScript and cookies to continue" is the sentence of Cloudflare.
    re: /(please enable javascript|enable javascript and cookies to continue|this site requires javascript|<noscript)/i,
  },
  {
    category: 'paraphrase',
    // Claude writes the post in its own words when it may not quote it, and says so. Only such sentences match:
    // a post itself can ask to "paraphrase source material" or speak of "restated financials".
    reason: 'says it is a paraphrase or restatement, not the verbatim posting',
    re: /(\(paraphras(?:e|ed)\b[^)\n]*\)\s*(?::|$)|\b(?:what follows|the following|(?:the )?(?:text|passages?|content) below|this(?: (?:description|section|posting|text|summary|document))?) (?:is|are) (?:a |an )?(?:(?:close|detailed|faithful|complete|non-fabricated|full|accurate)[ ,]+)*(?:paraphrase|paraphrased|restatement|restated)\b|\bthis section restates\b|\bthis (?:description|section|posting|text|summary|document) (?:was|has been|is) (?:paraphrased|restated)\b|^[\s*_>#-]*(?:paraphrased|restated) (?:from|version)\b|[—–-]\s*paraphras(?:e|ed)\s*$|\b(?:what follows|the following|(?:the )?(?:text|passages?|content) below|this (?:is|description|section|posting|text|summary|document))[^.\n]{0,60}?\bnot (?:a |the )?(?:literal|verbatim) (?:copy|quote|text|reproduction|archive|posting)\b|\bparaphrase,? not (?:a |the )?(?:literal|verbatim)\b|\b(?:tool|fetcher|evaluator|scraper)\b[^.\n]{0,30}?\b(?:could|would|did|can) ?not (?:be )?(?:reproduc|quot|return|captur|copi)\w*[^.\n]{0,40}\b(?:literal|verbatim)\b)/im,
  },
  {
    category: 'bot-challenge',
    reason: 'looks like a bot-verification/challenge page, not a posting',
    re: /(checking your browser before accessing|verify(?:ing)? (?:that )?you are (?:a )?human|please stand by,? while we (?:are )?check(?:ing)? your browser|cloudflare ray id|captcha verification required to continue|please enable js and disable any ad blocker|our systems have detected unusual traffic)/i,
  },
];

export function detectNonContentMarker(strippedSection) {
  for (const marker of NON_CONTENT_MARKERS) {
    if (marker.re.test(strippedSection)) return marker;
  }
  return null;
}

// The text of the section, or null without its heading.
export function extractStrippedJdSection(content) {
  const text = String(content ?? '');
  const m = JD_HEADING_RE.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const nextHeadingOffset = rest.search(NEXT_REPORT_SECTION_RE);
  const section = nextHeadingOffset === -1 ? rest : rest.slice(0, nextHeadingOffset);
  // Again and again: taking out an inner `<!--...-->` can put a new one together from the pieces around it.
  let stripped = section;
  let prev;
  do {
    prev = stripped;
    stripped = stripped.replace(/<!--[\s\S]*?-->/g, '');
  } while (stripped !== prev);
  return stripped.trim();
}

// The heading counts too: Claude may say it only there ("## Job Description (paraphrase, not verbatim)").
export function detectJdSectionMarker(content) {
  const stripped = extractStrippedJdSection(content);
  if (stripped === null) return null;
  const heading = JD_HEADING_RE.exec(String(content ?? ''))[0];
  // The heading is never text of the post, so a plain "not verbatim" is enough there.
  const headingDisclosure = /\bnot (?:a |the )?(?:literal|verbatim)\b/i.test(heading)
    ? NON_CONTENT_MARKERS.find((m) => m.category === 'paraphrase')
    : null;
  return detectNonContentMarker(stripped) ?? detectNonContentMarker(heading) ?? headingDisclosure;
}

export function hasEmbeddedJdArchive(content) {
  const stripped = extractStrippedJdSection(content);
  if (stripped === null) return false;
  if (isUnfilledTemplatePlaceholder(stripped)) return false;
  if (isPathOnlyPointer(stripped)) return false;
  if (detectJdSectionMarker(content)) return false;
  return stripped.length >= MIN_ARCHIVE_CHARS;
}
