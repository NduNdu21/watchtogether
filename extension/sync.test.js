const test = require("node:test");
const assert = require("node:assert/strict");
const { createSync, formatTime } = require("./sync.js");

function make() {
  const clock = { t: 1000 };
  const c = createSync({ now: () => clock.t });
  return { c, clock };
}

test("formatTime", () => {
  assert.equal(formatTime(3733), "1:02:13");
  assert.equal(formatTime(65), "0:01:05");
});

test("local pause is broadcast and makes us leader", () => {
  const { c } = make();
  assert.deepEqual(c.onLocal("pause", { time: 10 }), { kind: "pause", time: 10 });
  assert.equal(c.isLeader, true);
});

test("remote pause applies, toasts, follower; echo consumed once", () => {
  const { c } = make();
  assert.deepEqual(c.onRemote({ kind: "pause", time: 10 }, "Sam"), [
    { type: "pause", time: 10 },
    { type: "toast", text: "⏸ Sam paused at 0:00:10" },
  ]);
  assert.equal(c.isLeader, false);
  assert.equal(c.onLocal("pause", { time: 10 }), null);
  assert.notEqual(c.onLocal("pause", { time: 10 }), null);
});

test("echo expires after echoWindowMs", () => {
  const { c, clock } = make();
  c.onRemote({ kind: "pause", time: 10 }, "Sam");
  clock.t += 1000;
  assert.notEqual(c.onLocal("pause", { time: 10 }), null);
});

test("remote play toasts and echo suppressed", () => {
  const { c } = make();
  c.setPaused(true);
  assert.deepEqual(c.onRemote({ kind: "play", time: 5 }, "Sam"), [
    { type: "play", time: 5 },
    { type: "toast", text: "▶ Sam pressed play" },
  ]);
  assert.equal(c.onLocal("play", { time: 5 }), null);
});

test("remote seek applies, toasts, echo suppressed", () => {
  const { c } = make();
  const a = c.onRemote({ kind: "seek", time: 600, paused: false }, "Sam");
  assert.deepEqual(a[0], { type: "seek", time: 600 });
  assert.deepEqual(a[a.length - 1], { type: "toast", text: "⏩ Sam jumped to 0:10:00" });
  assert.equal(c.onLocal("seek", { time: 600, paused: false }), null);
});

test("simultaneous pause converges without further events", () => {
  const { c } = make();
  assert.deepEqual(c.onLocal("pause", { time: 10 }), { kind: "pause", time: 10 });
  c.setPaused(true);
  const a = c.onRemote({ kind: "pause", time: 10.3 }, "Sam");
  assert.deepEqual(a, [
    { type: "seek", time: 10.3 },
    { type: "toast", text: "⏸ Sam paused at 0:00:10" },
  ]);
  assert.equal(c.onLocal("seek", { time: 10.3, paused: true }), null);
});

test("drift: seek only at or beyond threshold, no toast", () => {
  const { c } = make();
  c.onRemote({ kind: "play", time: 90 }, "Sam"); // become synced follower
  c.setPaused(false);
  c.setLocalTime(97);
  assert.deepEqual(c.onRemote({ kind: "state", time: 100, paused: false }, "Sam"), [
    { type: "seek", time: 100 },
  ]);
  c.setLocalTime(99);
  assert.deepEqual(c.onRemote({ kind: "state", time: 100, paused: false }, "Sam"), []);
});

test("state with differing paused returns pause/play, no toast, echo registered", () => {
  const { c } = make();
  c.onRemote({ kind: "play", time: 50 }, "Sam");
  c.setPaused(false);
  c.setLocalTime(50);
  assert.deepEqual(c.onRemote({ kind: "state", time: 50, paused: true }, "Sam"), [
    { type: "pause", time: 50 },
  ]);
  assert.equal(c.onLocal("pause", { time: 50 }), null);
  c.setPaused(true);
  assert.deepEqual(c.onRemote({ kind: "state", time: 50, paused: false }, "Sam"), [
    { type: "play", time: 50 },
  ]);
});

test("leader ignores incoming state", () => {
  const { c } = make();
  c.onLocal("pause", { time: 10 });
  assert.deepEqual(c.onRemote({ kind: "state", time: 500, paused: false }, "Sam"), []);
});

test("heartbeat only from leader", () => {
  const { c } = make();
  c.setLocalTime(20);
  c.setPaused(false);
  c.onRemote({ kind: "pause", time: 10 }, "Sam");
  assert.equal(c.heartbeat({ time: 20, paused: false }), null);
  c.onLocal("play", { time: 20 });
  assert.deepEqual(c.heartbeat({ time: 21, paused: false }), {
    kind: "state", time: 21, paused: false,
  });
});

test("joinRequest", () => {
  const { c } = make();
  assert.deepEqual(c.joinRequest(), { kind: "request-state" });
});

test("late joiner catch-up", () => {
  const { c } = make();
  c.setLocalTime(300);
  c.setPaused(false);
  assert.deepEqual(c.onRemote({ kind: "request-state" }, "Sam"), [
    { type: "reply", event: { kind: "state", time: 300, paused: false } },
  ]);
  const fresh = make().c;
  assert.deepEqual(fresh.onRemote({ kind: "state", time: 300, paused: false }, "Sam"), [
    { type: "seek", time: 300 },
    { type: "play", time: 300 },
  ]);
  assert.equal(fresh.isLeader, false);
});

test("remote buffering pauses and waits; ready resumes if intended playing", () => {
  const { c } = make();
  c.setPaused(false);
  c.setLocalTime(42);
  c.onLocal("play", { time: 42 });
  assert.equal(c.isLeader, true);
  assert.deepEqual(c.onRemote({ kind: "buffering" }, "Sam"), [
    { type: "pause", time: 42 },
    { type: "toast", text: "Waiting for Sam to load…" },
  ]);
  assert.equal(c.isLeader, true);
  assert.equal(c.onLocal("pause", { time: 42 }), null);
  assert.deepEqual(c.onRemote({ kind: "ready" }, "Sam"), [{ type: "play", time: 42 }]);
});

test("ready does not resume when intended paused", () => {
  const { c } = make();
  c.setPaused(true);
  c.onLocal("pause", { time: 7 });
  c.setLocalTime(7);
  c.onRemote({ kind: "buffering" }, "Sam");
  assert.deepEqual(c.onRemote({ kind: "ready" }, "Sam"), []);
});

test("local buffering/ready do not change leader", () => {
  const { c } = make();
  assert.deepEqual(c.onLocal("buffering", { time: 1, paused: false }), { kind: "buffering" });
  assert.deepEqual(c.onLocal("ready", { time: 1, paused: false }), { kind: "ready" });
  assert.equal(c.isLeader, false);
  c.onLocal("pause", { time: 1 });
  c.onLocal("buffering", { time: 1, paused: true });
  assert.equal(c.isLeader, true);
});

test("heartbeat while peer is buffering reports intended state, not the buffering pause", () => {
  const { c } = make();
  c.setPaused(false);
  c.setLocalTime(42);
  c.onLocal("play", { time: 42 });
  c.onRemote({ kind: "buffering" }, "Sam");
  c.setPaused(true); // we paused ourselves while waiting
  assert.deepEqual(c.heartbeat({ time: 42, paused: true }), {
    kind: "state", time: 42, paused: false,
  });
  c.onRemote({ kind: "ready" }, "Sam");
  c.setPaused(false);
  assert.deepEqual(c.heartbeat({ time: 43, paused: false }), {
    kind: "state", time: 43, paused: false,
  });
});
