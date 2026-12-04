const test = require("node:test");
const assert = require("node:assert/strict");
const { isAllowedContext, hostAllowed, normalizeHost, siteForUrl, ALWAYS_ON, pickVideo, watch } = require("./video-finder.js");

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

test("isAllowedContext top-frame hostnames", () => {
  assert.equal(isAllowedContext({ hostname: "cinejoy.pk" }), true);
  assert.equal(isAllowedContext({ hostname: "www.cinejoy.pk" }), true);
  assert.equal(isAllowedContext({ hostname: "localhost" }), true);
  assert.equal(isAllowedContext({ hostname: "evilcinejoy.pk" }), false);
  assert.equal(isAllowedContext({ hostname: "example.com" }), false);
  assert.equal(isAllowedContext({ hostname: "cinejoy.pk.evil.com" }), false);
});
test("isAllowedContext iframe via ancestorOrigins (last = top)", () => {
  assert.equal(isAllowedContext({ hostname: "player.example", ancestorOrigins: ["https://cinejoy.pk"] }), true);
  assert.equal(isAllowedContext({ hostname: "player.example", ancestorOrigins: ["https://x.com", "https://www.cinejoy.pk"] }), true);
  assert.equal(isAllowedContext({ hostname: "player.example", ancestorOrigins: ["https://cinejoy.pk", "https://evil.com"] }), false);
  assert.equal(isAllowedContext({ hostname: "player.example", ancestorOrigins: ["https://evilcinejoy.pk"] }), false);
  assert.equal(isAllowedContext({ hostname: "player.example", ancestorOrigins: [] }), false);
});
test("isAllowedContext honors user sites", () => {
  const loc = { hostname: "player.cdn", ancestorOrigins: ["https://www.example.to"] };
  assert.equal(isAllowedContext(loc, ["example.to"]), true);
  assert.equal(isAllowedContext(loc), false);
});
test("hostAllowed with user sites", () => {
  assert.equal(hostAllowed("www.Example.to", ["example.to"]), true);
  assert.equal(hostAllowed("cdn.example.to", ["example.to"]), true);
  assert.equal(hostAllowed("example.to.evil.net", ["example.to"]), false);
  assert.equal(hostAllowed("badexample.to", ["example.to"]), false);
  assert.equal(hostAllowed("example.to", []), false);
});
test("normalizeHost", () => {
  assert.equal(normalizeHost("WWW.Site.com"), "site.com");
});
test("siteForUrl", () => {
  assert.equal(siteForUrl("https://www.Site.com/watch/1"), "site.com");
  assert.equal(siteForUrl("chrome://extensions"), null);
  assert.equal(siteForUrl("chrome-extension://abc/popup.html"), null);
  assert.equal(siteForUrl("not a url"), null);
});
test("ALWAYS_ON", () => {
  assert.equal(ALWAYS_ON("www.cinejoy.pk"), true);
  assert.equal(ALWAYS_ON("site.com"), false);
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
