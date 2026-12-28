// How much of their Claude plan is used, from `claude -p "/usage"`. The program answers that by itself with its own
// login: no model runs, and the app never sees a password or a key. An answer in words I do not know gives null.

import { execFile } from "node:child_process";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// The CLI can take several seconds to start on a busy computer.
const TIMEOUT_MS = 30_000;

/**
 * What `/usage` prints. Null unless a session or week line is found.
 * @param {string} text
 * @returns {{ rows: { label: string, percent: number, resets: string | null }[] } | null}
 */
export function parsePlanUsage(text) {
  if (typeof text !== "string") return null;
  const rows = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(Current (?:session|week)[^:]*):\s*(\d+(?:\.\d+)?)%\s*used(?:\s*·\s*resets\s+(.+?))?\s*$/i);
    if (m) rows.push({ label: m[1].trim(), percent: Number(m[2]), resets: m[3] ?? null });
  }
  return rows.length ? { rows } : null;
}

/**
 * The limits that can stop what I do here, or null when there are none. One on a model I never ask for cannot.
 * @param {{ rows: { label: string, percent: number, resets: string | null }[] } | null} limits
 * @param {(resets: string) => string} say how the app says that time: `backWords` in agent/claude.mjs
 */
export function limitsHere(limits, say) {
  const rows = (limits?.rows ?? []).filter((row) => !/\((?!all models|haiku|sonnet|opus)/i.test(row.label)).map((row) => ({ ...row, resets: row.resets && say(row.resets.replace(/\s*\(.*\)$/, "")) }));
  return rows.length ? { rows } : null;
}

/**
 * The binaries the Claude desktop app brings, newest version first, on macOS:
 * ~/Library/Application Support/Claude/claude-code/<version>/<hash>/claude.app/Contents/MacOS/claude
 * findBin() in clis.ts finds `claude` itself.
 */
export async function desktopBinaries({ fs = fsPromises, home = os.homedir() } = {}) {
  const out = [];
  const base = path.join(home, "Library", "Application Support", "Claude", "claude-code");
  try {
    const versions = (await fs.readdir(base)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const v of versions) {
      let hashes = [];
      try {
        hashes = await fs.readdir(path.join(base, v));
      } catch {
        continue;
      }
      for (const h of hashes) {
        const bin = path.join(base, v, h, "claude.app", "Contents", "MacOS", "claude");
        try {
          await fs.access(bin);
          out.push(bin);
        } catch {
          /* not a binary dir */
        }
      }
    }
  } catch {
    /* no desktop app */
  }
  return out;
}

// Started directly, with nothing to fence: `/usage` runs no prompt, no model and no tools.
async function run(bin, { exec = execFile, env = process.env } = {}) {
  // A private folder (0700): the CLI reads project settings from where it runs, and another user of this computer could plant
  // them in the shared temp folder. It also keeps the run out of a real project's transcripts.
  const cwd = await fsPromises.mkdtemp(path.join(os.tmpdir(), "callback-usage-"));
  try {
    return await new Promise((resolve, reject) => {
      const child = exec(
        bin,
        [
          "-p", "/usage", "--output-format", "json",
          // No hooks: a SessionStart hook would run at every refresh.
          "--setting-sources", "user", "--settings", '{"disableAllHooks":true}',
        ],
        { timeout: TIMEOUT_MS, maxBuffer: 1 << 20, cwd, windowsHide: true, env: { ...env, NO_COLOR: "1" } },
        (err, stdout) => (err ? reject(err) : resolve(stdout)),
      );
      // The CLI waits 3 s for input while stdin is open.
      child?.stdin?.end();
    });
  } finally {
    await fsPromises.rm(cwd, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
  }
}

/** Tries each candidate in order. Null when none answers or the output is not known, as with an API key. */
export async function readPlanUsage({ candidates, exec, env } = {}) {
  for (const bin of candidates ?? (await desktopBinaries())) {
    try {
      const stdout = await run(bin, { exec, env });
      const parsed = parsePlanUsage(JSON.parse(stdout)?.result);
      if (parsed) return parsed;
    } catch {
      /* try the next binary */
    }
  }
  return null;
}
