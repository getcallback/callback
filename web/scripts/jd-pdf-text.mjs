// Reads a PDF for jd-extract.mjs in a process of its own, which can be stopped in the middle of a hostile file.
// The PDF comes in on stdin, and one line of JSON goes out: { ok: true, text } or { ok: false, error }.

import { readPdf } from "../src/lib/jd-extract.mjs";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const result = await readPdf(new Uint8Array(Buffer.concat(chunks)));
// Exit once the answer is out: nothing pdf.js left behind keeps this alive.
process.stdout.write(JSON.stringify(result), () => process.exit(0));
