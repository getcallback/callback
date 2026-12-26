# The scripts

The app and the agent start these by name, and you can run them yourself. `node <script> --help` says what each one takes, and the comment at the top of the file says how it works. This page says which one to reach for.

- Run them in the Callback folder. They find your files through `engine/path-resolver.mjs`, so `CALLBACK_ROOT=<folder>` runs any of them on another folder, such as the made-up one from `node agent/demo.mjs <folder>`.
- Most scripts that change a file of yours take `--dry-run`. Some only show what they would do until you say `--write`, `--fix` or `--confirm`; the tables say which.

## Setting up and keeping it healthy

| Command | What it does |
|---|---|
| `node setup.mjs --update` | Gets the newest version, installs what it needs and starts it again. `docs/DATA_CONTRACT.md` says what it leaves alone |
| `node agent/demo.mjs <folder>` | Fills a new folder with a made-up person and their search |
| `node engine/doctor.mjs` | Checks that everything Callback needs is there. See [below](#doctor) |
| `node engine/validate-profile.mjs` | Checks `config/profile.yml` for values no script can read |
| `node engine/backup.mjs --dest <folder>` | Copies your files to a folder, or to a cloud drive with `--provider`. Other people's contact details only with `--include-contacts` |
| `node web/scripts/web-service.mjs status` | The service that starts the app when you log in: also `install`, `restart` and `uninstall` |
| `node agent/morning.mjs install` | Searches every morning at seven, on a Mac, on Windows or on Linux with systemd. `uninstall` stops it |

## Finding jobs

| Command | What it does |
|---|---|
| `node engine/scan.mjs` | Reads the employers and job boards in `portals.yml`, without Claude. [SCAN_SUMMARY_TABLE.md](SCAN_SUMMARY_TABLE.md) explains what it prints |
| `node engine/scan-ats-full.mjs` | Reads the public lists of companies on Greenhouse, Lever and Ashby instead of your own list |
| `node engine/linkedin-watch.mjs` | Adds the jobs in LinkedIn alert emails that you saved as `.eml`, `.txt` or `.mbox` in `data/linkedin-alerts/`. The morning search does it too. It never opens LinkedIn |
| `node engine/discover-ats.mjs "<Company>"` | Finds the job board of a company. `--write` adds it to `portals.yml` |
| `node engine/discover-new-companies.mjs` | Lists companies the scans have seen and `portals.yml` does not have |
| `node engine/validate-portals.mjs` | Checks `portals.yml` without the internet |
| `node engine/verify-portals.mjs` | Asks every board in it whether it answers |
| `node engine/coverage-check.mjs <url> --company "<Company>" --title "<Title>"` | Says why the scans missed a job you found yourself |
| `node engine/detect-reposts.mjs` | Lists jobs that were posted again and again |

[KEEPING_PORTALS_LIVE.md](KEEPING_PORTALS_LIVE.md) shows how the `portals.yml` ones work together, and [SUPPORTED_JOB_BOARDS.md](SUPPORTED_JOB_BOARDS.md) lists the boards that can be read.

## Reading and keeping a post

| Command | What it does |
|---|---|
| `node engine/fetch-jd.mjs <url>` | Prints the text of a post, for the job systems that give it without a browser. `5` when the site refuses: stop there |
| `node engine/browser-extract.mjs <url>` | The same with a browser, for any page |
| `node engine/archive-posting.mjs <url>` | Saves a post as a PDF before it disappears |
| `node engine/check-jd-archive.mjs` | Finds reports whose post was never saved. See [below](#check-jd-archive) |
| `node engine/jd-similarity.mjs <new.txt> <old.txt>` | Says how alike two posts are |
| `node engine/classify-tier.mjs "<title>"` | Intern, entry, mid or senior |
| `node engine/sponsor-check.mjs --company "<Company>"` | Looks an employer up in the British list of visa sponsors |

## Writing the CV

| Command | What it does |
|---|---|
| `node engine/build-cv-html.mjs <payload.json> <out.html>` | Fills a CV design |
| `node engine/generate-pdf.mjs <in.html> <out.pdf>` | Prints it as a PDF. It refuses a CV with a number `cv.md` does not have, or with jobs out of order |
| `node engine/cv-templates.mjs list` | The CV designs. `lint <name>` checks one |
| `node engine/verify-cv-facts.mjs <cv.html>` | Compares each number and claim in a CV with your own files |
| `node engine/verify-cv-structure.mjs <payload.json>` | Compares the order and the places of your jobs with `cv.md` |
| `node engine/verify-ats.mjs <cv.html>` | Scores how well an employer's system can read it |
| `node engine/story-provenance-check.mjs` | Compares the numbers in your interview stories with `cv.md` |
| `node engine/github-evidence.mjs` | Compares `cv.md` with your public work on GitHub. It needs `gh`, signed in |

## The tracker

| Command | What it does |
|---|---|
| `node engine/set-status.mjs <row or company> <State>` | Changes a status. `--undo` takes the last change back. `2` when there is no such row, `3` when more than one fits, `4` when something else is writing |
| `node engine/merge-tracker.mjs` | Adds the rows that wait in `batch/tracker-additions/` |
| `node engine/find.mjs <number or words>` | Finds an application by row, by report number, by company or by title |
| `node engine/outcome.mjs <row or company> <outcome>` | Notes how an application ended, with the CV that was sent |
| `node engine/close-stale.mjs` | Lists applications nobody answered for 60 days. `--confirm` closes them |
| `node engine/fix-report-links.mjs` | Empties a link to a report that is gone |
| `node engine/sync-pdf-flags.mjs` | Marks the rows that have a CV. `--prune` lists entries whose PDF is gone, and `--prune --write` removes them |

**A row number is not a report number.** They are two counts, and they drift apart as soon as one row has no report. `engine/set-status.mjs 5` stops when it could mean two applications; `--row 5` or `--report 5` says which. `data/salary-observations.tsv` uses the row number.

## Hearing back

| Command | What it does |
|---|---|
| `node engine/followup-cadence.mjs` | When to follow up on each application |
| `node engine/plan-ics.mjs <plan.json> --out <file.ics>` | Makes a calendar file of an interview plan |
| `node engine/assessment-log.mjs` | Your test tasks: `add`, `submit` and `open` |
| `node engine/contacts.mjs` | The people you know. `--vcf` makes a file for your phone |
| `node engine/contact-extract.mjs --file <email.txt>` | Adds the person who wrote an email |

## Learning from it

| Command | What it does |
|---|---|
| `node engine/stats.mjs --summary` | The whole search in numbers |
| `node engine/funnel-velocity.mjs --summary` | How far applications come and how long each step takes, beside usual numbers |
| `node engine/analyze-patterns.mjs --summary` | What the applications that worked have in common |
| `node engine/calibrate.mjs` | Whether jobs with a high score really answer more often |
| `node engine/company-history.mjs --company "<Company>"` | Whether a company answered you before, and whether it posts the same job again |
| `node engine/process-quality.mjs --summary` | Your notes on interviews that went badly, by company |
| `node engine/salary-gap.mjs --summary` | What you wanted, what was offered and what you got |
| `node engine/all-in-comp.mjs` | An offer in the United States with its bonus, benefits and time off |
| `node engine/learn.mjs check <candidates.json>` | Checks a rule before it is offered to you |

## doctor

It asks for Node.js, the packages, the browser that draws the PDFs, the fonts, and four files of yours: `cv.md`, `config/profile.yml`, `modes/_profile.md` and `portals.yml`. It makes `data/`, `output/` and `reports/` when they are missing. `1` when something has to be fixed; it says how.

## check-jd-archive

A post disappears when the job is filled, and you want to read it again before an interview. So every report keeps the words of the post, in a `## Job Description` section, or a file in `jds/` does: one that starts with the report's number, or one that the tracker row links. A sign-in page, an error page, a placeholder or a summary in that section does not count.

| It finds | When |
|---|---|
| `missing-jd-archive` | The post was not saved, and there is no tracker to look the job up in. The only finding that ends with `1` |
| `jd-archive-review-due` | The post was not saved, and the job is still open. A job that ended is not mentioned |
| `application-no-archive` | You applied, and there is no report and no saved post |

```bash
node engine/check-jd-archive.mjs                      # JSON
node engine/check-jd-archive.mjs --summary            # a table to read
node engine/check-jd-archive.mjs --no-tracker         # without looking up the jobs
node engine/check-jd-archive.mjs --reports-dir <dir>  # other folders and files, for trying it out
node engine/check-jd-archive.mjs --jds-dir <dir>
node engine/check-jd-archive.mjs --tracker <file>
node engine/check-jd-archive.mjs --help
```

## Settings of a scan

`templates/portals.example.yml` explains the filters and settings of `portals.yml` beside each one, and [WORKPLACE_GEOGRAPHY.md](WORKPLACE_GEOGRAPHY.md) the one for remote work by country. These are not in it:

**How fast it asks.** A board that answers "too many requests" or asks for a bot check is not asked again in that run. `host_pacing` in `portals.yml` spreads the requests to all boards of one kind. Greenhouse gets 360 a minute unless you say otherwise, and Workday has no limit until you set one.

```yaml
host_pacing:
  greenhouse:
    requests_per_minute: 360
  workday:
    requests_per_minute: 60
```

A filter such as Pi-hole can refuse a search that looks up many different sites at once. So a scan looks up at most 400 a minute; `CALLBACK_DNS_LOOKUPS_PER_MIN` changes that. When boards fail by the hundred, look there first.

**Two searches side by side.** Give the second one its own files. Without its own history, each search hides what the other has seen.

```bash
CALLBACK_PORTALS=portals.second.yml CALLBACK_PROFILE=config/profile.second.yml \
CALLBACK_PIPELINE=data/pipeline.second.md CALLBACK_SCAN_HISTORY=data/scan-history.second.tsv \
  node engine/scan.mjs
```

**A page nobody can read yet.** [local-parser-cookbook.md](local-parser-cookbook.md) shows how to read it with a script of your own.

## data/scan-runs.tsv

`engine/scan.mjs` adds one line for each run that is not a `--dry-run`. Read it by the names of the columns, not by their place: new ones are added at the end.

* `timestamp`: when it ran
* `status`: `completed`, or `failed` when it stopped half way
* `companies`: how many employers it read
* `boards`: how many job boards it read
* `found`: posts found
* `filtered_title`: left out for their title
* `filtered_tier`: for being too junior or too senior
* `filtered_location`: for their place
* `filtered_posting_age`: for being too old
* `filtered_salary`: for their pay
* `filtered_content`: for words in the post
* `filtered_cooldown`: left out because you applied for the same job at the same company a short while ago
* `dupes`: seen before
* `new_added`: new ones
* `errors`: what went wrong
* `filtered_blacklist`: the company is in `data/blacklist.md`
* `filtered_visa`: left out by `visa_filter`
* `filtered_posted_date`: outside the days you asked for
* `filtered_country_eligibility`: only for people in another country
* `boards_failed`: boards that could not be read at all
* `boards_recovered`: boards that failed at first and were read on a second try
