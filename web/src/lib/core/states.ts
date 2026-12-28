import fs from "node:fs";
import path from "node:path";
import { loadYaml } from "@/lib/core/yaml-document.mjs";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";

/**
 * The statuses an application can have, read from templates/states.yml. When that file cannot be read, CANONICAL_STATES
 * stands in, without aliases. tests/web-core-formats.test.mjs compares the two.
 */
type CanonicalState = {
  id: string;
  label: string;
  aliases: string[];
};

const CANONICAL_STATES = [
  "Evaluated",
  "Speculative",
  "Applied",
  "Responded",
  "Assessment",
  "Interview",
  "Offer",
  "Hired",
  "Rejected",
  "Discarded",
  "SKIP",
];

const FALLBACK: CanonicalState[] = CANONICAL_STATES.map((label) => ({
  id: label.toLowerCase(),
  label,
  aliases: [],
}));

/** By states.yml path, and good while its mtime and size are the same: an update can change it while the app runs. A failure
 *  is NEVER cached, so FALLBACK stands in for that call only. */
const statesCache = new Map<string, { mtimeMs: number; size: number; states: CanonicalState[] }>();

function readCanonicalStates(): CanonicalState[] {
  const file = path.join(resolveCodeRoot(process.cwd(), process.env), "templates", "states.yml");
  try {
    const { mtimeMs, size } = fs.statSync(file);
    const cached = statesCache.get(file);
    if (cached && cached.mtimeMs === mtimeMs && cached.size === size) return cached.states;
    const raw = fs.readFileSync(file, "utf8");
    const doc = loadYaml(raw) as { states?: unknown };
    const list = Array.isArray(doc?.states) ? doc.states : null;
    if (list && list.length) {
      const parsed: CanonicalState[] = [];
      for (const s of list as Record<string, unknown>[]) {
        if (!s || typeof s.label !== "string") continue;
        parsed.push({
          id: typeof s.id === "string" ? s.id : s.label.toLowerCase(),
          label: s.label,
          aliases: Array.isArray(s.aliases) ? s.aliases.filter((a): a is string => typeof a === "string") : [],
        });
      }
      if (parsed.length) {
        statesCache.set(file, { mtimeMs, size, states: parsed });
        return parsed;
      }
    }
    // Readable but not usable: drop the old entry, so a repaired file is picked up on the next request.
    statesCache.delete(file);
  } catch {
    /* not readable: fall back for this call */
  }
  return FALLBACK;
}

/**
 * Fold a raw status as the core's foldStatusInput does (tracker-utils.mjs). JS lowercases the Turkish `İ` to `i` + U+0307,
 * so without the strip "TEKLİF" would miss every alias. Never NFD here: it would also take the dot off ż, ė and ġ, and
 * Żubr would become Zubr.
 */
function foldStatusInput(input: string): string {
  return String(input ?? "")
    .replace(/\*\*/g, "")
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    .replace(/̇/gu, "");
}

/** The canonical label of a raw status (label, id or alias, in any case), or null. */
export function canonicalizeStatus(raw: string): string | null {
  const q = foldStatusInput(raw);
  if (!q) return null;
  for (const s of readCanonicalStates()) {
    if (foldStatusInput(s.label) === q || foldStatusInput(s.id) === q || s.aliases.some((a) => foldStatusInput(a) === q)) {
      return s.label;
    }
  }
  return null;
}
