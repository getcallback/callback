// Greenhouse shows its select questions as react-select comboboxes, whose options are not in the page. Its public schema has
// them, and each question's `name` there equals the DOM element id.

import { pathToFileURL } from "node:url";
import { rootScript } from "@/lib/callback";

type GhField = { label: string; type: string; required: boolean; options: string[] };

/** A Greenhouse job-board URL as {token, jobId}, else null. */
export function parseGreenhouse(url: string): { token: string; jobId: string } | null {
  try {
    const u = new URL(url);
    if (!/(^|\.)greenhouse\.io$/i.test(u.hostname)) return null;
    // .../{token}/jobs/{id}
    const m = u.pathname.match(/\/([^/]+)\/jobs\/(\d+)/);
    if (m) return { token: m[1], jobId: m[2] };
    // embed form: boards.greenhouse.io/embed/job_app?for={token}&token={id}
    const forToken = u.searchParams.get("for");
    const jobId = u.searchParams.get("token");
    if (forToken && jobId) return { token: forToken, jobId };
    return null;
  } catch {
    return null;
  }
}

const GH_TYPE: Record<string, GhField["type"]> = {
  input_text: "text",
  textarea: "textarea",
  input_file: "file",
  multi_value_single_select: "select",
  multi_value_multi_select: "select",
  multi_select: "select",
  single_select: "select",
  boolean: "radio",
};

/** The public question schema, by BOTH the field `name` (the DOM id, "question_123") and the label in lower case. Null on any
 *  failure: the extraction from the page then stands. */
export async function fetchGreenhouseSchema(token: string, jobId: string): Promise<Map<string, GhField> | null> {
  try {
    const { DEFAULT_USER_AGENT } = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(rootScript("engine/user-agent")).href)) as { DEFAULT_USER_AGENT: string };
    const r = await fetch(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs/${encodeURIComponent(jobId)}?questions=true`, {
      headers: { Accept: "application/json", "User-Agent": DEFAULT_USER_AGENT },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { questions?: Array<{ label?: string; required?: boolean; fields?: Array<{ name?: string; type?: string; values?: Array<{ label?: string }> }> }> };
    const map = new Map<string, GhField>();
    for (const q of data.questions ?? []) {
      const label = (q.label ?? "").replace(/\s*\*+\s*$/, "").trim();
      for (const f of q.fields ?? []) {
        if (!f.name) continue;
        const gf: GhField = {
          label,
          type: GH_TYPE[f.type ?? ""] ?? "text",
          required: !!q.required,
          options: (f.values ?? []).map((v) => (v.label ?? "").trim()).filter(Boolean),
        };
        map.set(f.name, gf);
        if (label) map.set(`label:${label.toLowerCase()}`, gf);
      }
    }
    return map.size ? map : null;
  } catch {
    return null;
  }
}
