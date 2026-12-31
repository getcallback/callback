# Data Contract

Which files are yours, and which belong to Callback and are replaced when it is updated.

## User Layer (preserved by updates)

What you wrote, and what Callback found or made for you. The same list, as code, is `USER_PATHS` in `engine/lib/user-paths.mjs`: a backup copies it (`engine/backup.mjs`), and an update never writes over it (`setup.mjs --update`). An update may create or replace only these system-owned `.gitkeep` scaffolds inside user-layer directories: `batch/tracker-additions/.gitkeep`, `data/.gitkeep`, `data/offers/.gitkeep`, `data/parser-output/.gitkeep`, `interview-prep/.gitkeep`, `jds/.gitkeep`, `output/.gitkeep`, and `reports/.gitkeep`. It never checks out or modifies any other user file in those directories.

| File | Purpose |
|------|---------|
| `cv.md` | Your history, in Markdown. It is what every CV is written from. An entry whose first non-blank line under its heading is `<!-- visibility: hidden -->` or `<!-- visibility: ask -->` never reaches a generated CV while that line is there. To use the entry, take the line out. The same works in `article-digest.md` |
| `article-digest.md` | Proof that does not fit in a CV: projects, writing, results |
| `voice-dna.md` | How you write: words to avoid, tone, and what Callback counted in a text you gave it (optional) |
| `config/profile.yml` | Who you are, what you want and what you want to be paid |
| `config/cv-facts.json` | Facts the CV check accepts, and phrases it refuses |
| `modes/_profile.md` | What makes a job right for you |
| `modes/_brief.md` | The same in short, for the first look at a post |
| `modes/_custom.md` | Your house rules |
| `portals.yml` | The employers and job boards that are watched, and the title and place filters |
| `interview-prep/*` | Your interview stories (`story-bank.md`) |
| `data/applications.md` | Your tracker: one row per job, with its score and status |
| `data/pipeline.md` | The jobs found and not read yet |
| `data/follow-ups.md` | When you followed up, and with whom |
| `data/scan-history.tsv` | Every post a scan has seen, one row each. Columns are only ever added at the end, so an older row may have fewer; `engine/lib/scan-history-columns.mjs` has the order. A cell that would run as a spreadsheet formula is stored with one extra leading `'`, which `parseScanHistoryLine` removes |
| `data/dead-boards.tsv` | Boards that gave three 404 answers in a row. They are tried again after 30 days; safe to delete |
| `data/cache/*` | Answers kept to save a second request. Safe to delete |
| `data/pdf-index.tsv` | Which PDF belongs to which report |
| `data/alerts/*` | The job alert emails you gave Callback, one file each: the jobs it names and what came of each. The words of the email are kept only until they are read, and the file goes when you add another alert and this one is 30 days old |
| `data/gmail.json` | Whether Callback looks in your Gmail and since when, the number of each email it has seen, and one line for what it found from companies where you applied. The words of an email are in it only while it waits for you to say which application it is about. No password and no key is kept anywhere |
| `data/mail-folder.json` | The folder you chose for the emails you save, if you chose one, and the name of each file Callback read there with what it was. The words of an email are not in it, and the folder itself is never changed |
| `data/offers/*` | Offers and contracts you received, and the notes on them |
| `data/outcomes/*` | What happened to each application, with the CV that was sent and the saved post |
| `data/salary-observations.tsv` | Pay you were told, asked for or got: `{tracker#}\t{date}\t{desired\|advertised\|actual}\t{amount}\t{currency}\t{source}\t{note}`. Lines are only added. Column 1 is the `#` of the row in the tracker, not a report number (read by `engine/salary-gap.mjs`) |
| `status-log.tsv` (beside the tracker, so `data/status-log.tsv`) | When each status changed: `{tracker#}\t{date}\t{from}\t{to}\t{source}\t{note}`. Written by `engine/set-status.mjs`; lines are only added, and a correction is a new line with the source `correction`. An unknown state is `-`, never an empty cell. The sources allowed are `VALID_SOURCES` in `engine/funnel-velocity.mjs`; a line with another one is left out of the numbers |
| `data/assessments.tsv` | Your test tasks: `{date}\t{company}\t{report#\|-}\t{platform}\t{subject}\t{threshold%\|-}\t{score%\|-}\t{stale_note}`, then optionally `{kind}\t{deadline}\t{deliverable}\t{requirements_url}\t{submitted_at}\t{proof}` (written by `engine/assessment-log.mjs`). Only rows from an older version have a threshold, a score, a stale note, a link to the requirements or a proof; one without a kind, or with `skills-test`, is an online test |
| `data/blacklist.md` | Companies you will not work for. Only you decide who is on it: you write a line, or press the button in the app, which makes the file and adds or takes away that one line. `Scope` is `company` (the name) or `domain` (the end of the post's host name, or an address on that site). `engine/scan.mjs`, `engine/discover-ats.mjs` and `engine/discover-new-companies.mjs` skip them; it never changes a score |
| `data/might-be-hiring.jsonl` | Signs that a company may hire soon, if you keep such a list: one `{"company": ..., "signal": ...}` on each line, and a `signal_date`. Callback only reads it |
| `data/contacts.tsv` | People you know at employers: `{name}\t{company}\t{type}\t{title}\t{phone}\t{email}\t{linkedin}\t{tracker#\|-}\t{notes}`. `type` is recruiter, hiring-manager, peer, interviewer, internal-referral or other. Personal details of other people |
| `data/Connections.csv` | Your LinkedIn connections, if you add that file (LinkedIn, Settings, Data privacy, Get a copy of your data). Callback reads it on this computer to find who you know at an employer. Personal details of other people |
| `data/circle.json` | People who have seen your work, whom you named: how you know each other, where they work, the note to each and what they answered. Personal details of other people |
| `data/claude-calls.jsonl` | One line for each time Callback asked Claude: when, for what kind of work, which model, the seconds, tokens and cost as Claude Code gave them, and how it ended. Nothing that was asked or answered. At 1 MB the older half goes. It stays on this computer; safe to delete |
| `data/claude-share.json` | Whether Callback keeps 30% of your Claude plan for you, when you turned that off, and until when you let it go on anyway. Without it, Callback keeps it |
| `data/reply-candidates.json` | Employers' replies that an older version kept |
| `data/learning/*` | What Callback learned from your corrections: the rules you accepted and refused |
| `data/templates/*` | Your own CV designs, named `cv-template.{name}.html`. The app uses its own design. `templates/README.md` shows how to print a CV with one of these |
| `data/*` | Everything else Callback keeps about your search, one file per subject |
| `applications.md`, `status-log.tsv` in the main folder | The tracker and the file beside it, when yours is there and not in `data/` |
| `reports/*` | The full reading of each job |
| `batch/tracker-additions/*.tsv` | New tracker rows that wait for `engine/merge-tracker.mjs` |
| `output/*` | The CVs and letters made for you, named `{NNN}-{company-slug}-{kind}-{candidate-slug}-{YYYY-MM-DD}[-{variant}].{ext}` (`engine/lib/output-names.mjs`). Working files go in `output/diagnostics/` |
| `jds/*` | The job posts that were saved |
| `templates/cv-{candidate}-{company-slug}.html`, `templates/cover-{candidate}-{company-slug}.html` | CVs and letters an old version saved here. They are known by name: anything in `templates/` that starts with `cv-` or `cover-` and is not a template (`isGeneratedTemplateArtifact()` in `engine/lib/user-paths.mjs`) |
| `templates/cv-template.{name}.html` | Your own design, if you saved it here (`isUserConfiguredTemplateVariant()` in `engine/lib/user-paths.mjs`). A backup copies the one that `cv.template` in `config/profile.yml` names. `data/templates/` is the better place |
| `documents/*` | Your own papers, if you keep them here. Callback does not read them; Git ignores them, and a backup copies them |
| `writing-samples/*` | The same for things you wrote |

## System Layer (safe to auto-update)

Everything else: the app in `web/`, the agent in `agent/`, the engine in `engine/`, `modes/` except the three files above, `templates/`, `docs/`, `tests/`.

## The Rule

**If a file is user-owned, no update process may modify or delete it.** The only files an update writes inside user-layer directories are the `.gitkeep` files listed above.

**If a file is in the System Layer, it can be safely replaced with the latest version.**

`node setup.mjs --update` does this with git. Before it moves to a new version it copies the User Layer, without `.env` and `data/cache/`, to `.callback/copies/` in the checkout (`engine/lib/copy-before-update.mjs`). The copies of the last two versions stay there. It changes nothing when the new version would write over a file of yours or when a system file was changed in this folder. Put a customization in the user layer (`modes/_profile.md`, `modes/_custom.md`, `config/profile.yml`) rather than in a system file.

## Custom Data Directory

**Git ignore boundary:** the checkout's `.gitignore` covers its own paths only. If your data directory is in another Git repository, add `/data/` to the `.gitignore` there before you keep other people's details in it (`data/contacts.tsv`, `data/Connections.csv`, `data/offers/*`). Ignore rules do not untrack a file that is already committed, and a `data/` that is a link has to be checked where it really is: `git check-ignore -q -- <path>` must succeed there.

By default, a checkout keeps all User Layer files inside the project repository root. You can configure a separate, external directory for your personal data.

### Resolution Precedence:
1. **Environment Variables (`CALLBACK_ROOT` or `CALLBACK_DATA_DIR`):** Set this to the absolute or relative path of your custom data directory. When Callback starts at login, it keeps the one it was installed with, and an update from a terminal that does not set it keeps it too.
2. **Marker File (`.callback-data`):** A repository-level marker file named `.callback-data` containing the path (absolute or relative) to the user data directory.
3. **Repository Default:** Otherwise, defaults to the codebase/repository root directory.

When resolved, all User Layer files/directories (e.g. `cv.md`, `config/profile.yml`, `modes/_profile.md`, `modes/_custom.md`, `data/`, `reports/`, `output/`, `portals.yml`, `batch/tracker-additions/`) will be resolved relative to that path. System Layer files (the code and the shipped files in `modes/` and `templates/`; the User Layer table above lists the user files that live in those two directories) continue to be resolved relative to the codebase/repository root, keeping code and personal data completely separate. In code, `engine/path-resolver.mjs` exports the data root as `getDataRoot()` (also under its older name, `getCallbackRoot()`), and a script finds a system file from its own place; the web UI reaches the code root through `web/src/lib/core/code-root.mjs`.

### Tracker Path & Writes:
- **`CALLBACK_TRACKER`** can be set to override the applications tracker file path directly (a relative path resolves against the repository root: the CLI scripts use the checkout that holds `engine/path-resolver.mjs`, whatever the working directory; the web UI uses `CALLBACK_CODE_ROOT` when set, otherwise the parent of its working directory, which `web/server.mjs` pins to `web/`).
- **`CALLBACK_BLACKLIST`** overrides the `data/blacklist.md` path read by `engine/discover-new-companies.mjs` and `engine/discover-ats.mjs` (the same pattern as their `CALLBACK_PORTALS` / `CALLBACK_SCAN_HISTORY` overrides); unset, they read `{DATA_ROOT}/data/blacklist.md`.
- **Read Resolution:** If no tracker override is set, reading resolves to `{DATA_ROOT}/data/applications.md` if it exists; otherwise falls back to `{DATA_ROOT}/applications.md`.
- **Write Resolution:** Writes, merges included, go to the tracker that read resolution finds. Only when that file does not exist is it created: at the `CALLBACK_TRACKER` path when that is set, otherwise at `{DATA_ROOT}/data/applications.md`.
