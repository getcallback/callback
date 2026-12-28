import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { runCoreCli } from "@/lib/core-cli";
import { readJsonObject } from "@/lib/json-body";
import { companiesModule, findCompany, openSystems, readDesk, refusesSoftware } from "../load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Discovery = { metadata: { duplicatesSkipped: number; written: boolean; blacklistedSkipped: number }; resolved: { careers_url: string; jobCount: number }[] };

/**
 * Find the company's job board and, with `write`, add it to the boards every scan checks. The first
 * call only looks: a board is found by name, so the user confirms it belongs to the right company.
 */
export async function POST(req: Request) {
  const body = await readJsonObject<{ company?: unknown; write?: unknown }>(req);
  const name = typeof body?.company === "string" ? body.company.trim().slice(0, 200) : "";
  const { boardHint, companyKey } = await companiesModule();
  if (!companyKey(name)) return NextResponse.json({ error: "Say which company to watch." }, { status: 400 });
  const company = await findCompany((await readDesk()).companies, name);
  const refuses = await refusesSoftware(company.url);
  if (refuses) return NextResponse.json({ error: `${company.name} posts its jobs on ${refuses}, which does not let software in, so I cannot watch it. Look there yourself.` }, { status: 409 });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "callback-watch-"));
  try {
    // JSON is YAML, so a name with quotes or colons in it needs no escaping of its own.
    const file = path.join(dir, "companies.yml");
    fs.writeFileSync(file, JSON.stringify({ companies: [{ name: company.name, ...(company.website ? { website: company.website } : {}), ...boardHint(company.url) }] }));
    const { code, stdout, stderr, timedOut } = await runCoreCli("discover-ats", ["--in", file, "--vendors", await openSystems(), ...(body?.write === true ? ["--write"] : [])]);
    if (code !== 0) {
      console.error(`/api/companies/watch: discover-ats.mjs exited ${code}: ${stderr.trim()}`);
      return NextResponse.json({ error: timedOut ? "The job boards took too long to answer. Try again." : "I could not check the job boards. Try again." }, { status: 502 });
    }
    const { metadata, resolved } = JSON.parse(stdout) as Discovery;
    if (metadata.blacklistedSkipped) return NextResponse.json({ error: "You asked me to avoid this company, so I do not watch it." }, { status: 409 });
    if (body?.write === true && !metadata.written && !metadata.duplicatesSkipped) return NextResponse.json({ error: "I found its job board but could not save it to your watch list. Try again." }, { status: 500 });
    return NextResponse.json({ board: resolved[0] ? { url: resolved[0].careers_url, jobs: resolved[0].jobCount } : null, watched: metadata.written || metadata.duplicatesSkipped > 0 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
