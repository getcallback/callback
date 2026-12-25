# Local Parser Cookbook

Local parsers let `engine/scan.mjs` read SSR, static, or user-saved career pages without asking an agent to browse the page. The parser runs as a local command, prints normalized jobs JSON to stdout, and lets the scanner keep using the same title filtering, deduplication, and pipeline output flow.

## When To Use This

Use `scan_method: local_parser` when a company career page has stable HTML, a documented endpoint, or another deterministic source that is easier to parse locally than with Playwright. The parser can be written in JavaScript, Python, shell, Go, or any executable available on the user's machine. Company-specific parsers are user-supplied and referenced from `portals.yml`; copy them into the gitignored `local/` directory so site-specific HTML can evolve independently from core.

## Portal Configuration

Most local parsers are company-specific: the script already knows the source URL, selectors, endpoint quirks, pagination, and normalization rules. In that common case, the scanner only needs to know which command to run:

```yaml
- name: Example Company
  careers_url: https://example.com/careers
  scan_method: local_parser
  parser:
    command: node
    script: local/example-company-jobs.js
    format: jobs-json-v1
  enabled: true
```

`args` are optional. Use them in whatever way helps the parser author: to make one script reusable across multiple companies, pass `{careers_url}` or `{company}`, enable a debug flag, store a JSON snapshot, or control any other script-specific behavior. `engine/scan.mjs` executes the parser without shell interpolation and expands `{careers_url}` and `{company}` in parser arguments before execution.

## Where the script lives

`engine/providers/local-parser.mjs` only runs a script that resolves **inside the repository root** or **inside the data root's `local/` folder**. A whitelisted interpreter (`node`, `python3`, …) must take that script as its first argument, and any other path is rejected, including one that reaches outside through a symlink. This is a deliberate boundary: `portals.yml` is not fully trusted on a shared or template config, so the parser command cannot point at an arbitrary binary, or at a saved JD or report elsewhere in the data root.

A relative path resolves against the repository root first, then against the data root. The scanner passes the parser the absolute path it checked. An in-repo parser runs with the repository root as its working directory; a parser from the data root's `local/` runs in the data root.

Put yours in `local/`. Callback comes with none.

- In a git checkout, `local/` is gitignored by default, so `local/acme-jobs.mjs` is never staged. When the data root is the checkout (no `CALLBACK_ROOT`), it is the same folder.
- `portals.yml` is already a user-layer file (gitignored), so the `parser:` block that points at the script stays private too.

## Stdout Contract

The parser must print one of these JSON shapes to stdout:

```json
[
  { "title": "Senior AI Engineer", "url": "https://example.com/jobs/123", "location": "Remote" }
]
```

```json
{
  "jobs": [
    { "title": "Senior AI Engineer", "url": "https://example.com/jobs/123", "location": "Remote" }
  ]
}
```

```json
{
  "results": [
    { "title": "Senior AI Engineer", "url": "https://example.com/jobs/123", "location": "Remote" }
  ]
}
```

`title` and `url` are required. A parser may send `name` instead of `title`, and `jobUrl`, `job_url`, `applyUrl` or `apply_url` instead of `url`; the scanner takes the first one set, in that order. `company` is optional; when omitted, the scanner uses the `tracked_companies` entry name. `location` is optional, and `locations` works as an alias. Either one can be a string, an array, or objects with a `name` or `text` field; the scanner joins a list with `, `. `postedAt` is optional — an epoch-milliseconds number or a `Date.parse`-able string (`"2026-09-08"`, an ISO timestamp); `posted_at` / `publishedAt` / `published_at` / `published_date` / `datePosted` / `date_posted` are accepted as aliases (the last is what a page's JSON-LD `JobPosting` block calls it). It feeds `--since` and the scan output's posting-date column; an unparseable value is dropped and the row is still kept. Relative URLs are resolved against `careers_url`.

The scanner keeps any other key a parser prints, such as a department, a requisition id or an occupation code, and passes it through unchanged on the job row.

## Artifact Storage

The scanner only needs stdout. If a parser also writes full JSON snapshots for debugging or audit, store them under `data/parser-output/{company}/`. Generated JSON artifacts must stay out of git; `.gitkeep` placeholders are the only committed exception for preserving directory structure.

## Failure Handling

Local parsers run before ATS API detection. If a local parser fails, `engine/scan.mjs` looks for another provider that detects the company: a built-in ATS API such as Greenhouse, Ashby or Lever or any other provider in `engine/providers/`. When it finds one, it scans the company through that provider and records `local parser failed, used API fallback: <error>` instead of dropping the company from the scan.

A parser the provider cannot run safely (an unknown command, a missing script, or a path outside the two folders above) never starts. The scanner treats the company as if it had no `parser:` block: it uses whichever other provider detects the company, or skips it.
