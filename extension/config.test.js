const test = require("node:test");
const assert = require("node:assert");
const { wakeUrl } = require("./config.js");

test("wakeUrl maps wss/ws relay URLs to their https/http root", () => {
  assert.equal(wakeUrl("wss://watchtogether-bj50.onrender.com"), "https://watchtogether-bj50.onrender.com/");
  assert.equal(wakeUrl("ws://localhost:8787"), "http://localhost:8787/");
  assert.equal(wakeUrl("wss://example.com/some/path?x=1"), "https://example.com/");
});

test("wakeUrl returns null for anything that isn't a ws(s) URL", () => {
  for (const bad of ["", "not a url", "https://example.com", "ftp://x", null, undefined]) {
    assert.equal(wakeUrl(bad), null, String(bad));
  }
});
