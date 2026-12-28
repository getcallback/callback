import assert from "node:assert/strict";
import { test } from "node:test";
import { stay } from "../../src/lib/stay.mjs";

test("a link pressed after Callback has stopped leaves the page as it is", async () => {
  let up = true;
  const did = [];
  const see = stay({ origin: "http://127.0.0.1:3000", answers: async () => { if (!up) throw new Error("nobody answers"); }, gone: () => did.push("gone"), go: (url) => { did.push(url); press({ url }); } });
  const press = ({ url = "http://127.0.0.1:3000/jobs", ...more } = {}) => {
    let kept = false;
    see({ cancelable: true, navigationType: "push", hashChange: false, formData: null, destination: { url, sameDocument: false }, preventDefault: () => { kept = true; }, ...more });
    return kept;
  };
  const after = async (kept) => { await new Promise(setImmediate); return [kept, did.splice(0)]; };
  assert.deepEqual(await after(press()), [true, ["http://127.0.0.1:3000/jobs"]], "the app answered, so it loads, and is not held a second time");
  up = false;
  assert.deepEqual(await after(press()), [true, ["gone"]]);
  assert.deepEqual(await after(press()), [true, ["gone"]], "and the next one too");
  for (const more of [{ destination: { url: "http://127.0.0.1:3000/jobs", sameDocument: true } }, { url: "https://example.com/" }, { hashChange: true }, { navigationType: "reload" }, { navigationType: "traverse" }, { formData: {} }, { cancelable: false }]) assert.deepEqual(await after(press(more)), [false, []], JSON.stringify(more));
});
