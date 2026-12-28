// The types of the provider contract, for editors: `/** @typedef {import('./_types.js').Provider} Provider */` at the top
// of a `// @ts-check` file. At run time scan.mjs checks the contract itself. The rules in prose: ADDING_A_PROVIDER.md.

/**
 * One job posting, in the shape the whole scanner uses. A provider leaves a field out when the source does not say it,
 * and never guesses it from the title or the text.
 *
 * @typedef {object} Job
 * @property {string} title    Required, non-empty after trim.
 * @property {string} url      Required, absolute URL. Duplicates are found by it.
 * @property {string} company  May be empty when the list page does not show it. It is filled in later.
 * @property {string} location May be empty.
 * @property {'remote' | 'hybrid' | 'onsite'} [workplaceType]
 *   Only from a field of its own (`_workplace-type.mjs` normalizes it), never from the location text or `isRemote`.
 * @property {string[]} [locations] The places as the source lists them, one per entry, without "Remote".
 *   Omitted when empty.
 * @property {string} [country] The source's country code, trimmed but otherwise as given. We Work Remotely gives a flag,
 *   read as its ISO code.
 * @property {string} [description] Only when the list already carries it, or when a board opts into `fetchDetails`:
 *   the scanner makes no extra request per job for it.
 * @property {'full_time'|'part_time'|'contract'|'temporary'|'internship'} [employmentType]
 *   Only from a field of its own. Spread `...employmentTypeField(raw)` from `_employment-type.mjs`: it omits a value that
 *   names no known type ("Volunteer", "Permanent"). Written to scan-history.tsv.
 * @property {string} [department] Only from a field of its own. Spread `...departmentTeamFields(department, team)` from
 *   `_department-team.mjs`. Several departments (Greenhouse) are sorted and joined with " · ".
 * @property {string} [team]     As `department`: Ashby `team`, Lever `categories.team`.
 * @property {number} [postedAt] Epoch ms when the posting was published. scan-ats-full.mjs filters by it.
 * @property {number} [minAgeDays] The least age in days, only when postedAt is absent and the source says something like
 *   Workday's "Posted 30+ Days Ago" (30). The age filters of scan.mjs use it.
 * @property {{min?: number, max?: number, currency?: string, period?: string, posted?: {min?: number, max?: number}}} [salary]
 *   Only from real figures, never inferred (`ashby.mjs` is a good example). `min` and `max` are per year and at least one
 *   is there. Most providers fill the missing bound from the other, some leave it out.
 *   `period` is 'hour' | 'day' | 'week' | 'month' | 'year' as posted, omitted for others such as '2 WEEK'.
 *   `posted` holds the bounds as posted in that period: not per year, and a missing bound stays missing.
 *   `currency` is what the source says, mostly upper-cased, and not checked against ISO. `''` or absent when it says none.
 * @property {string} [externalId] The hiring system's own id of this POSTING. Unique in that system, not across employers.
 *   Never put a requisition id here: several postings share one. The scanner does not read it.
 * @property {{ats_provider: string, board_slug: string, posting_id: string}} [listingIdentity]
 *   Which system, which board, which posting (docs/listing-fingerprint.md). scan.mjs also finds duplicates by it, so one
 *   posting at two URLs is one row, and writes it to scan-history.tsv as `listing_key`.
 *   - `ats_provider`: the provider's `id`, lowercase (`/[a-z][a-z0-9_-]*$/`).
 *   - `board_slug`: the board's full name, as resolved to fetch it.
 *   - `posting_id`: from the payload, never from a URL and never a requisition id.
 *   They are taken as they are: no trimming, case folding or decoding. An integer id is written in its decimal form
 *   (`greenhouse.mjs`), but where ids are strings a stray number is not converted: `1` and `"1"` are not one listing.
 *   Omit the key when a part is missing, empty, padded or has a control character.
 * @property {string} [requisitionId] The EMPLOYER's requisition id, from a field or from the posting URL.
 *   Several postings can share one, even at different levels of a role ("Engineering Manager" and "Senior Engineering
 *   Manager"), so it NEVER proves alone that two rows are the same opening. scan.mjs uses it the other way round: the same
 *   title with DIFFERENT ids is two openings. It compares the ids as given (case folded), so the provider removes
 *   such things as a repost suffix. Written to scan-history.tsv.
 * @property {string} [language] The language of the posting as the source names it: a code (`de`, `en-GB`, `en_GLOBAL`) or
 *   a name (`German`). Prefer the code. Written to scan-history.tsv.
 */

/**
 * One entry of `portals.yml`, from `tracked_companies` or `job_boards`. scan.mjs does not check the fields that belong
 * to one provider: the provider reads and checks them itself.
 *
 * @typedef {object} PortalEntry
 * @property {string}             name             The name shown to the person.
 * @property {boolean}            [enabled]        Default: true.
 * @property {string}             [careers_url]    Public listing URL, read by detect().
 * @property {string}             [api]            JSON API URL, used by greenhouse and ashby.
 * @property {string}             [provider]       Provider id. detect() is not asked then.
 * @property {('http')}           [transport]      Default: 'http'.
 * @property {number}             [max_pages]      The most pages to read (avature, workday).
 * @property {string}             [offset_param]   avature only: the paging key, for a tenant where the switch from
 *                                                 jobOffset to offset does not work by itself.
 */

/**
 * What `detect()` returns when a provider claims an entry. `url` is only for the logs.
 *
 * @typedef {object} DetectHit
 * @property {string} url
 */

/**
 * Options for `fetch`, and some that _http.mjs uses itself.
 *
 * @typedef {object} FetchOptions
 * @property {number}                [timeoutMs]
 * @property {Object<string,string>} [headers]
 * @property {string}                [method]
 * @property {(string|null)}         [body]
 * @property {('error'|'follow'|'manual')} [redirect]
 * @property {number}                [maxBytes] The most a body may hold (default DEFAULT_MAX_BODY_BYTES). More throws `code: 'response_too_large'`.
 * @property {string}                [charset] The encoding of a page that is not UTF-8, such as `windows-1252`. An unknown label throws before the request.
 * @property {string}                [version] For a `range` request: the ETag of the file this piece is from. The scan then keeps the piece and never asks for it again.
 * @property {(res: { status: number, headers: Headers }) => void} [onResponse] Called before the body is read, also on a non-2xx just before it throws.
 */

/**
 * What scan.mjs hands to provider.fetch().
 *
 * @typedef {object} Context
 * @property {('http')} transport
 * @property {(url: string, opts?: FetchOptions) => Promise<string>}  fetchText
 * @property {(url: string, opts?: FetchOptions) => Promise<unknown>} fetchJson
 * @property {(url: string, opts?: FetchOptions) => Promise<Response>} fetchResponse  For a provider that needs the response headers.
 * @property {number} [maxPages] Stop after this many pages. verify-portals.mjs passes 1: the first page is enough to
 *   tell a live board from a broken one. It also caps the requests itself.
 * @property {(ms: number) => Promise<void>} [sleep] The pause between pages. Without it a provider uses `setTimeout`.
 * @property {(title: string) => boolean} [titleWanted] Whether this scan's title filter keeps a title. A provider that
 *   pays an extra request per posting spends it only on these. It still returns every posting: scan.mjs does the filtering.
 *   Only in scan.mjs runs with a title filter.
 * @property {(job: { location: string, title: string, workplaceType?: string }) => boolean} [placeWanted]
 *   The same for the place, decided without the link. A provider that pays extra for the links reads them only where
 *   this is true.
 * @property {boolean} [textsUnused] True in both scans: neither reads `description`, so a provider that can list a board
 *   without its texts does so.
 * @property {{get: (key: string) => any, set: (key: string, value: any) => void, delete: (key: string) => void}} [idCache]
 *   What this provider found out on an earlier scan, such as a board id that only a careers page reveals
 *   (provider-id-cache.mjs). Values are kept as JSON. Only in scan.mjs runs, so a provider must work without it.
 * @property {(message: string) => void} [info] Where notes about one board go that are not failures (providerInfo() in
 *   _http.mjs). Without it they go to stderr. Warnings and failures never go here.
 */

/**
 * The default export of every engine/providers/*.mjs file whose name does not start with _.
 *
 * @typedef {object} Provider
 * @property {string} id                                                       Unique across all loaded providers.
 * @property {((entry: PortalEntry) => (DetectHit | null))} [detect]           Optional auto-detection.
 * @property {{limit: number}} [fetchConcurrencyGroup] How many boards of this provider are read at the same time,
 *   also when they are on different hosts.
 * @property {(entry: PortalEntry, ctx: Context) => Promise<Job[] & {queryScope?: {config: string, queries: string[]}}>} fetch
 *   Attach queryScope when the jobs only cover keyword queries, even when every query was read to its end.
 */

export {};
