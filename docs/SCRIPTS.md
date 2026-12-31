# The scripts

The app and the agent start these by name, and you can run them yourself. `node <script> --help` says what each one takes, and the comment at the top of the file says how it works. This page says which one to reach for.

- Run them in the Callback folder. They find your files through `engine/path-resolver.mjs`, so `CALLBACK_ROOT=<folder>` runs any of them on another folder, such as the made-up one from `node agent/demo.mjs <folder>`.
- `scan`, `scan-ats-full`, `merge-tracker`, `sync-pdf-flags`, `archive-posting` and `backup` take `--dry-run`, which shows what they would do and changes nothing. `discover-ats` changes nothing until you say `--write`. The others do their work at once.

## Setting up and keeping it healthy

| Command | What it does |
|---|---|
| `node setup.mjs --update` | Gets the newest version, installs what it needs and starts it again. `docs/DATA_CONTRACT.md` says what it leaves alone. **Update now** in Settings runs this one and the next (`agent/update.mjs`) |
| `node setup.mjs --back` | Goes back to the version from before the last update. The person's files stay as they are now |
| `node agent/demo.mjs <folder>` | Fills a new folder with a made-up person and their search |
| `node engine/backup.mjs --dest <folder>` | Copies your files to a folder, or to a cloud drive with `--provider`. Other people's contact details only with `--include-contacts` |
| `node web/scripts/web-service.mjs status` | The service that starts the app when you log in: also `install`, `stop`, `restart` and `uninstall` |
| `node agent/morning.mjs install` | Searches every morning at seven, on a Mac, on Windows or on Linux with systemd. `uninstall` stops it |

## Finding jobs

| Command | What it does |
|---|---|
| `node engine/scan.mjs` | Reads the employers and job boards in `portals.yml`, without Claude |
| `node engine/scan-ats-full.mjs` | Reads the public lists of companies on Greenhouse, Lever and Ashby instead of your own list |
| `node engine/discover-ats.mjs "<Company>"` | Finds the job board of a company. `--write` adds it to `portals.yml` |
| `node engine/discover-new-companies.mjs` | Lists companies the scans have seen and `portals.yml` does not have |

[KEEPING_PORTALS_LIVE.md](KEEPING_PORTALS_LIVE.md) shows how to check `portals.yml` after you change it, and [SUPPORTED_JOB_BOARDS.md](SUPPORTED_JOB_BOARDS.md) lists the boards that can be read.

## Reading and keeping a post

| Command | What it does |
|---|---|
| `node engine/fetch-jd.mjs <url>` | Prints the text of a post, for the job systems that give it without a browser. `5` when the site refuses: stop there |
| `node engine/browser-extract.mjs <url>` | The same with a browser, for any page |
| `node engine/archive-posting.mjs <url>` | Saves a post as a PDF before it disappears |
| `node engine/sponsor-check.mjs --company "<Company>"` | Looks an employer up in the British list of visa sponsors |

## Writing the CV

| Command | What it does |
|---|---|
| `node engine/build-cv-html.mjs <payload.json> <out.html>` | Fills a CV design. A third argument names the file of another design |
| `node engine/generate-pdf.mjs <in.html> <out.pdf>` | Prints it as a PDF. It refuses a CV with a number `cv.md` does not have, or with jobs out of order |
| `node engine/verify-cv-facts.mjs <cv.html>` | Compares each number and claim in a CV with your own files |
| `node engine/verify-ats.mjs <cv.html>` | Scores how well an employer's system can read it |

## The tracker

| Command | What it does |
|---|---|
| `node engine/set-status.mjs <row or company> <State>` | Changes a status. `--undo` takes the last change back. `2` when there is no such row, `3` when more than one fits, `4` when something else is writing |
| `node engine/merge-tracker.mjs` | Adds the rows that wait in `batch/tracker-additions/` |
| `node engine/outcome.mjs <row> <outcome>` | Notes how an application ended, with the CV that was sent |
| `node engine/sync-pdf-flags.mjs` | Marks the rows that have a CV |

**A row number is not a report number.** They are two counts, and they drift apart as soon as one row has no report. `engine/set-status.mjs 5` stops when it could mean two applications; `--row 5` or `--report 5` says which. `data/salary-observations.tsv` uses the row number.

## Hearing back

| Command | What it does |
|---|---|
| `node engine/followup-cadence.mjs` | When to follow up on each application |
| `node engine/assessment-log.mjs` | Your test tasks: `add` and `submit` |

## Learning from it

| Command | What it does |
|---|---|
| `node engine/analyze-patterns.mjs` | What the applications that worked have in common |
| `node engine/calibrate.mjs` | Whether jobs with a high score really answer more often |
| `node engine/learn.mjs check <candidates.json>` | Checks a rule before it is offered to you |

## Settings of a scan

`templates/portals.example.yml` explains the filters and settings of `portals.yml` beside each one. These are not in it:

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

## Settings from the terminal

Nobody needs these for a normal installation. Set one in the terminal, then run the line that installs Callback again, for example `PORT=3200 sh ~/callback/install.sh`, or in PowerShell `$env:PORT = 3200; powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1`. The ones with a star are kept from then on, also when Callback starts at login. What a search and the browser read is in [.env.example](../.env.example).

| Setting | What it does |
|---|---|
| `CALLBACK_DIR` | The folder that a new installation goes into, instead of `callback` in your user folder |
| `PORT` | The port of the app, instead of 3100. Callback remembers it |
| `CALLBACK_ROOT`\* | The folder of your own files. [DATA_CONTRACT.md](DATA_CONTRACT.md#custom-data-directory) has this one, and the ones for a single file |
| `CALLBACK_BACKUP_DIR`\* | Where the button in Settings saves a copy of your files, instead of `Callback backup` in your user folder. The copy of each week goes beside it, in a folder with `weekly` after the name. A folder that is copied to the internet is refused |
| `CALLBACK_WEB_ALLOWED_HOSTS`\* | The names or addresses under which another device may open the app, with a comma between them. Everyone who can reach it can read and change your files |
| `HTTPS_PROXY`\*, `HTTP_PROXY`\*, `NO_PROXY`\* | The proxy of your company, for Claude Code and downloads. An address with a password in it is not kept, because other accounts on the computer could read it. To take a proxy away on a Mac or Linux, run the line with `HTTPS_PROXY=` in front of it. On Windows, first run `$env:NO_PROXY = '*'` |
| `CALLBACK_TRUST_PROXY_EGRESS`\* | `1` sends a search through that proxy too. [.env.example](../.env.example) says when |

For what you start from the terminal yourself, `CLAUDE_CONFIG_DIR` names the Claude Code sign-in to use, and in the app you choose it in Settings. `H1B_INDEX_PATH` names another place for the list of H-1B employers.
