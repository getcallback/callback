<p align="center"><img src="desktop/icon.png" width="104" height="104" alt="The Callback logo"></p>

<h1 align="center">Callback</h1>

<p align="center"><strong>A talent agent for software and AI engineers.</strong><br>It finds the jobs worth your time and gets each application ready. You press Submit.</p>

<p align="center"><img src="site/img/demo.gif" width="800" height="500" alt="Half a minute of Callback at work: what is worth their time this morning, a good job with its score and its catch, a post to skip because it looks fake, an application that is ready, and an offer explained. Every name in it is made up."></p>

<p align="center" id="install-it">Free and open source. Needs a <a href="https://claude.com/pricing">paid Claude plan</a>.</p>

**Mac and Linux**, in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/getcallback/callback/main/install.sh | sh
```

**Windows**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/getcallback/callback/main/install.ps1 | iex
```

[What it installs](docs/INSTALL.md). Or [try it in your browser](https://getcallback.xyz) first.

## Why I built this

Athletes and actors have agents. Most engineers do not. When close friends of mine were looking for work, I built them one.

<div align="left">
        <p><a href="https://github.com/rajdeepmondaldotcom">Rajdeep Mondal</a></p>
</div>

## What it does by itself

- **Every morning** it reads the new jobs on companies' own pages and public lists, with more than 50 readers for job boards. It tells you the catch and gets the best few ready, three a day at most.
- **When a company writes**, it says what they want and puts your reply into your Gmail drafts.
- **After you apply**, it keeps the date, says when to follow up, and gets the next one ready.
- **When something matters**, it tells you: an invitation, a test, an offer, a talk in an hour.

Mornings and Gmail are off until you say yes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/img/jobs-wide-dark.webp">
  <img src="site/img/jobs-wide-light.webp" alt="The Jobs screen: the best matches on the left, and one job on the right with its score, why it fits and why it may not. Every name in it is made up.">
</picture>

It also fills in the employer's form, practises the interview with you, and reads the offer line by line. [Everything it does](docs/WHAT_IT_DOES.md).

## What it never does

- Press Submit, send a message or make an account for you. [Code keeps it off the button](web/src/lib/apply/submit-guard.mjs).
- Put a number, a quote or a link in your CV that is not in your own history. [Code checks each draft](agent/grounding.mjs), and shows you the lines it cannot judge. [Its tests](tests/agent/grounding.test.mjs).
- Track you. No Callback account, no analytics, no server.
- Read a site that keeps software out, such as LinkedIn, Naukri and Glassdoor. [The whole list](agent/sources.yml), with the reasons. Claude's web search can still quote them.

## What you need

- **A paid Claude plan**, from $20 a month. Callback thinks with Claude Code, signed in as you. The free plan does not work, and nor does another AI. Anthropic does not endorse Callback, and whether it fits their rules is theirs to say. [More on that](docs/INSTALL.md#what-you-need).
- **macOS 14 or newer, Windows 10 or 11, or Linux**, and 2 GB of disk.

It works in any country, and knows the most employers in India.

Callback is new, and nobody has reported a result yet. On Windows and Linux it passes the same tests, and nobody has used it there by hand. Gmail has only been tried with a made-up mailbox.

## What leaves your computer

Your files are in one folder on your computer, with a weekly copy beside it. What Claude reads goes to Anthropic, through your own plan, and your answers go into the employer's form. [Who gets what](docs/WHAT_LEAVES_YOUR_COMPUTER.md).

## How it is built

**Claude does the reading and writing. Code makes the decisions that must not be wrong:** the score, whether a post can be trusted, and whether every number, quote and link in a draft is in your own history. Your files are plain text, without a database.

Try the check yourself. This plants 54 false lines in six made-up CVs, such as a wrong number, a tool they never used or "Led" for work they only helped with. All 54 are refused. It runs in the Callback folder, without Claude:

```bash
LIES_ONLY=1 node tests/agent/quality-write.mjs
```

The engine, with most of the readers for job boards, started from open-source code. [What comes from where](CREDITS.md).

Read [how it fits together](docs/ARCHITECTURE.md), [which files are yours](docs/DATA_CONTRACT.md), [the studies behind its rules](docs/WHY.md), [its commands](docs/SCRIPTS.md) and [how to change it](CONTRIBUTING.md).

## Update, remove, ask

On a Mac, Callback says when a new version is out, and **Update now** gets it. Anywhere else, [one command](docs/INSTALL.md#keep-it-or-remove-it) updates or removes it. Your files stay unless you say otherwise.

Something does not work? [Open an issue](https://github.com/getcallback/callback/issues), without your CV, names or pay. Questions go to [Discussions](https://github.com/getcallback/callback/discussions). And when a company calls back, [tell the next person what helped](https://github.com/getcallback/callback/issues/new?template=callback.yml).

[MIT licence](LICENSE). [Credits](CREDITS.md).
