# What comes from where

[LICENSE](LICENSE) covers all of Callback's code. These parts come from others, under their own licences:

| Part | From | Licence |
|---|---|---|
| `templates/fonts/` | Barlow, by its authors, with 82 letters of Vietnamese added | SIL Open Font License, in `templates/fonts/barlow-OFL.txt` |
| The signs in `site/index.html` and `site/live.html` | [Lucide](https://lucide.dev), by its contributors | [ISC](https://github.com/lucide-icons/lucide/blob/main/LICENSE) |
| `engine/`, with the tests, templates and other parts that came with it | Open-source code | MIT, in `engine/LICENSE` |
| `engine/posting-guard.mjs` and `engine/robots-check.mjs` | Rewritten from an open-source Python tool | MIT, in `engine/robots-check.mjs` |

The packages Callback installs keep their own licences. These two are the ones interview practice is built on:

| Package | What it does here | Licence |
|---|---|---|
| [Pyodide](https://pyodide.org) | Runs the Python and SQL written in interview practice, on this computer | [MPL 2.0](https://github.com/pyodide/pyodide/blob/main/LICENSE) |
| [CodeMirror](https://codemirror.net) | The box you write code in | [MIT](https://github.com/codemirror/dev/blob/main/LICENSE) |

Callback uses [Claude Code](https://claude.com/claude-code), which you install and sign in to yourself. It is not part of this repository, and Anthropic does not endorse Callback.
