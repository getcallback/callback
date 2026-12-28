import assert from "node:assert/strict";
import test from "node:test";
import { mailLink } from "../../src/lib/mail-link.mjs";

test("a message opens in their mail program with its lines apart, and every sign as they wrote it", () => {
  const link = mailLink({ to: "noor@example.com", subject: "Search & more", body: "Hi Noor,\n\nThank you.\r\nTara" });
  assert.ok(link.endsWith("&body=Hi%20Noor%2C%0D%0A%0D%0AThank%20you.%0D%0ATara"), link);
  const read = new URL(link);
  assert.deepEqual([decodeURIComponent(read.pathname), read.searchParams.get("subject"), read.searchParams.get("body")], ["noor@example.com", "Search & more", "Hi Noor,\r\n\r\nThank you.\r\nTara"]);
  assert.match(mailLink({ to: null, body: "Hi" }), /^mailto:\?subject=&body=Hi$/);
});
