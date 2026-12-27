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

Run this after any edit. It costs no tokens: no model is needed.

```bash
node engine/scan.mjs --company "<Company>" --dry-run --json
```

A dry run reads the company's board and prints what it found, without writing to
`data/pipeline.md`. It stops at a misspelled top-level setting or a filter it cannot use,
and says which one. Callback also asks every board in the file once a week whether it still answers.

---

## 2. Why a company can look configured but return nothing

"0 jobs" is not the same as "broken", and the difference is worth knowing:

- **Board answers, zero postings** — the entry is valid, the board is simply empty
  right now. Nothing to fix.
- **No provider claims it** — the entry is enabled but its
  `careers_url` matches no provider, so `engine/scan.mjs` skips it on every run and
  names it.
- **Wrong entity** — the board is real and full of jobs, but they belong to a
  parent company, a regional subsidiary, or a same-named unrelated tenant. No
  check catches this: look at the titles and places a dry run prints.

Which provider covers which board — and what each one needs in `portals.yml` — is
in [Supported job boards](SUPPORTED_JOB_BOARDS.md).
