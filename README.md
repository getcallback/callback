<p align="center"><img src="desktop/icon.png" width="104" height="104" alt="The Callback logo"></p>

<h1 align="center">Callback</h1>

<p align="center">A talent agent for software and AI engineers.<br>An app for your own Mac, Windows or Linux computer.</p>

<p align="center"><a href="#install-it">Install it</a> &nbsp; <a href="#what-it-does-by-itself">What it does</a> &nbsp; <a href="#what-leaves-your-computer">What leaves your computer</a> &nbsp; <a href="#keep-it-or-remove-it">Update or remove it</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/img/jobs-wide-dark.webp">
  <img src="site/img/jobs-wide-light.webp" alt="The Jobs screen: the best matches on the left, and one job on the right with its score, why it fits and why it may not. Every name in it is made up.">
</picture>

It finds jobs on companies' own hiring pages, reads the posts, and tells you how well each one fits you and what the catch is. It looks for signs that a job has closed or is fake, and says so when it cannot tell. For the good ones it writes a one-page CV, a letter and the form answers. It also finds who to write to there, and has the message ready. Then it stays with you through follow-ups, interview practice and the offer. You press Submit and Send yourself, always.

You need a paid Claude plan. The cheapest, Claude Pro, costs [20 dollars a month](https://claude.com/pricing) before tax. The free plan does not work.

## Install it

This repository is private, so you need an invitation to it. Accept the one GitHub sent you by email first. Then run the three lines for your computer, one at a time.

### Mac and Linux

Open Terminal.

**1. Sign in to GitHub.** This needs GitHub's own tool, `gh`. If you do not have it, install it from [cli.github.com](https://cli.github.com) first. Press Enter at each question. It shows a code and opens your browser, where you type that code.

```bash
gh auth login
```

**2. Get Callback.** If your Mac offers to install its developer tools, press Install, wait until that is done, and run this line again.

```bash
gh repo clone getcallback/callback ~/callback
```

**3. Set it up.** It takes 2 to 5 minutes. It may ask you a question or two, and Enter means yes.

```bash
sh ~/callback/install.sh
```

### Windows 10 and 11

Open PowerShell from the Start menu. You do not have to be an administrator.

**1. Get git.** If you have it already, go to step 2. Close PowerShell when this is done, and open it again.

```powershell
winget install --id Git.Git --exact
```

**2. Get Callback.** A window asks you to sign in to GitHub. Choose your browser.

```powershell
git clone https://github.com/getcallback/callback $HOME\callback
```

**3. Set it up.** It takes 2 to 5 minutes, and longer on a slow computer. It may ask you a question or two, and Enter means yes.

```powershell
powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1
```

### Then

Callback is an app now, with its own window: in the Applications folder of your user folder on a Mac, in the Start menu on Windows, and in the list of apps on Linux. It opens by itself the first time, and takes you through this:

1. **Claude Code.** If it is not on your computer, one button installs it.
2. **Your Claude plan.** One button opens Claude's own page in your browser. You sign in there, and Callback goes on by itself. It never sees your password.
3. **Your CV.** Without one, you can tell it about your work instead. It asks a few short questions and looks for jobs meanwhile.

In a trial on 25 December 2026, the first real job was ready about 10 minutes after the CV, with its own CV, letter and answers.

If step 3 of the installation stops, it says why. Run it again, and it goes on from there.

## What you need

- **A paid Claude plan.** Callback does its thinking with [Claude Code](https://claude.com/claude-code), signed in as you, and the free plan does not include it. Anthropic allows this today, and could change it. It uses your plan's limits, and costs nothing else. The price above was read on 25 December 2026. If you would rather pay for each use, sign Claude Code in to an Anthropic Console account with `claude auth login --console`, and Callback uses that.
- **A Mac, Windows 10 or 11, or Linux.**
- **About 2 GB of disk.**
- **Chrome, Edge or Brave as your browser**, on Windows and Linux, for a window of its own. With Firefox, Callback opens in a tab and works the same.

One application, from reading about the company to a finished CV, letter and answers, uses about 8 calls to Claude and takes about 4 minutes. Finding who to write to is about 2 more calls and 1 to 2 minutes, in the background. The first was measured with three made-up jobs on 25 December 2026, and includes one draft each that the checks sent back. Another draft sent back is another call. Settings shows how much of your plan is left.

Node.js and Claude Code are installed for you if they are missing, after you say yes. For Claude Code that is Anthropic's own installer, which may replace another copy that was installed with npm. A copy of the Chromium browser is downloaded without asking, into the folder Playwright shares between programs. [install.sh](install.sh) and [install.ps1](install.ps1), the one for Windows, are about 130 lines each, if you would rather read them first.

## What it does by itself

- **Every morning at seven**, once you say yes to it, it looks for new jobs, reads the ones that suit you best and gets the best few ready. It alerts you at most once a day, and only when something needs you.
- **While you fill in a form**, it opens the employer's own page and puts in what it knows. You check it and press Submit. When their page thanks you, it saves that you applied.
- **After you apply**, it keeps the days: when to write to somebody there, when to follow up, and when to stop. No follow-up falls on a weekend.
- **When a company writes back**, paste the message. It says what they mean, writes your answer, and turns the times they offer into buttons in your own time zone. One press puts the time into your answer and the interview on its day.
- **Before an interview**, it knows the CV and letter you sent and practises with you on what they are likely to ask.
- **When an offer comes**, it reads it line by line, says what is missing and what to ask for.

## Who to write to

For each application worth sending, Callback looks up who leads the team, who hires for it, and who would be a colleague there. It names somebody only when a web page it read says that they work there, and it shows you that page. When it is not sure of anybody, it says so.

- **The message is written before you open the job.** There is a short line for the LinkedIn invitation and a message for after they accept, in your own words and from your own history. One press copies it and opens LinkedIn. You send it.
- **One person at a time.** If nobody answers in three days, it brings you the next one. After two weeks, the follow-up takes over.
- **People you know come first.** Give it the list of connections that LinkedIn lets you download, once. It then tells you when one of them works where there is a job for you, and helps you ask for a referral step by step.
- **Someone from your college or a past employer** often answers too. Callback cannot look into LinkedIn, so it gives you the LinkedIn search for that company, ready to open. Tell it who you found and what you share, and it writes the message.
- **When a company has no job open for you**, it can find what they seem to need, who could say yes, and write that note as well. It tells you when it would not send it.

## What it never does

- Press Submit, send a message, post anything or make an account for you.
- Put a number, a quote or a link in your CV, letter or answers that is not in your own history. Code checks every draft for that.
- Track you. There are no analytics, and no server that sees your files. A company's own careers page can hold trackers, and they load when Callback opens that page to read a job, as they would in your browser.
- Ask for your Claude password. You sign in to Claude Code yourself, with Anthropic.

## What leaves your computer

Your CV, jobs, contacts and pay are kept in the Callback folder, which only your own account can read, and git ignores them. This is all that goes out:

| To | What |
|---|---|
| Anthropic, through your own Claude Code | Your CV, your notes, what you want to be paid, job posts, the emails and offers you paste in, what you say when you practise an interview, your public work on GitHub, and the person you want to write to. Claude Code sends requests to Anthropic only. Whether Anthropic may train on it is your choice, at claude.ai/settings/data-privacy-controls. |
| Claude's web search | The company and its website, the job title, level and place, what the job is about, the link to the post, the country you live in, and skills that jobs ask for and your CV does not show. Never your CV or your notes, also when it looks for who to write to. |
| The employer's own page, while its form is filled in with you | Your answers and your CV. The page, and anything it loads, can see them before you press Submit. |
| Job boards such as Greenhouse, Lever and Ashby, companies' own sites, and pages Claude's web search finds | Requests for their pages, in Callback's own name. |
| `storage.stapply.ai`, GitHub and gov.uk | Requests for public lists: open jobs, about 90 of the 110 MB of each search, companies that hire, and employers that can sponsor a visa. |
| GitHub | Your username, if you give it, to read your public work. |
| Google, Apple or Microsoft, whichever makes your browser | Your voice, only after you press Speak. |
| GitHub, npm, Playwright and nodejs.org | Requests for the parts, only while installing or updating. |

Sites whose rules keep software out, such as LinkedIn, Naukri and Glassdoor, are never opened. Claude's web search can still quote them, so every fact about a company shows where it came from. When any other site refuses software or asks for a bot check, Callback stops there and gives you the link.

Callback has no password, so someone else who can log in to the same computer could open it while it runs.

## Keep it or remove it

On a Mac and Linux, in Terminal:

| To | Run |
|---|---|
| Update it, or repair it | `sh ~/callback/install.sh --update` |
| Remove it | `sh ~/callback/install.sh --uninstall` |

On Windows, in PowerShell:

| To | Run |
|---|---|
| Update it, or repair it | `powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --update` |
| Remove it | `powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --uninstall` |

An update that does not finish, because the power or the connection went, leaves you the version you had. When the computer went off in the middle, that version is put back at the next login, or when you run the update again. A copy from before 25 December 2026 gets this protection with its first update. If that one is cut off and Callback does not open, run the update again.

Everything Callback makes and downloads is in the folder `callback` in your user folder, except a few things that have a place of their own:

<details>
<summary>On a Mac</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs, about 600 MB | `~/Library/Caches/ms-playwright` |
| The app, if you want it, and what its window stores | `~/Applications/Callback.app`, and files named `app.callback.desktop` in `~/Library` |
| Starting at login, if you want it | `app.callback.web.plist` in `~/Library/LaunchAgents` |
| The morning search, if you want it | `app.callback.morning.plist` in `~/Library/LaunchAgents` |
| Copies of your files, if you ask for them | `~/Callback backup` |
| Claude Code, if you let Callback install it | `~/.local` and `~/.claude` |

</details>

<details>
<summary>On Windows</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs, about 600 MB | `%LOCALAPPDATA%\ms-playwright` |
| The app, if you want it | `Callback` in the Start menu |
| Starting at login, if you want it | `Callback` in the Startup folder |
| The morning search, if you want it | `%LOCALAPPDATA%\Callback`, and the name of its alerts in the registry, at `HKCU\Software\Classes\AppUserModelId\app.callback` |
| Copies of your files, if you ask for them | `%USERPROFILE%\Callback backup` |
| Claude Code, if you let Callback install it | `%USERPROFILE%\.local` and `%USERPROFILE%\.claude` |

</details>

<details>
<summary>On Linux</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs, about 600 MB | `~/.cache/ms-playwright` |
| The app, if you want it | `callback.desktop` in `~/.local/share/applications` |
| Starting at login, if you want it | `callback-web.service` in `~/.config/systemd/user` |
| The morning search, if you want it | Files named `callback-morning` in `~/.config/systemd/user` |
| Copies of your files, if you ask for them | `~/Callback backup` |
| Claude Code, if you let Callback install it | `~/.local` and `~/.claude` |

</details>

Removing Callback asks whether to keep your CV, jobs and applications, which are in that folder, and keeps them unless you say no. It removes the rest of these lists, except the copies of your files, and Claude Code, which is a program of its own. The browser stays when another program uses it too.

When something does not work, [open an issue](https://github.com/getcallback/callback/issues) and say what you did and what you saw. Leave out your CV, names and pay.

## Look around first

On a Mac and Linux:

```bash
node agent/demo.mjs ~/callback-demo && cd web && CALLBACK_ROOT=~/callback-demo npm start -- -p 3199
```

On Windows:

```powershell
node agent/demo.mjs $HOME\callback-demo; cd web; $env:CALLBACK_ROOT = "$HOME\callback-demo"; npm.cmd start -- -p 3199
```

Run it in the Callback folder once Callback is installed. It needs Node.js of your own. Then the app is at <http://localhost:3199> as Tara Quill, an engineer who does not exist, with jobs, an interview and an offer.

## How it is built

**Claude does the reading and writing. Code makes the decisions that must not be wrong.** Haiku sorts titles, Sonnet reads posts and researches companies, and Opus weighs jobs, writes, reviews and coaches. Code works out the score from what Claude read, decides whether a job can be trusted, and rejects any draft with a number, quote or link that is not in your history. A rejected draft goes back with the reason and is fixed, not started again.

| To know | Read |
|---|---|
| Where things are, and how a job goes through them | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Which files are yours | [docs/DATA_CONTRACT.md](docs/DATA_CONTRACT.md) |
| What you can run yourself in a terminal | [docs/SCRIPTS.md](docs/SCRIPTS.md) |
| How to change it, and what will not be accepted | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Credits

Callback is built on [career-ops](https://github.com/career-ops-hq/career-ops) by Santiago Fernández de Valderrama, used under the MIT license.

The [license](LICENSE) is Callback's too. [CREDITS.md](CREDITS.md) says what else comes from others. Anthropic does not endorse Callback.
