import fs from "node:fs";
import path from "node:path";
import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { atomicWrite } from "@/lib/core/safe-write";
import { parseFollowupId } from "@/lib/followup-id.mjs";
import { followupsLogPath, withFollowupsWrite, followupsWriteError } from "@/lib/followups-server";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS = ["Email", "LinkedIn", "Phone", "Other"];

/** One cell: a line break or a bar in it would break the table. What they wrote in `notes` is never cut. */
function cell(v: unknown, max?: number): string {
  const s = String(v ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "/")
    .trim();
  return max ? s.slice(0, max) : s;
}

const TABLE_HEADER = "| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n";

/** What they promised is kept by the message that has it, and owed again when they take that message back. The line in the log stands whatever comes of this. `n`: the application. */
async function keepPromises(n: unknown, line: number, message: unknown) {
  if (typeof n !== "string" || !/^\d{1,6}$/.test(n)) return;
  try {
    (await agent<{ wentOut(n: string, line: number, at: string | null, root: string): void }>("reply")).wentOut(n, line, typeof message === "string" ? message : null, callbackRoot());
  } catch (err) {
    console.error("What they promised was not marked:", err);
  }
}

// One row more in data/follow-ups.md, in the columns that engine/followup-cadence.mjs reads.
export async function POST(req: Request) {
  const body = await readJsonObject<{
    appNum?: string | number;
    company?: string;
    role?: string;
    channel?: string;
    notes?: string;
    n?: string;
    message?: string;
  }>(req);
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });

  const appNum = parseFollowupId(body.appNum);
  if (appNum === null) {
    return Response.json({ error: "appNum (application #) required" }, { status: 400 });
  }
  const company = cell(body.company, 80);
  if (!company) return Response.json({ error: "company required" }, { status: 400 });

  // Anything but a string would throw in .trim() and answer 500.
  if (body.channel != null && typeof body.channel !== "string") {
    return Response.json({ error: "channel must be a string" }, { status: 400 });
  }
  const rawChannel = (body.channel ?? "Other").trim();
  const channel = CHANNELS.find((c) => c.toLowerCase() === rawChannel.toLowerCase());
  if (!channel) {
    return Response.json({ error: `channel must be one of: ${CHANNELS.join(", ")}` }, { status: 400 });
  }
  const role = cell(body.role, 80);
  const notes = cell(body.notes);

  const file = followupsLogPath();
  try {
    const num = await withFollowupsWrite(file, () => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      let existing = "";
      if (fs.existsSync(file)) existing = fs.readFileSync(file, "utf8");
      else fs.writeFileSync(file, "# Follow-ups\n\n", "utf8");

      // A line written as a bullet has no number.
      let maxNum = 0;
      let hasHeader = false;
      for (const line of existing.split("\n")) {
        if (!line.startsWith("|")) continue;
        const first = line.split("|")[1]?.trim() ?? "";
        // A file can say "#" where this writes "num".
        if (/^(num|#)$/i.test(first)) hasHeader = true;
        const n = Number.parseInt(first, 10);
        if (Number.isInteger(n) && n > maxNum) maxNum = n;
      }
      const num = maxNum + 1;

      let out = "";
      // Without this the row would stand on the last line of a file that does not end in a line break.
      if (existing && !existing.endsWith("\n")) out += "\n";
      if (!hasHeader) out += TABLE_HEADER;
      out += `| ${num} | ${appNum} | ${new Date().toLocaleDateString("en-CA")} | ${company} | ${role} | ${channel} |  | ${notes} |\n`;
      fs.appendFileSync(file, out, "utf8");
      return num;
    });
    if (body.message) await keepPromises(body.n, num, body.message);
    return Response.json({ ok: true, num });
  } catch (e) {
    return followupsWriteError(e, "write failed");
  }
}

// Takes one row out again and leaves every other byte as it is. A bullet has no number, so it stays.
export async function DELETE(req: Request) {
  const body = await readJsonObject<{ num?: string | number; n?: string }>(req);
  if (!body) return Response.json({ error: "bad json" }, { status: 400 });
  const num = parseFollowupId(body.num);
  if (num === null) return Response.json({ error: "num required" }, { status: 400 });

  const file = followupsLogPath();
  if (!fs.existsSync(file)) return Response.json({ error: "no follow-up log" }, { status: 404 });
  try {
    const done = await withFollowupsWrite(file, () => {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      const idx = lines.findIndex((line) => new RegExp(`^\\|\\s*0*${num}\\s*\\|`).test(line));
      if (idx < 0) return Response.json({ error: `follow-up #${num} not found` }, { status: 404 });
      lines.splice(idx, 1);
      atomicWrite(file, lines.join("\n"));
      return Response.json({ ok: true, num });
    });
    if (done.ok) await keepPromises(body.n, num, null);
    return done;
  } catch (e) {
    return followupsWriteError(e, "delete failed");
  }
}