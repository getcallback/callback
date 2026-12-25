# The app

Callback's screens. The [main README](../README.md) says how to start it, [AGENTS.md](AGENTS.md) has the
rules for changing it, and [docs/DESIGN.md](../docs/DESIGN.md) the look and the wording.

| Command | What it does |
|---|---|
| `npm run dev` | The app while you work on it. Slower: it builds each page on first visit |
| `npm run build`, then `npm start` | The real thing, on port 3100 |
| `npm test` | Unit tests |
| `npm run typecheck` | Types |
| `npm run test:browser` | Every screen in Chrome, in light, in dark and at phone size, on made-up data. Needs a build |

The server only answers this computer. To open it from another device you trust, set
`CALLBACK_WEB_ALLOWED_HOSTS`; everyone who can reach it can read and change your data.
