import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../helpers/web-ts-alias-loader.mjs";

test("a drawn logo keeps its dark letters on the white tile, in the dark too", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "callback-logo-"));
  const had = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (had === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = had; rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, "data", "logos"), { recursive: true });
  writeFileSync(join(root, "data", "logos", "brindle.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><style>path{fill:#000}@media (prefers-color-scheme: dark){path{fill:#fff}}</style><path d="M0 0h9v9z"/></svg>');
  const { GET } = await import("@/app/api/logo/[file]/route.ts");
  const res = await GET(new Request("http://127.0.0.1/api/logo/brindle.svg"), { params: Promise.resolve({ file: "brindle.svg" }) });
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
  const svg = await res.text();
  assert.match(svg, /fill:#000/);
  assert.doesNotMatch(svg, /prefers-color-scheme/);
});
