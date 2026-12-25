// Shared User-Agent string, so every caller advertises the same identifier
// instead of a hand-copied one that drifts stale or diverges per file.
//
// The trailing /1.0 is a UA-format version, bumped by hand only if this
// identifier's shape changes (same convention as Googlebot/2.1, bingbot/2.0)
// — it is NOT the package.json release version. A UA that moved on every
// release would be an unintended variable in every provider's fingerprint,
// introduced without anyone deciding it should be there. Pin it.

// It is the only name Callback goes by, in every request and in the hidden browser.
// The address tells a site who is asking. It holds nothing about the person.
export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; callback/1.0; +https://github.com/getcallback/callback)';
