import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";
import { IN_FRONT } from "../../src/lib/in-front.ts";

// React and the router stand still here: only the asking is looked at.
register(`data:text/javascript,${encodeURIComponent(`
  const stubs = { react: "export const useEffect = () => {}, useSyncExternalStore = (subscribe, read) => { globalThis.leave = subscribe(() => {}); return read(); };", "@/lib/use-router": "export const useRouter = () => ({});", "@/components/shell/use-account": "export const askWho = () => {};" };
  export const resolve = (specifier, context, next) => (stubs[specifier] ? { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true } : next(specifier, context));
`)}`, import.meta.url);

test("a page behind others does not ask what I am doing, and asks at once when they are back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  let inFront = true;
  const said = [];
  const page = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => inFront });
  globalThis.document = page;
  t.mock.method(globalThis, "fetch", async (_url, { headers }) => { asked += 1; said.push(IN_FRONT in headers); return Response.json({ work: [], blocked: null }); });
  t.after(() => { delete globalThis.document; });
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise(setImmediate); };
  const after = async (ms) => { t.mock.timers.tick(ms); await settle(); return asked; };
  const turn = async (to) => { page.visibilityState = to; page.dispatchEvent(new Event("visibilitychange")); await settle(); return asked; };
  const { useWork } = await import("../../src/components/job-list/use-work.ts");
  useWork();
  await settle();
  assert.equal(await after(15_000), 2);
  inFront = false; // it is still on the screen, and they are in another window
  await turn("hidden");
  for (let minute = 0; minute < 10; minute += 1) assert.equal(await after(60_000), 2);
  assert.equal(await turn("visible"), 3);
  assert.equal(await after(15_000), 4, "and goes on from there");
  assert.deepEqual(said, [true, true, false, false], "and it says whether they have it in front of them, for the alerts");
  globalThis.leave();
  assert.equal(await turn("hidden") + await turn("visible"), 8, "a page that is left asks no more");
});

test("what was read ahead while I worked on it is asked for anew once I am done", async (t) => {
  globalThis.document = { hasFocus: () => false };
  t.after(() => { delete globalThis.document; });
  let status = "running";
  t.mock.method(globalThis, "fetch", async (url) => Response.json(url === "/api/work" ? { work: [{ id: "1", kind: "research", subject: "Acme", status }], blocked: null } : { status }));
  const [{ refresh }, { read, readAhead }] = await Promise.all([import("../../src/components/job-list/use-work.ts"), import("../../src/lib/ahead.ts")]);
  await refresh();
  readAhead("/acme");
  await refresh();
  status = "done";
  await refresh();
  assert.deepEqual(await read("/acme"), { status: "done" });
});
