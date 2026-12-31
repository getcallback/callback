// src/proxy.ts is the Host and Origin gate in front of every route. This sends raw HTTP to the built app: origin-guard.test.mjs
// would still pass when Next.js no longer runs the gate at all. It uses no browser, but tests/browser-suites.mjs is what
// starts the built app.
//
// Run it with `npm run build`, then `npm run test:browser proxy-gate`; or start the built server on made-up data
// (node tests/fixtures/blank.mjs) and PROXY_GATE_TEST_URL=http://127.0.0.1:3000 node --test this-file.mjs.
import assert from "node:assert/strict";
import { existsSync, renameSync } from "node:fs";
import http from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { liveServerSkip } from "../helpers/live-server.mjs";
import { FOLDER_HEADER, markOf } from "../../src/lib/whose.mjs";

const url = process.env.PROXY_GATE_TEST_URL;

// /api/work and /api/status start or write something when the gate lets a request through. With an empty body they answer
// 400 instead.
const ROUTES = [
  { method: "GET", path: "/api/companies" },
  { method: "GET", path: "/api/work" },
  { method: "POST", path: "/api/work" },
  { method: "POST", path: "/api/status" },
  { method: "GET", path: "/jobs" },
  { method: "GET", path: "/favicon.ico" },
  { method: "GET", path: "/update/a-name-nobody-was-given" }, // the way back from an update is open to who knows its name
];

// Not fetch(): it picks its own Host and Sec-Fetch-Site.
function send(base, { method, path }, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: base.hostname, port: base.port, method, path, headers: { ...headers, "Content-Length": "0" }, timeout: 30_000 },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`${method} ${path} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

// The refusal is the proxy's own JSON, so a 403 of a route cannot stand in for the gate.
function assertRefused(res, reason, where) {
  assert.equal(res.status, 403, `${where}: status`);
  assert.match(JSON.parse(res.body).error, reason, `${where}: refusal reason`);
  assert.equal(res.headers[FOLDER_HEADER], undefined, `${where}: only our own learns which copy this is`);
}

test("the built app's proxy refuses cross-site and foreign-Host requests and lets its own through", { skip: liveServerSkip("PROXY_GATE_TEST_URL"), timeout: 180_000 }, async () => {
  const base = new URL(url);
  assert.ok(["localhost", "127.0.0.1"].includes(base.hostname), `loopback server, got ${base.hostname}`);
  const self = `http://${base.host}`;
  const evil = "https://evil.example";

  for (const route of ROUTES) {
    const where = `${route.method} ${route.path}`;

    assertRefused(
      await send(base, route, { Host: base.host, "Sec-Fetch-Site": "cross-site", Origin: evil }),
      /Sec-Fetch-Site: cross-site/,
      `${where} cross-site`,
    );

    // An older browser, without Fetch Metadata.
    assertRefused(
      await send(base, route, { Host: base.host, Origin: evil }),
      /Origin does not match Host/,
      `${where} foreign Origin`,
    );

    // DNS rebinding: to the browser this is same-origin, and only the Host header gives it away.
    const rebound = `evil.example:${base.port}`;
    assertRefused(
      await send(base, route, { Host: rebound, "Sec-Fetch-Site": "same-origin", Origin: `http://${rebound}` }),
      /host is not allowed/,
      `${where} foreign Host`,
    );
  }

  // The app's own traffic gets through, so this is not a server that refuses everything.
  for (const route of ROUTES.filter((r) => r.method === "GET")) {
    const res = await send(base, route, { Host: base.host, "Sec-Fetch-Site": "same-origin", Origin: self });
    assert.notEqual(res.status, 403, `${route.method} ${route.path} same-origin: ${res.body.slice(0, 200)}`);
    assert.ok(res.status < 500, `${route.method} ${route.path} same-origin answered ${res.status}`);
    assert.equal(res.headers[FOLDER_HEADER], markOf(fileURLToPath(new URL("../../../", import.meta.url))), `${route.path}: says which copy this is`);
  }
});

test("while their folder is gone every page says so, nothing is saved, and no new folder takes its place", { skip: process.platform === "win32" || liveServerSkip("PROXY_GATE_TEST_URL", "PROXY_GATE_TEST_ROOT"), timeout: 60_000 }, async (t) => {
  const [base, root] = [new URL(url), process.env.PROXY_GATE_TEST_ROOT];
  const own = { Host: base.host, "Sec-Fetch-Site": "same-origin", Origin: `http://${base.host}` };
  renameSync(root, `${root}.away`);
  t.after(() => renameSync(`${root}.away`, root));
  const page = await send(base, { method: "GET", path: "/applications" }, own);
  assert.match(page.body, /Your files are not here[^]*connect that disk/);
  const saved = await send(base, { method: "POST", path: "/api/you/note" }, own);
  assert.equal(saved.status, 507);
  assert.match(JSON.parse(saved.body).error, /I cannot find that folder/);
  assert.equal(existsSync(root), false);
});
