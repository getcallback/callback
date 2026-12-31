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

`setup.mjs` installs, starts and updates all of it. **Update now** in Settings runs it through `agent/update.mjs`, which says how far it is while the app is away and then leads back. `desktop/` holds the window: a small program of its own on a Mac (`main.swift` says which file is what), and on Windows and Linux the browser the person already has, without its bars (`open.mjs`). What Mac, Windows and Linux do differently is in `engine/lib/computer.mjs`. `site/` is a page about Callback.

## How a job goes through it

1. **Find.** `agent/sources.mjs` starts `engine/scan.mjs`, which reads the boards in `agent/sources.yml` and `portals.yml` through one reader per board in `engine/providers/`. `agent/watching.mjs` watches the employers in `agent/employers/list.json`. All of them use public pages and need no sign-in. New posts wait in `data/pipeline.md`. A job alert email the person gives it goes through `agent/alert.mjs`: Claude lists the jobs in it once, code checks that each one stands in the email, and `agent/confirm.mjs` looks for them at the employer. It never opens a link to a site under `refused`.
2. **Read.** `agent/read-jobs.mjs` sorts out titles that cannot fit, then reads each post into facts: pay, place, years, must-haves. `agent/left-out.mjs` lists the titles it left out, and gives them one more look when the person changes what they want. `engine/posting-guard.mjs` cleans the text first: a post is something to read, never an instruction.
3. **Weigh.** `agent/score.mjs` works out the score from those facts, and `agent/trust.mjs` whether the post is real. For a job worth it, `agent/evaluate.mjs` writes the full report in `reports/`. Once a day `agent/shortlist.mjs` lays the best ones side by side and puts them in order, and `agent/why-here.mjs` checks the sentence that says why each stands there. Without Claude, `agent/jobs.mjs` keeps the order of the scores.
4. **Prepare.** `agent/cv.mjs`, `agent/letter.mjs` and `agent/application.mjs` write. `agent/claims.mjs`, `agent/grounding.mjs` and `engine/verify-cv-facts.mjs` refuse a draft that says something the history does not. `engine/build-cv-html.mjs` and `engine/generate-pdf.mjs` make the PDF.
5. **Find who to write to.** `agent/people.mjs` searches the web for who leads the team and who hires for it, and keeps only people whose name and employer stand in what the search gave back. `agent/message.mjs` writes to the first of them. People the user knows come first: `agent/network.mjs` finds them in the LinkedIn connections the user gave, and `agent/ask.mjs` writes to them. With no job in sight, `agent/circle.mjs` writes to people who have seen their work, one at a time.
6. **Apply.** The app opens the employer's form in its own browser and fills it in (`agent/form.mjs`, `web/src/lib/apply/`). The person checks it and presses the button.
7. **Follow up.** `engine/set-status.mjs` is the only way a status changes. Replies, interviews, tests and offers each have their module in `agent/`. `agent/gmail.mjs` finds the answers in the person's Gmail once they connect it, and puts replies into its drafts. `agent/saved-mail.mjs` does the first of that for emails saved in a folder. After a month without a word, `agent/no-answer.mjs` puts an application aside, and brings it back when they write. When a recruiter calls, `agent/call.mjs` puts what helps on one page without asking Claude, and `agent/reply.mjs` reads the notes of the call as it reads a message.

`agent/morning.mjs` does steps 1 to 5 every day, on a Mac, on Windows or on Linux with systemd, once the person says yes to it. It rests after they sign, and during a break they planned (`setPause` in `agent/today.mjs`), until the day they are back.

## Who does what

There is no single long conversation with Claude. There is a team, and each one of them has one job, sees only what that job needs, and answers in a fixed shape. `agent/models.mjs` says which model does which.

| Role | What it does | Where | Who looks at its work |
|---|---|---|---|
| Sorter | Leaves out the titles that cannot fit | `agent/left-out.mjs` | What it left out gets a second look when the person wants something else |
| Reader | Turns a post, an email or an alert into facts, each with its quote | `agent/read-jobs.mjs`, `agent/reply.mjs` | Code: every quote must stand in the text |
| Researcher | Searches the web for the company and the people. It is told nothing about the person | `agent/research.mjs`, `agent/people.mjs` | Code: every fact needs a page that the search gave back |
| Judge | Says whether a job is worth it, which comes first, and which offer | `agent/evaluate.mjs`, `agent/shortlist.mjs`, `agent/weigh.mjs` | Code works out the score, and checks each number and quote |
| Writer | Writes the CV, the letter, the answers and the messages | `agent/cv.mjs`, `agent/letter.mjs`, `agent/application.mjs`, `agent/message.mjs` | Code: every claim must stand in the person's own files |
| Messenger | Presses one named button in Gmail: search, open, or save a draft. It gets no email to read and nothing to decide | `pressTool` in `agent/claude.mjs`, `agent/gmail.mjs` | Code writes what is searched and saved, and compares what came back |
| Second reader | Reads the CV as the hiring manager would, and says what is weak | `agent/review.mjs` | The writer gets it back once |
| Interviewer | Finds out what the person wants, and practises with them | `agent/first-meeting.mjs`, `agent/interview.mjs` | The person |

They never talk to each other. Each one leaves its result in a file, and the next one reads that. So any of them can stop, fail or be done again without the others noticing, and the person can read all of it. An answer that fails a check goes back with the reason, a few times at most, and then it is left out and said.

One worker (`agent/work.mjs`) takes work from a queue in `data/work/`. What the person asked for goes ahead of what Callback began by itself, one place is always free for it, and two pieces of work about the same job never run at the same time. When the Claude plan is used up, or there is no internet, work waits and goes on by itself. What Callback began by itself already waits when less than 30% of the plan is left (`agent/plan-left.mjs`), so that the rest stays the person's. What follows at once from something they pressed carries `pressed` and does not wait, and nor does what a company waits for (`OWED` in `agent/work.mjs`). A Mac that is plugged in stays awake while the worker works.

## What sets off what

A change never says what has to follow it. If it did, the next piece of code that makes the same change would forget it. A change only says "look".

1. **One door for a status.** `setStatus` in `agent/status.mjs` is the only way it changes, whether a button was pressed, a company wrote, or an employer's page said that the application went in. What the change leaves to put right in the files is put right there.
2. **One door for a sent message.** `noteSent` in `agent/sent.mjs` writes it down, whether the person pressed "I sent it" or their Gmail shows that it went. What they promised in it is kept from then on.
3. **One table for the rest.** Each rule in `agent/follows.mjs` reads the files and says what is owed now: two offers that nobody has weighed, a day for an interview without a plan, a message that is due tomorrow, an email in the folder, two hours without a look in their Gmail, a morning that the computer did not start, a week without a copy of the files. `look()` begins it, once for each reason.

It looks when something was saved, when a piece of work ends, every half a minute while the app runs, and in the morning. The first two make it quick. The last two make it certain: it does not matter that the app was closed, that the computer was off, or that a file was changed by hand.

`data/work/followed.json` remembers what was begun and why. So a look can come as often as it likes, and work that failed or was stopped is not begun again behind the person's back. `tests/agent/status.test.mjs` fails when another file changes a status, and `tests/agent/follows.test.mjs` holds the rest in place.

An alert is such a rule too, `tell`. `agent/alerts.mjs` knows what is worth one, in which words, at which hours and how many a day. It keeps what it said in `data/told.json`, and says nothing while the page is in front of the person: that page says so each time it asks for the work (`data/work/seen`). It only begins once they said yes to the mornings.

## The two layers

**System files** are Callback, and an update replaces them. **User files** are the person's, and an update never touches them: `cv.md`, `config/profile.yml`, `modes/_profile.md`, `portals.yml`, `data/`, `reports/`, `output/`, `jds/` and a few more. The list is `USER_PATHS` in `engine/lib/user-paths.mjs`. User files can live in a folder of their own (`CALLBACK_ROOT`), so a script always asks `engine/path-resolver.mjs` where they are and never uses its own folder.

## Where a new file goes

The app and the agent start the engine's scripts by their path (`node engine/scan.mjs`), so one script does one job and its path does not change. A path in code starts from the top folder. What two scripts share goes in `engine/lib/`, and what only the agent needs in `agent/`. The top folder is for what a person or GitHub looks for there.

`tests/test-all.mjs` finds every `tests/**/*.test.mjs` by itself, so a new one runs as soon as it is written; `tests/test-all.test.mjs` fails when one is put where no check runs it. Name a test after its script, or after what it holds in place. [tests/README.md](../tests/README.md) has the rest.
