# Per-source table in the scan summary

At the end of a `node engine/scan.mjs` run, after the totals, the scan prints where each source's offers went:

```
Per source (each row: fetched = title + location + age + other + seen + new):
  Source           fetched   title location     age   other    seen     new
  Example Board        172     120       30       0       2      15       5
  (tracked companies)  300     210       60       5       3      20       2
  Total                472     330       90       5       5      35       7
```

(Numbers here are made up to show the shape.)

- **Rows.** Every `job_boards:` entry gets its own row. All `tracked_companies:` share one row, `(tracked companies)`. A source whose fetch failed is marked with `✗`. Rows are sorted by `new`, highest first, then by name. The last row is `Total`.
- **Columns.**
  - `fetched`: offers the source returned.
  - `title`, `location`, `age`: removed by the matching filter.
  - `other`: removed by the tier, declared field, salary, workplace, employment type, content, country, visa, experience, cooldown or blacklist filters, or because the offer has no safe http(s) URL.
  - `seen`: already in your scan history, or added by another scan while this one ran.
  - `new`: kept as new offers.
- **The columns add up.** In every row, `fetched` equals the sum of all the other columns (`title + location + age + other + seen + new`).
- **The `--json` receipt does not include the table.** With `--json` the table is printed to stderr along with the rest of the summary; the receipt on stdout carries `found` (the same number as `Total jobs found`), `filtered` and the other totals, but no per-source breakdown.
