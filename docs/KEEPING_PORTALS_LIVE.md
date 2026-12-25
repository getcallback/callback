# Keeping portals.yml live

`portals.yml` is the list of companies and job boards your scanner walks. It is not
a one-time setup file — it is the thing that decides *who gets scanned*, so the
moment it goes stale, your search quietly narrows: a company you liked but never
added is never re-checked, and a board you added once can rot into returning nothing
while still "looking" configured.

Callback writes it when you set up, and adds employers to it. This page is for changing
the file by hand, and for finding out why an employer shows no jobs.

To add one, `node engine/discover-ats.mjs "<Company>"` finds its board and shows the entry;
`--write` adds it. `portals.yml` is yours: an update never changes it.

## 1. Check the file after it changes

Run these after any edit. The first ones are pure config checks with **zero LLM
tokens** — no model needed.

```bash
node engine/validate-portals.mjs                                  # schema + config sanity
node engine/discover-ats.mjs "<Company>"                          # does the ATS resolve?
node engine/verify-portals.mjs                                    # does the board answer?
```

- **`engine/validate-portals.mjs`** — catches malformed entries, unknown fields, and
  config the scanner would silently skip. This is the everyday check.
- **`engine/discover-ats.mjs`** — resolves a company to its ATS and shows the entries it
  *would* write. Preview by default; `--write` appends them.
- **`engine/verify-portals.mjs`** — proves each board actually responds. `--strict` exits
  non-zero if any slug is unresolved, which is handy in a script.

Then confirm the scanner actually reads it, without spending tokens:

```bash
node engine/scan.mjs --company "<Company>" --dry-run --json
```

A dry run resolves the company, fetches (or parses) its board, and prints what it
found without writing to `data/pipeline.md`.

---

## 2. Why a company can look configured but return nothing

"0 jobs" is not the same as "broken", and the difference is worth knowing:

- **Board answers, zero postings** — the entry is valid, the board is simply empty
  right now. Nothing to fix.
- **No provider claims it** — the entry is enabled but its
  `careers_url` matches no provider, so `engine/scan.mjs` skips it on every run while it
  reads as coverage. `engine/verify-portals.mjs` names it.
- **Wrong entity** — the board is real and full of jobs, but they belong to a
  parent company, a regional subsidiary, or a same-named unrelated tenant. No
  check catches this: look at the titles and places a dry run prints.

The other way round: you found a posting by hand that the scanner never showed
you. `engine/coverage-check.mjs` says why: a filter dropped it, the entry is disabled or
has no provider, the company is not in `portals.yml`, and so on. It proposes the
one `portals.yml` change that would have caught it, without editing anything:

```bash
node engine/coverage-check.mjs <url> --company "<Company>" --title "<Title>" [--location "<Location>"]
```

Which provider covers which board — and what each one needs in `portals.yml` — is
in [Supported job boards](SUPPORTED_JOB_BOARDS.md).
