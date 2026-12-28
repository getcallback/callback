# Company Blacklist

Your own do-not-apply list (user layer, opt-in). Copy this file to `data/blacklist.md` and edit it. Callback adds a company only when you say in the app that you want to avoid it, and no update ever touches the file.

When `data/blacklist.md` exists:

- `engine/scan.mjs` skips postings from listed companies (matched case- and punctuation-insensitively).
- `engine/discover-ats.mjs` and `engine/discover-new-companies.mjs` leave listed companies out: `engine/discover-ats.mjs` never adds one to `portals.yml`, and both report how many they skipped.
- The app leaves them out of the jobs it finds and shows.
- A blacklist entry never changes any score anywhere — it is a gate, not a signal.

`Scope` is either `company` (the default: match the feed-provided company label,
case- and punctuation-insensitively) or `domain` (match the posting URL's hostname
against the Company cell as a suffix). For `domain`, enter a hostname suffix, such as
`ibm.com`: it matches `jobs.ibm.com`, not `notibm.com`. An address, such as
`https://www.ibm.com/careers`, counts as its hostname without `www.`. An address on a
board that many employers use, such as `jobs.lever.co/acme`, matches nothing: use `company`.
Domain scope is explicit; the scanner never infers parent/subsidiary relationships.

| Company | Since | Scope | Reason |
|---------|-------|-------|--------|
| Acme Corp | 2026-01-15 | company | example: post-interview process signals |
| Globex | 2026-02-01 | company | example: repeated applications, zero conversion |
| ibm.com | 2026-03-01 | domain | example: avoid postings on IBM-owned ATS hosts |
