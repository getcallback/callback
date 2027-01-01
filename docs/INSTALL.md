# Install, update and remove Callback

The short version is in the [README](../README.md). This page has the rest: what the line downloads, what you need, how to update or go back, and where everything is.

## Install it

One line installs it. It downloads about 300 MB, or 500 MB on a computer without Google Chrome, and takes a few minutes. It takes longer on a slow connection or computer, or on a Mac that first has to install Apple's command line tools. On a new computer it first lists what is missing and asks once for all of it, on Windows up to three times. Enter means yes. You can read the line's script first: [install.sh](../install.sh), or [install.ps1](../install.ps1) for Windows, each under 210 lines.

**Mac and Linux.** Open Terminal, paste this line and press Return. On a Mac, press Command and Space and type Terminal to find it. On Ubuntu and Debian, first run `sudo apt install curl git`.

```bash
curl -fsSL https://raw.githubusercontent.com/getcallback/callback/main/install.sh | sh
```

**Windows 10 and 11.** Open PowerShell from the Start menu, paste this line and press Enter. You do not have to be an administrator.

```powershell
irm https://raw.githubusercontent.com/getcallback/callback/main/install.ps1 | iex
```

If it stops, it says why. Paste the same line again, and it goes on from there.

If your company reaches the internet through a proxy, tell the terminal its address first, and Callback keeps it: `export HTTPS_PROXY=http://proxy.example.com:8080`, or in PowerShell `$env:HTTPS_PROXY = 'http://proxy.example.com:8080'`. A search for jobs still asks the job boards directly. Where only the proxy reaches the internet, [one more line](../.env.example) sends the search through it too.

Callback is an app now, with its own window: in the Applications folder of your user folder on a Mac, in the Start menu on Windows, and in the list of apps on Linux. It opens by itself the first time, and takes you through this:

1. **Claude Code.** If it is not on your computer, one button installs it.
2. **Your Claude plan.** One button opens Claude's own page in your browser. You sign in there, and Callback continues by itself. It never sees your password. It shows which account that is before your CV goes there, and asks once about one that looks like an employer's.
3. **Your CV.** Without one, you can tell it about your work instead. It can also read your LinkedIn page as a PDF, your GitHub, and what another AI knows about you. You tick what is right, and it asks you less. Then come a few short questions, while it looks for jobs. If you have an interview already, or one job in mind, it starts with that.

In four trials on 31 December 2026, one with a real CV and three with made-up people, the first real job was ready 9 to 14 minutes after the CV, with its own CV, letter and answers.

## What you need

- **A paid Claude plan.** Callback does its thinking with [Claude Code](https://claude.com/claude-code), signed in as you. It uses your plan's limits, and costs nothing else. The cheapest, Claude Pro, cost [20 dollars a month](https://claude.com/pricing) before tax on 28 December 2026. The free plan does not work. You can [cancel the plan at any time](https://support.claude.com/en/articles/8325617-cancel-your-pro-max-or-ultra-subscription), at least a day before the next payment. It then runs to the end of the time you paid for, and what Callback has written stays on your computer.

  You sign in yourself, with your own plan, to Claude Code as Anthropic made it, and [Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance) leave you free to do that. They also say that an app may not send requests through the plans of its users for them, that a plan is meant for ordinary use by one person, and that Anthropic can act without telling you first. Whether Callback fits those rules is for Anthropic to say, and Anthropic does not endorse it. If you would rather pay for each use, sign Claude Code in to an Anthropic Console account with `claude auth login --console`, and Callback uses that.
- **A Mac with macOS 14 or newer, Windows 10 or 11, or Linux**, with about 2 GB of disk.
- **Chrome, Edge or Brave**, on Windows and Linux, for a window of its own. With Firefox, Callback opens in a tab and works the same, only without the microphone.

One application, from reading about the company to a finished CV, letter and answers, uses about 8 calls to Claude and takes about 4 minutes. That was measured with three made-up jobs on 25 December 2026, and includes one draft each that the checks sent back. Finding who to write to is about 2 more calls and 1 to 2 minutes, in the background. A whole morning on 31 December 2026, for a made-up person, took 19 minutes and 65 calls: it read 35 new posts and got three applications ready. A first day with the first talk, the first search and one application took between 46 and 111 calls. Settings shows how much of your plan is left. When it is less than 30%, the search and what Callback gets ready by itself wait. What you ask for does not, and nor does an answer from a company. You can turn that off.

From the CV to a filled-in form it takes 12 to 14 presses, counted with a made-up person.

Git, Node.js and Claude Code are installed for you if they are missing, after you say yes. On Linux, you install git yourself, and it tells you how. Claude Code comes from Anthropic's own installer, which may replace another copy that was installed with npm. One that is too old is updated, also after you say yes. A copy of the Chromium browser is downloaded without asking, into the folder Playwright shares between programs.

## Keep it or remove it

On a Mac where Callback starts by itself, press **Update now** in its Settings. If a new version is worse for you, you can go back there too. In every other place, and when Callback does not open, these commands do it.

On a Mac and Linux, in Terminal:

| To | Run |
|---|---|
| Update it, or repair it | `sh ~/callback/install.sh --update` |
| Go back to the version before the last update | `sh ~/callback/install.sh --back` |
| Remove it | `sh ~/callback/install.sh --uninstall` |

On Windows, in PowerShell:

| To | Run |
|---|---|
| Update it, or repair it | `powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --update` |
| Go back to the version before the last update | `powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --back` |
| Remove it | `powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --uninstall` |

An update first copies your files to `.callback/copies`, in the Callback folder, and keeps those of the last two versions until you remove Callback. If it cannot copy them, it says why and asks you before it goes on. With nobody there to answer it goes on, because an update does not write over your files. Started with the button, it stops there and changes nothing.

An update that does not finish, because the power or the connection went, leaves you the version you had. When the computer went off in the middle, that version is put back when Callback starts at the next login, or when you run the update again. If Callback is open while you update it, every main page is opened once before and once after, and when one no longer loads you keep the version you had.

Everything Callback makes and downloads is in the folder `callback` in your user folder, except a few things that have a place of their own:

<details>
<summary>On a Mac</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs: about 200 MB, or 600 MB if there was no Google Chrome | `~/Library/Caches/ms-playwright` |
| The app, if you want it, and what its window stores | `~/Applications/Callback.app`, and files named `app.callback.desktop` in `~/Library` |
| Starting at login, if you want it | `app.callback.web.plist` in `~/Library/LaunchAgents` |
| The morning search, if you want it | `app.callback.morning.plist` in `~/Library/LaunchAgents` |
| Copies of your files, one each week and one when you ask for it | `~/Callback backup weekly` and `~/Callback backup` |
| Claude Code, if you let Callback install it | `~/.local` and `~/.claude` |

</details>

<details>
<summary>On Windows</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs: about 200 MB, or 600 MB if there was no Google Chrome | `%LOCALAPPDATA%\ms-playwright` |
| The app, if you want it | `Callback` in the Start menu |
| Starting at login, if you want it | `Callback` in the Startup folder |
| The morning search, if you want it | `%LOCALAPPDATA%\Callback`, and the name of its alerts in the registry, at `HKCU\Software\Classes\AppUserModelId\app.callback` |
| Copies of your files, one each week and one when you ask for it | `%USERPROFILE%\Callback backup weekly` and `%USERPROFILE%\Callback backup` |
| Claude Code, if you let Callback install it | `%USERPROFILE%\.local` and `%USERPROFILE%\.claude` |

</details>

<details>
<summary>On Linux</summary>

| What | Where |
|---|---|
| The Chromium browser that draws the PDFs: about 200 MB, or 600 MB if there was no Google Chrome | `~/.cache/ms-playwright` |
| The app, if you want it | `callback.desktop` in `~/.local/share/applications` |
| Starting at login, if you want it | `callback-web.service` in `~/.config/systemd/user` |
| The morning search, if you want it | Files named `callback-morning` in `~/.config/systemd/user` |
| Copies of your files, one each week and one when you ask for it | `~/Callback backup weekly` and `~/Callback backup` |
| Claude Code, if you let Callback install it | `~/.local` and `~/.claude` |

</details>

Removing Callback asks whether to keep your CV, jobs and applications, which are in that folder, and keeps them unless you say no. It removes the rest of these lists, except the copies of your files, and Claude Code, which is a program of its own. The browser stays when another program uses it too.

## Look around with a made-up person

On a Mac and Linux:

```bash
node agent/demo.mjs ~/callback-demo && cd web && CALLBACK_ROOT=~/callback-demo npm start -- -p 3199
```

On Windows:

```powershell
node agent/demo.mjs $HOME\callback-demo; cd web; $env:CALLBACK_ROOT = "$HOME\callback-demo"; npm.cmd start -- -p 3199
```

Run it in the Callback folder once Callback is installed. It needs Node.js of your own. Then the app is at <http://localhost:3199> as Tara Quill, an engineer who does not exist, with jobs, an interview and an offer.
