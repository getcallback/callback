# Architecture

How Callback is put together. [DATA_CONTRACT.md](DATA_CONTRACT.md) says which files belong to the person who uses it, [DESIGN.md](DESIGN.md) how it looks and speaks, and [WHY.md](WHY.md) what studies say about its rules.

## What never bends

- **Everything stays on the person's computer.** There is no Callback account, and nothing of theirs on a server of ours. What leaves is the text Claude has to read, sent through the person's own Claude account, and the requests to job boards.
- **The person decides.** Callback finds, reads, weighs, writes and fills in. It never sends an application.
- **Callback says who it is.** Every request it makes by itself carries its own name (`engine/user-agent.mjs`). The programs it starts, such as git and npm, go by theirs. When a site refuses it or asks for a bot check, it stops there and the person gets the link.
- **Claude reads and writes. Code makes the decisions that must not be wrong:** the score, whether a post can be trusted, whether every number, quote and link in a draft is in the person's own history or, about the job, in the post.
- **The files are the truth.** `cv.md`, `data/applications.md`, `reports/` and the rest are plain text that a person can read, copy and compare. There is no database.

## The three parts

| Part | What it does | Start reading at |
|---|---|---|
| `web/` | The app: Next.js pages that show the files and add work to the queue. It thinks nothing up | `web/README.md` |
| `agent/` | The agent: a queue of work, and one module for each kind | `agent/work.mjs`, then `agent/tasks.mjs` |
| `engine/` | The parts the agent works with: job board readers, the scanner, checks, the tracker, the PDF maker | `engine/scan.mjs`, `engine/providers/ADDING_A_PROVIDER.md` |

`setup.mjs` installs, starts and updates all of it. `desktop/` holds the window: a small program of its own on a Mac (`main.swift` says which file is what), and on Windows and Linux the browser the person already has, without its bars (`open.mjs`). What Mac, Windows and Linux do differently is in `engine/lib/computer.mjs`. `site/` is a page about Callback.

## How a job goes through it

1. **Find.** `agent/sources.mjs` starts `engine/scan.mjs`, which reads the boards in `agent/sources.yml` and `portals.yml` through one reader per board in `engine/providers/`. `agent/watching.mjs` watches the employers in `agent/employers/list.json`. All of them use public pages and need no sign-in. New posts wait in `data/pipeline.md`. A job alert email the person gives it goes through `agent/alert.mjs`: Claude lists the jobs in it once, code checks that each one stands in the email, and `agent/confirm.mjs` looks for them at the employer. It never opens a link to a site under `refused`.
2. **Read.** `agent/read-jobs.mjs` sorts out titles that cannot fit, then reads each post into facts: pay, place, years, must-haves. `agent/left-out.mjs` lists the titles it left out, and gives them one more look when the person changes what they want. `engine/posting-guard.mjs` cleans the text first: a post is something to read, never an instruction.
3. **Weigh.** `agent/score.mjs` works out the score from those facts, and `agent/trust.mjs` whether the post is real. For a job worth it, `agent/evaluate.mjs` writes the full report in `reports/`. Once a day `agent/shortlist.mjs` lays the best ones side by side and puts them in order, and `agent/why-here.mjs` checks the sentence that says why each stands there. Without Claude, `agent/jobs.mjs` keeps the order of the scores.
4. **Prepare.** `agent/cv.mjs`, `agent/letter.mjs` and `agent/application.mjs` write. `agent/claims.mjs`, `agent/grounding.mjs` and `engine/verify-cv-facts.mjs` refuse a draft that says something the history does not. `engine/build-cv-html.mjs` and `engine/generate-pdf.mjs` make the PDF.
5. **Find who to write to.** `agent/people.mjs` searches the web for who leads the team and who hires for it, and keeps only people whose name and employer stand in what the search gave back. `agent/message.mjs` writes to the first of them. People the user knows come first: `agent/network.mjs` finds them in the LinkedIn connections the user gave, and `agent/ask.mjs` writes to them. With no job in sight, `agent/circle.mjs` writes to people who have seen their work, one at a time.
6. **Apply.** The app opens the employer's form in its own browser and fills it in (`agent/form.mjs`, `web/src/lib/apply/`). The person checks it and presses the button.
7. **Follow up.** `engine/set-status.mjs` is the only way a status changes. Replies, interviews, tests and offers each have their module in `agent/`. After a month without a word, `agent/no-answer.mjs` puts an application aside, and brings it back when they write. When a recruiter calls, `agent/call.mjs` puts what helps on one page without asking Claude, and `agent/reply.mjs` reads the notes of the call as it reads a message.

`agent/morning.mjs` does steps 1 to 5 every day, on a Mac, on Windows or on Linux with systemd, once the person says yes to it. It rests after they sign, and during a break they planned (`setPause` in `agent/today.mjs`), until the day they are back.

## The two layers

**System files** are Callback, and an update replaces them. **User files** are the person's, and an update never touches them: `cv.md`, `config/profile.yml`, `modes/_profile.md`, `portals.yml`, `data/`, `reports/`, `output/`, `jds/` and a few more. The list is `USER_PATHS` in `engine/lib/user-paths.mjs`. User files can live in a folder of their own (`CALLBACK_ROOT`), so a script always asks `engine/path-resolver.mjs` where they are and never uses its own folder.

## Where a new file goes

The app and the agent start the engine's scripts by their path (`node engine/scan.mjs`), so one script does one job and its path does not change. A path in code starts from the top folder. What two scripts share goes in `engine/lib/`, and what only the agent needs in `agent/`. The top folder is for what a person or GitHub looks for there.

`tests/test-all.mjs` finds every `tests/**/*.test.mjs` by itself, so a new one runs as soon as it is written; `tests/test-all.test.mjs` fails when one is put where no check runs it. Name a test after its script, or after what it holds in place. [tests/README.md](../tests/README.md) has the rest.
