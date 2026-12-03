const test = require("node:test");
const assert = require("node:assert");
const { elect } = require("./frames.js");

const f = (frameId, duration, area) => ({ frameId, duration, area });

test("first hello wins when nothing elected", () => {
  const r = elect(null, f(1, 10, 100));
  assert.equal(r.won, true);
  assert.equal(r.elected.frameId, 1);
  assert.equal(r.demoted, null);
});
test("longer duration displaces and demotes", () => {
  const r = elect(f(1, 10, 900), f(2, 300, 10));
  assert.equal(r.won, true);
  assert.equal(r.elected.frameId, 2);
  assert.equal(r.demoted, 1);
});
test("equal duration: larger area wins", () => {
  assert.equal(elect(f(1, 300, 100), f(2, 300, 200)).elected.frameId, 2);
  assert.equal(elect(f(1, 300, 200), f(2, 300, 100)).won, false);
});
test("worse hello does not displace", () => {
  const r = elect(f(1, 300, 100), f(2, 10, 9999));
  assert.equal(r.won, false);
  assert.equal(r.elected.frameId, 1);
  assert.equal(r.demoted, null);
});
test("finite duration beats unknown", () => {
  assert.equal(elect(f(1, NaN, 9999), f(2, 5, 1)).elected.frameId, 2);
});
test("same frame re-hello updates its entry", () => {
  const r = elect(f(1, 300, 100), f(1, 10, 50));
  assert.equal(r.won, true);
  assert.equal(r.elected.duration, 10);
});
test("cleared election accepts next hello", () => {
  assert.equal(elect(null, f(3, 1, 1)).elected.frameId, 3);
});
