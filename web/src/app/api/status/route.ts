import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { callbackRoot, rootScript } from "@/lib/callback";
import { runSetStatus } from "@/lib/core-cli";
import type { Work } from "@/lib/agent/types";
import { canonicalizeStatus } from "@/lib/core/states";
import { readTrackerFile } from "@/lib/core/tracker-files.mjs";
import { soleMarkdownLinkTarget } from "@/lib/posting-url.mjs";
import { parseCliJson, trackerRowArg, clientErrorMessage } from "@/lib/status-cli.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs"; // delegates to the core CLI via child_process

// Writeback: UPDATE the status cell of an EXISTING tracker row only. Never adds
// rows — per the core data contract, new rows go through the TSV + merge flow.
//
// This route used to read data/applications.md, rewrite the Status cell in
// memory and atomically write the file back. It was the only tracker writer
// that took no lock: atomicWrite is atomic about the *file*, not about the
// read-modify-write around it, so a change committed by merge-tracker.mjs or
// set-status.mjs between the read and the write was silently overwritten by a
// copy of the tracker that predated it.
//
// So it delegates. set-status.mjs is the path every other writer already uses:
// it holds the shared tracker lock across the whole read-modify-write,
// validates the state against templates/states.yml, and appends the transition
// ledger. Routing through it closes the race, drops this file's duplicate
// Status-column detection, and produces the ledger row as a consequence of the
// write rather than as a second writer racing beside it. `--source web` keeps
// rows written from here distinguishable in the ledger.
//
// What stays here is the HTTP contract: reject a bad request before spawning
// anything, and map the CLI's exit codes onto status codes.

// set-status.mjs exit codes (CLI_EXIT in tracker-utils.mjs) → HTTP.
// 4 means another writer holds the tracker lock: transient, so the caller should
// retry rather than treat the change as rejected.
const EXIT_TO_HTTP: Record<number, number> = { 2: 404, 3: 409, 4: 503 };

// Exit 1 is the CLI's catch-all, and only part of it is the caller's fault.
// `usage` and `invalid-state` describe a bad request; `states-error` (unreadable
// templates/states.yml), `write-failure`, `no-notes-column` and `lock-error`
// describe a broken checkout or filesystem on this machine. Blaming the caller
// for those sends someone to re-check a request that was fine.
//
// Allow-list rather than deny-list on purpose: an exit-1 code this route has
// never seen — including a crash that printed no JSON at all — is far more
// likely to be ours than theirs, so the unknown case should read 500.
const CLIENT_ERROR_CODES = new Set(["usage", "invalid-state", "undo-unknown-prior"]);

// --json puts a single JSON object on stdout on both the success and the error
// path. Anything printed before it (a ledger-append warning, say) is not part
// of the document, and can contain a brace of its own — so status-cli.mjs reads
// the document from the end rather than from the first `{`.

export async function POST(req: Request) {
  const body = await readJsonObject<{ n?: string; status?: string; undo?: boolean; expectStatus?: unknown; expectReport?: unknown }>(req);
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });
  const { n, status } = body;
  // The status the caller DISPLAYED, forwarded as --expect-status. Optional, so
  // every existing caller keeps working — but a present-and-unusable value is a
  // 400 rather than a silently dropped guard. A value starting with "--" would
  // be read by the CLI as the next flag.
  const expectStatus = body.expectStatus;
  if (expectStatus !== undefined
      && (typeof expectStatus !== "string" || !expectStatus.trim() || expectStatus.trim().startsWith("--"))) {
    return Response.json({ error: "expectStatus must be the displayed status" }, { status: 400 });
  }
  const expect = typeof expectStatus === "string" ? expectStatus.trim() : null;
  const report = body.expectReport;
  if (report !== undefined && (typeof report !== "string" || !soleMarkdownLinkTarget(report))) {
    return Response.json({ error: "expectReport must be the displayed Report link" }, { status: 400 });
  }
  // {n, undo: true} takes back the row's last logged change (set-status.mjs
  // --undo). The CLI picks the status to restore, so there is none to check.
  if (body.undo === true) return writeStatus(n, null, expect, report);
  if (!n || typeof status !== "string" || !status.trim()) {
    return Response.json({ error: "n and status required" }, { status: 400 });
  }
  // Rejected here rather than left to the CLI: these characters would break the
  // markdown row, and refusing them before spawning keeps the failure cheap and
  // the message specific.
  if (/[|\r\n*]/.test(status)) {
    return Response.json({ error: "invalid status (table-breaking characters)" }, { status: 400 });
  }
  // Resolving aliases here lets the response echo the canonical label without
  // waiting on the CLI, and costs no process spawn for an unknown state.
  // set-status.mjs validates again against states.yml — this is a fast path,
  // not the authority.
  const canon = canonicalizeStatus(status);
  if (!canon) {
    return Response.json({ error: `not a canonical status: ${status}` }, { status: 400 });
  }
  return writeStatus(n, canon, expect, report);
}

async function expectedTrackerIdentity(row: string, report: string): Promise<string | null> {
  const content = readTrackerFile(callbackRoot());
  if (content === null) return null;
  // Match the exact displayed Report cell in the same parser the core writer
  // uses. Its row hash then guards against changes before the writer locks.
  const parserUrl = pathToFileURL(rootScript("engine/tracker-parse")).href;
  const { resolveColumns, parseTrackerRow, trackerRowIdentity } = await import(/* webpackIgnore: true */ parserUrl);
  const lines = content.split("\n");
  const options = { allowTabs: true, allowIndentation: true };
  const columns = resolveColumns(lines, options);
  const matches = lines.map((line) => parseTrackerRow(line, columns, options)).filter((candidate) => candidate?.num === Number(row));
  return matches.length === 1 && matches[0].report === report ? trackerRowIdentity(matches[0]) : null;
}

/** Signing puts all that looks for jobs to rest, and taking it back goes on with the same work. The status is saved by then, so a failure here is only told. */
async function followSigning(row: string): Promise<boolean | null> {
  try {
    const { agent } = await import("@/lib/agent/server");
    return await (await agent<{ followSigning(root: string, options: { row: string }): Promise<boolean | null> }>("settle")).followSigning(callbackRoot(), { row });
  } catch (error) {
    console.error("/api/status: the work under way could not follow the signing", error);
    return null;
  }
}

/** What I said about their offers no longer holds once one more came or one is gone. The status is saved by then, so a failure here only waits for them to ask. */
async function weighAgain() {
  try {
    const { agent, work } = await import("@/lib/agent/server");
    if ((await agent<{ weighAgain(root: string): Work | null }>("weigh")).weighAgain(callbackRoot())) (await work()).startWorker(callbackRoot());
  } catch (error) {
    console.error("/api/status: the offers could not be weighed again", error);
  }
}

/** What I wrote for a job is no news once it is sent. The status is saved by then, so a failure here is only told. */
async function seenBySending(row: string) {
  try {
    const { agent, work } = await import("@/lib/agent/server");
    const [{ loadApplications }, { seePages }] = await Promise.all([agent<{ loadApplications(root: string): { row: string; job_id: string | null }[] }>("applications"), work()]);
    const job = loadApplications(callbackRoot()).find((entry) => entry.row === row)?.job_id;
    if (job) seePages(job, callbackRoot());
  } catch (error) {
    console.error("/api/status: the pages of a sent application are still called new", error);
  }
}

async function writeStatus(n: unknown, canon: string | null, expect: string | null, report?: string) {
  // Same reason the status is checked above: answer a bad request before paying
  // for a process spawn and a tracker lock. `n` is typed as a string but arrives
  // from untrusted JSON, so it can be an array or an object, and `String(n)`
  // would send "[object Object]" to --row and return the CLI's usage text.
  const row = trackerRowArg(n);
  if (!row) {
    return Response.json({ error: "n must be a tracker row number" }, { status: 400 });
  }

  // The web can run against a CALLBACK_ROOT that holds data and no scripts.
  // Delegation needs a defined answer there, and "spawn it and see" is not one:
  // the child's failure is a Node module-resolution stack trace, which is both
  // useless to the caller and an absolute-path disclosure if echoed. Same
  // existsSync feature-detection /api/followups already uses.
  const script = rootScript("engine/set-status");
  if (!fs.existsSync(script)) {
    return Response.json(
      {
        error: "This folder has your data but not Callback’s own scripts, so I cannot save that.",
        code: "core-script-missing",
      },
      { status: 503 },
    );
  }

  let identity: string | null = null;
  if (report !== undefined) {
    try {
      identity = await expectedTrackerIdentity(row, report.trim());
    } catch (error) {
      console.error("/api/status: tracker identity could not be checked", error);
      return Response.json({ error: clientErrorMessage(null, "") }, { status: 500 });
    }
    if (!identity) {
      return Response.json({ error: clientErrorMessage({ code: "row-changed" }, ""), code: "row-changed" }, { status: 409 });
    }
  }

  // --row: `n` is the tracker's # column, the same key this route has always
  // matched on. It is NOT a report number — the two counters diverge
  // permanently — so naming the number space is required, not cosmetic.
  // --detach-jd-archive: a move into Interview may start a JD archive that can
  // run past this request's 30s budget. Waiting for it turned a saved status
  // into a 504, and this route never reads the archive's outcome anyway.
  // --expect-status: the row the caller selected is resolved when the picker is
  // drawn and sent when it is confirmed, so another session renumbering rows in
  // between can point `--row` at a different application (consent
  // belongs to the displayed application, not a reusable row number). Partial
  // mitigation only — set-status.mjs permits the mismatch when the row already
  // holds the requested status, so a stale selection landing on a row that is
  // already there is still written.
  const { code, stdout, stderr, spawnFailed, timedOut } = await runSetStatus([
    "--row",
    row,
    canon ?? "--undo",
    "--source",
    "web",
    "--detach-jd-archive",
    "--json",
    ...(expect ? ["--expect-status", expect] : []),
    ...(identity ? ["--expect-row", identity] : []),
  ]);
  const parsed = parseCliJson(stdout);

  if (spawnFailed) {
    // Child stderr is a Node stack trace carrying absolute server paths. It
    // belongs in the server log, never in the response body.
    console.error(`/api/status: set-status.mjs failed to run: ${stderr.trim()}`);
    return Response.json({ error: clientErrorMessage(null, stderr) }, { status: 500 });
  }

  // Killed by our own timeout. The child gets a shorter lock wait than this, so
  // reaching here means it was stuck on something other than lock contention.
  // Whether the tracker was written is genuinely unknown — say so rather than
  // implying the change was rejected.
  if (timedOut) {
    return Response.json(
      { error: "This took too long, and I cannot tell if it was saved. Open the page again to see where it stands." },
      { status: 504, headers: { "Retry-After": "5" } },
    );
  }

  if (code !== 0) {
    const cliCode = typeof parsed?.code === "string" ? parsed.code : undefined;
    const httpStatus =
      code === 1
        ? (cliCode && CLIENT_ERROR_CODES.has(cliCode) ? 400 : 500)
        : (EXIT_TO_HTTP[code] ?? 500);
    // Child stderr is logged, never echoed: on this path it is most likely a
    // Node stack trace carrying absolute server paths, the same content the
    // spawn-failure branch above already keeps out of the response body.
    if (!parsed && stderr.trim()) {
      console.error(`/api/status: set-status.mjs exited ${code} without JSON: ${stderr.trim()}`);
    }
    const error = clientErrorMessage(parsed, stderr);
    return Response.json(
      { error, ...(cliCode ? { code: cliCode } : {}) },
      {
        status: httpStatus,
        ...(httpStatus === 503 ? { headers: { "Retry-After": "5" } } : {}),
      },
    );
  }

  if (!parsed) {
    return Response.json({ error: "I cannot tell if that was saved. Open the page again to see where it stands." }, { status: 500 });
  }

  if ([parsed.oldStatus, parsed.newStatus].includes("Offer")) await weighAgain();
  if (canon && canon !== "Evaluated") await seenBySending(row);
  // `parsed` stays out of the answer: on a failed follow-up seed it carries an absolute path.
  const signing = [canon, expect].some((state) => state && canonicalizeStatus(state) === "Hired");
  return Response.json({
    ok: true,
    status: canon ?? parsed.newStatus,
    // Whether the search rests now. It is answered only once what was running has ended.
    ...(signing && { rests: await followSigning(row) }),
  });
}
