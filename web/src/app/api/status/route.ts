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

// engine/set-status.mjs makes the change, because it holds the lock of the tracker from the read to the write.
// Its exit codes (CLI_EXIT in tracker-utils.mjs) as HTTP. 4: another writer holds the lock, so the caller should try again.
const EXIT_TO_HTTP: Record<number, number> = { 2: 404, 3: 409, 4: 503 };

// Exit 1 is the CLI's catch-all, and only these are the caller's fault. An unknown code, or a crash with no JSON, is ours: 500.
const CLIENT_ERROR_CODES = new Set(["usage", "invalid-state", "undo-unknown-prior"]);

export async function POST(req: Request) {
  const body = await readJsonObject<{ n?: string; status?: string; undo?: boolean; expectStatus?: unknown; expectReport?: unknown }>(req);
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });
  const { n, status } = body;
  // The status the caller displayed. An unusable value is a 400: dropping it would drop the guard, and the CLI would read "--…" as a flag.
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
  // Undo takes back the row's last logged change. The CLI picks the status to restore, so there is none to check.
  if (body.undo === true) return writeStatus(n, null, expect, report);
  if (!n || typeof status !== "string" || !status.trim()) {
    return Response.json({ error: "n and status required" }, { status: 400 });
  }
  // These characters would break the markdown row.
  if (/[|\r\n*]/.test(status)) {
    return Response.json({ error: "invalid status (table-breaking characters)" }, { status: 400 });
  }
  // For a quick answer only: set-status.mjs checks again against states.yml.
  const canon = canonicalizeStatus(status);
  if (!canon) {
    return Response.json({ error: `not a canonical status: ${status}` }, { status: 400 });
  }
  return writeStatus(n, canon, expect, report);
}

async function expectedTrackerIdentity(row: string, report: string): Promise<string | null> {
  const content = readTrackerFile(callbackRoot());
  if (content === null) return null;
  // The same parser as the core writer. The row's hash guards against changes before the writer locks.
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

const ENDED = /^(Rejected|Discarded)$/;
/** The reason belongs to one ending: it goes when that ending is taken back, and when they open it again and it ends once more. The status is saved by then, so a failure here is only told. */
async function forgetWhy(row: string) {
  try {
    const { agent } = await import("@/lib/agent/server");
    await (await agent<{ forgetWhy(row: string, root: string): Promise<void> }>("outcome")).forgetWhy(row, callbackRoot());
  } catch (error) {
    console.error("/api/status: the reason of an earlier ending is still kept", error);
  }
}

/** A no that I read and that still waits for their yes goes with what they say here. The status is saved by then, so a failure here is only told. */
async function settleNo(row: string, rejected: boolean) {
  try {
    const { agent } = await import("@/lib/agent/server");
    (await agent<{ settleNo(row: string, rejected: boolean, root: string): void }>("reply")).settleNo(row, rejected, callbackRoot());
  } catch (error) {
    console.error("/api/status: the message with the no still waits", error);
  }
}

async function writeStatus(n: unknown, canon: string | null, expect: string | null, report?: string) {
  // `n` comes from untrusted JSON: an array or an object would reach --row as "[object Object]".
  const row = trackerRowArg(n);
  if (!row) {
    return Response.json({ error: "n must be a tracker row number" }, { status: 400 });
  }

  // Without the script the child would answer with a stack trace and the folders of this computer.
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
      return Response.json({ error: clientErrorMessage(null) }, { status: 500 });
    }
    if (!identity) {
      return Response.json({ error: clientErrorMessage({ code: "row-changed" }), code: "row-changed" }, { status: 409 });
    }
  }

  // --row: `n` is the tracker's # column, not a report number. The two counters differ.
  // --detach-jd-archive: a move into Interview may start an archive that outlives this request's 30 s.
  // --expect-status: another session can renumber rows between the choice and its confirmation. It helps only in part:
  // set-status.mjs lets a mismatch pass when the row already holds the requested status.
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
    // Child stderr is a stack trace with paths of this computer: for the log, never for the answer.
    console.error(`/api/status: set-status.mjs failed to run: ${stderr.trim()}`);
    return Response.json({ error: clientErrorMessage(null) }, { status: 500 });
  }

  // The child waits less than this for the lock, so it was stuck on something else, and the tracker may or may not be written.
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
    // As above, stderr is only logged.
    if (!parsed && stderr.trim()) {
      console.error(`/api/status: set-status.mjs exited ${code} without JSON: ${stderr.trim()}`);
    }
    const error = clientErrorMessage(parsed);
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
  const [was, now] = [parsed.oldStatus, parsed.newStatus].map((state) => ENDED.test(canonicalizeStatus(String(state)) ?? ""));
  if (was !== now && now === Boolean(canon)) await forgetWhy(row);
  if (canon === "Rejected" || (!canon && was !== now)) await settleNo(row, canon === "Rejected");
  // `parsed` stays out of the answer: on a failed follow-up seed it carries an absolute path.
  const signing = [canon, expect].some((state) => state && canonicalizeStatus(state) === "Hired");
  return Response.json({
    ok: true,
    status: canon ?? parsed.newStatus,
    // Whether the search rests now. It is answered only once what was running has ended.
    ...(signing && { rests: await followSigning(row) }),
  });
}
