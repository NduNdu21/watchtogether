const test = require("node:test");
const assert = require("node:assert/strict");
const { isCinejoyContext, pickVideo, watch } = require("./video-finder.js");

const v = (duration, w = 0, h = 0) => ({ duration, clientWidth: w, clientHeight: h });

test("pickVideo picks the movie over a short ad", () => {
  const ad = v(15, 1920, 1080);
  const movie = v(5400, 640, 360);
  assert.equal(pickVideo([ad, movie]), movie);
  assert.equal(pickVideo([movie, ad]), movie);
});
test("pickVideo ignores NaN and Infinity when a finite one exists", () => {
  const a = v(NaN, 999, 999), b = v(Infinity, 999, 999), c = v(30, 1, 1);
  assert.equal(pickVideo([a, b, c]), c);
});
test("pickVideo falls back to non-finite when nothing else", () => {
  const a = v(NaN, 10, 10);
  assert.equal(pickVideo([a]), a);
});
test("pickVideo ties go to the largest area", () => {
  const small = v(100, 10, 10), big = v(100, 20, 20);
  assert.equal(pickVideo([small, big]), big);
});
test("pickVideo returns null for empty", () => {
  assert.equal(pickVideo([]), null);
});

test("isCinejoyContext top-frame hostnames", () => {
  assert.equal(isCinejoyContext({ hostname: "cinejoy.pk" }), true);
  assert.equal(isCinejoyContext({ hostname: "www.cinejoy.pk" }), true);
  assert.equal(isCinejoyContext({ hostname: "localhost" }), true);
  assert.equal(isCinejoyContext({ hostname: "evilcinejoy.pk" }), false);
  assert.equal(isCinejoyContext({ hostname: "example.com" }), false);
  assert.equal(isCinejoyContext({ hostname: "cinejoy.pk.evil.com" }), false);
});
test("isCinejoyContext iframe via ancestorOrigins (last = top)", () => {
  assert.equal(isCinejoyContext({ hostname: "player.example", ancestorOrigins: ["https://cinejoy.pk"] }), true);
  assert.equal(isCinejoyContext({ hostname: "player.example", ancestorOrigins: ["https://x.com", "https://www.cinejoy.pk"] }), true);
  assert.equal(isCinejoyContext({ hostname: "player.example", ancestorOrigins: ["https://cinejoy.pk", "https://evil.com"] }), false);
  assert.equal(isCinejoyContext({ hostname: "player.example", ancestorOrigins: ["https://evilcinejoy.pk"] }), false);
  assert.equal(isCinejoyContext({ hostname: "player.example", ancestorOrigins: [] }), false);
});
test("watch calls onVideo on change and stop() detaches", () => {
  let observerCb, disconnected = false;
  const vid = { duration: 100, clientWidth: 1, clientHeight: 1, addEventListener() {}, removeEventListener() {} };
  let list = [];
  const doc = { querySelectorAll: () => list, documentElement: {} };
  global.MutationObserver = class { constructor(cb) { observerCb = cb; } observe() {} disconnect() { disconnected = true; } };
  const seen = [];
  const stop = watch(doc, (x) => seen.push(x));
  assert.deepEqual(seen, [null]);
  list = [vid]; observerCb();
  assert.deepEqual(seen, [null, vid]);
  observerCb();
  assert.equal(seen.length, 2);
  stop();
  assert.equal(disconnected, true);
  delete global.MutationObserver;
});
