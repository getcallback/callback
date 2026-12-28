# Fix something in Callback

Fixes are welcome, and so is a reader for a job board that is missing. For anything bigger, open an issue first and say what a person looking for a job gets from it.

## Run it with made-up data

You need Node.js 22.19 or later (of version 23, 23.4 or later), and a copy of the code that is not the one you look for jobs with.

```bash
npm ci && npm --prefix web ci
node agent/demo.mjs ~/callback-demo
cd web && CALLBACK_ROOT=~/callback-demo npm run dev -- -p 3199
```

Then open <http://localhost:3199>. Everything there belongs to Tara Quill, an engineer who does not exist. Looking around needs no Claude. A button that makes Callback read or write calls Claude Code, signed in as you, and uses your plan. Never put real people, a real CV or your own `data/` in a change.

## Where things live

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) says how it is put together, and [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md) which files belong to the person and are never written over.

| To change | Start at |
|---|---|
| A screen or its words | [docs/DESIGN.md](docs/DESIGN.md), then `web/src/app/` and `web/src/components/` |
| What Callback does by itself | `agent/tasks.mjs`: one function for each kind of work |
| What Claude is told | `agent/prompts/`, one file for each task |
| The score, or whether a job can be trusted | `agent/score.mjs` and `agent/trust.mjs` |
| A job board | [engine/providers/ADDING_A_PROVIDER.md](engine/providers/ADDING_A_PROVIDER.md#the-short-way). It needs neither the app nor Claude |
| Installing, updating and removing | `install.sh`, `install.ps1` for Windows, `setup.mjs`, `web/scripts/web-service.mjs`, and `engine/lib/computer.mjs` for what each system does its own way |

## Test it

```bash
node --import ./tests/temp-folder.mjs --test tests/agent/*.test.mjs   # the agent
npm --prefix web run typecheck && npm --prefix web test               # the app
node tests/test-all.mjs --quick                                       # the engine: when you change something in engine/
```

All three also run on GitHub for every change, so you can send a pull request before the engine's tests have finished on your computer. New logic comes with one small test beside the ones that are there. When you change a screen, look at it at 1280 and at 390 wide, in light and in dark, and use it with the keyboard.

Be careful when you test installing. Use another `HOME`, and put stand-ins for `claude`, `npm --global` and `launchctl` first in `PATH`: Anthropic's installer removes a Claude Code that was installed with npm, and npm finds that one without looking at `HOME`.

## What will not be accepted

- **Anything that submits or sends.** Callback fills in the form, and the person presses the button. The same goes for messages, posts and accounts.
- **Anything that gets around a refusal.** When a site keeps software out, by its rules, a sign-in, a puzzle, a block or a limit, Callback stays out.
- **Anything that invents a fact.** A number, a quote, a link or a skill comes from the person's own history, and code checks that. When Callback is not sure, it says so.
- **Anything that sends the person's data somewhere new.** What leaves the computer is listed in the [README](README.md#what-leaves-your-computer), and it is meant to stay that short.

## Send it

One change at a time, with what was wrong, what is different now and how you checked it. Words in the app, the documents and the commits are plain and written out in full. A security problem goes by the way in [SECURITY.md](.github/SECURITY.md), not in an issue.

Open a pull request from your own fork. The tests run on GitHub on a Mac, on Windows and on Linux, and on your first pull request they wait until the maintainer starts them. The maintainer reads every pull request. Nothing reaches `main` without that review and three green checks, and only the maintainer merges, as one commit.
