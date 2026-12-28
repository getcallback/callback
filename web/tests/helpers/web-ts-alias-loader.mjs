// Lets `node --test` follow the "@/…" imports of web/src (the `paths` of web/tsconfig.json), which only the Next build knows.
//
// Import this first, THEN the aliased module with a dynamic import. A static one would be resolved before the hook is there:
//
//   import "../helpers/web-ts-alias-loader.mjs";
//   const { thing } = await import("../../src/lib/thing.ts");
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";

// register() imports THIS file again on the hooks thread, which has its own globalThis, so it registers once more there.
// That does no harm.
if (!globalThis.__callbackWebAliasRegistered) {
  globalThis.__callbackWebAliasRegistered = true;
  register(import.meta.url, import.meta.url);
}

// From this file and not the cwd: the tests run from web/ and from the repo root.
const WEB_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const HAS_EXT = /\.(m?[jt]sx?|json)$/i;

function extensionlessCandidates(base) {
  return [
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mjs`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
    path.join(base, "index.mjs"),
  ];
}

export async function resolve(specifier, context, nextResolve) {
  // Two names that only the Next build knows. The second one is empty on a server.
  if (specifier === "next/server") return nextResolve("next/server.js", context);
  if (specifier === "server-only") return nextResolve("next/dist/compiled/server-only/empty.js", context);
  // "./portals" without an extension is as unknown to Node as the alias. Only from inside web/src.
  if (/^\.\.?\//.test(specifier) && !HAS_EXT.test(specifier) && context.parentURL?.startsWith("file:")) {
    const from = path.dirname(fileURLToPath(context.parentURL));
    if (from.startsWith(WEB_SRC)) {
      const hit = extensionlessCandidates(path.resolve(from, specifier)).find((c) => existsSync(c));
      if (hit) return nextResolve(pathToFileURL(hit).href, context);
    }
  }
  if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
  const base = path.join(WEB_SRC, specifier.slice(2));
  const candidates = HAS_EXT.test(specifier) ? [base] : extensionlessCandidates(base);
  // On a miss, the FIRST candidate: Node then names the file that is absent, not a package "@/lib".
  const hit = candidates.find((c) => existsSync(c)) ?? candidates[0];
  return nextResolve(pathToFileURL(hit).href, context);
}
