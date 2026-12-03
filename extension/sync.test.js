const test = require("node:test");
const assert = require("node:assert/strict");
const { createSync, formatTime } = require("./sync.js");

// onLocal user actions also carry causality fields (seq/ack); most tests don't care about them.
const bare = (e) => { if (!e) return e; const { seq, ack, ...rest } = e; return rest; };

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
  assert.deepEqual(bare(c.onLocal("pause", { time: 10 })), { kind: "pause", time: 10 });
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
  assert.deepEqual(bare(c.onLocal("pause", { time: 10 })), { kind: "pause", time: 10 });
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

// ---------- final-review fixes ----------
function makeWith(opts) {
  const clock = { t: 1000 };
  const c = createSync({ now: () => clock.t, ...opts });
  return { c, clock };
}

test("#1 leader stops heartbeating while it is buffering, resumes after ready", () => {
  const { c } = make();
  c.onLocal("play", { time: 42 });
  assert.notEqual(c.heartbeat({ time: 42, paused: false }), null);
  c.onLocal("buffering", { time: 42, paused: false });
  assert.equal(c.heartbeat({ time: 42, paused: false }), null);
  c.onLocal("ready", { time: 42, paused: false });
  assert.deepEqual(c.heartbeat({ time: 43, paused: false }), { kind: "state", time: 43, paused: false });
});

test("#1 follower paused for a buffering peer does not resume from a state heartbeat", () => {
  const { c } = make();
  c.onRemote({ kind: "play", time: 40 }, "Sam");
  c.setPaused(false);
  c.setLocalTime(42);
  c.onRemote({ kind: "buffering" }, "Sam");
  c.setPaused(true);
  // stale/racing heartbeat from the stalled leader
  assert.deepEqual(c.onRemote({ kind: "state", time: 42.5, paused: false }, "Sam"), []);
  assert.deepEqual(c.onRemote({ kind: "ready" }, "Sam"), [{ type: "play", time: 42 }]);
});

test("#6 request-state reply reports intended state while peer is buffering, clears buffering and resumes", () => {
  const { c } = make();
  c.setPaused(false);
  c.setLocalTime(42);
  c.onLocal("play", { time: 42 });
  c.onRemote({ kind: "buffering" }, "Sam");
  c.setPaused(true); // paused for the buffering peer
  assert.deepEqual(c.onRemote({ kind: "request-state" }, "Sam"), [
    { type: "reply", event: { kind: "state", time: 42, paused: false } },
    { type: "play", time: 42 },
  ]);
  // buffering was cleared: a late ready does nothing
  assert.deepEqual(c.onRemote({ kind: "ready" }, "Sam"), []);
});

test("#6 request-state while peer buffering and intended paused: no resume", () => {
  const { c } = make();
  c.setPaused(true);
  c.setLocalTime(7);
  c.onLocal("pause", { time: 7 });
  c.onRemote({ kind: "buffering" }, "Sam");
  assert.deepEqual(c.onRemote({ kind: "request-state" }, "Sam"), [
    { type: "reply", event: { kind: "state", time: 7, paused: true } },
  ]);
});

test("#9 answering request-state makes us leader (so someone corrects drift)", () => {
  const { c } = make();
  c.setLocalTime(300);
  c.onRemote({ kind: "request-state" }, "Sam");
  assert.equal(c.isLeader, true);
  assert.deepEqual(c.heartbeat({ time: 301, paused: false }), { kind: "state", time: 301, paused: false });
});

test("#9 both answered each other's request-state: higher id yields to the lower id's reply", () => {
  const lo = makeWith({ selfId: "a" }).c;
  const hi = makeWith({ selfId: "b" }).c;
  lo.setLocalTime(10); hi.setLocalTime(50);
  const rLo = lo.onRemote({ kind: "request-state" }, "Hi", "b")[0].event;
  const rHi = hi.onRemote({ kind: "request-state" }, "Lo", "a")[0].event;
  assert.deepEqual(lo.onRemote(rHi, "Hi", "b"), []);
  assert.equal(lo.isLeader, true);
  const a = hi.onRemote(rLo, "Lo", "a");
  assert.deepEqual(a[0], { type: "seek", time: 10 });
  assert.equal(hi.isLeader, false);
});

test("#5 opposite-kind simultaneous press: lower id keeps its action and leadership, re-sends state", () => {
  const lo = makeWith({ selfId: "a" });
  const hi = makeWith({ selfId: "b" });
  lo.c.setPaused(false); hi.c.setPaused(false);
  lo.c.setLocalTime(10); hi.c.setLocalTime(10);
  const pauseEv = lo.c.onLocal("pause", { time: 10 });
  lo.c.setPaused(true);
  const seekEv = hi.c.onLocal("seek", { time: 60, paused: false });
  lo.clock.t += 300; hi.clock.t += 300;
  // lower id: ignores the remote action, keeps leading, tells the peer the room state
  assert.deepEqual(lo.c.onRemote(seekEv, "Hi", "b"), [
    { type: "reply", event: { kind: "state", time: 10, paused: true } },
  ]);
  assert.equal(lo.c.isLeader, true);
  // higher id: applies the lower id's action and follows
  const a = hi.c.onRemote(pauseEv, "Lo", "a");
  assert.equal(a[0].type, "pause");
  assert.equal(hi.c.isLeader, false);
  hi.c.setPaused(true);
  hi.c.setLocalTime(10);
  assert.deepEqual(hi.c.onRemote({ kind: "state", time: 10, paused: true }, "Lo", "a"), []);
});

test("#5 same-kind simultaneous press keeps exactly one leader", () => {
  const lo = makeWith({ selfId: "a" });
  const hi = makeWith({ selfId: "b" });
  const pLo = lo.c.onLocal("pause", { time: 10 });
  const pHi = hi.c.onLocal("pause", { time: 10.2 });
  lo.c.setPaused(true); hi.c.setPaused(true);
  lo.c.onRemote(pHi, "Hi", "b");
  hi.c.onRemote(pLo, "Lo", "a");
  assert.equal(lo.c.isLeader, true);
  assert.equal(hi.c.isLeader, false);
});

test("#5 remote action outside the simultaneity window is applied normally even by the lower id", () => {
  const lo = makeWith({ selfId: "a" });
  lo.c.onLocal("pause", { time: 10 });
  lo.c.setPaused(true);
  lo.clock.t += 1500;
  const a = lo.c.onRemote({ kind: "play", time: 10 }, "Hi", "b");
  assert.equal(a[0].type, "play");
  assert.equal(lo.c.isLeader, false);
});

test("#3 events carry rounded local duration when known", () => {
  const { c } = make();
  assert.deepEqual(bare(c.onLocal("pause", { time: 1 })), { kind: "pause", time: 1 });
  c.setDuration(5400.4);
  assert.deepEqual(bare(c.onLocal("play", { time: 1 })), { kind: "play", time: 1, duration: 5400 });
  assert.deepEqual(bare(c.onLocal("seek", { time: 2, paused: false })), { kind: "seek", time: 2, paused: false, duration: 5400 });
  assert.deepEqual(c.heartbeat({ time: 3, paused: false }), { kind: "state", time: 3, paused: false, duration: 5400 });
  assert.deepEqual(c.onRemote({ kind: "request-state" }, "Sam")[0].event.duration, 5400);
});

test("#3 events from a different video are ignored with a toast", () => {
  const { c } = make();
  c.setDuration(1500);
  c.setPaused(true);
  for (const ev of [
    { kind: "play", time: 900, duration: 1320 },
    { kind: "pause", time: 900, duration: 1320 },
    { kind: "seek", time: 900, paused: false, duration: 1320 },
  ]) {
    assert.deepEqual(c.onRemote(ev, "Sam"), [{ type: "toast", text: "Sam is on a different video" }], ev.kind);
  }
  assert.equal(c.isLeader, false);
  assert.deepEqual(make().c.onRemote({ kind: "buffering", duration: 1 }, "Sam").length, 2); // unknown local duration: still honoured
  c.setPaused(false);
  assert.deepEqual(c.onRemote({ kind: "buffering", duration: 1320 }, "Sam"), []);
});

test("#3 heartbeats from a different video toast only once until videos match again", () => {
  const { c } = make();
  c.setDuration(1500);
  const st = { kind: "state", time: 10, paused: false, duration: 1320 };
  assert.equal(c.onRemote(st, "Sam").length, 1);
  assert.deepEqual(c.onRemote(st, "Sam"), []);
  c.onRemote({ kind: "state", time: 10, paused: false, duration: 1502 }, "Sam");
  assert.equal(c.onRemote(st, "Sam").length, 1);
});

test("#3 small duration differences (<=5 s) or unknown durations still sync", () => {
  const { c } = make();
  c.setDuration(1500);
  c.setPaused(true);
  assert.equal(c.onRemote({ kind: "play", time: 5, duration: 1504 }, "Sam")[0].type, "play");
  const d = make().c;
  d.setPaused(true);
  assert.equal(d.onRemote({ kind: "play", time: 5, duration: 1320 }, "Sam")[0].type, "play");
});

test("#11 events with non-finite times are ignored", () => {
  const { c } = make();
  c.setPaused(true);
  for (const ev of [
    { kind: "play" },
    { kind: "pause", time: "10" },
    { kind: "seek", time: NaN, paused: false },
    { kind: "state", time: null, paused: false },
    { kind: "play", time: Infinity },
  ]) {
    assert.deepEqual(c.onRemote(ev, "Sam"), [], JSON.stringify(ev));
  }
  assert.equal(c.isLeader, false);
});

test("#5 a quick reaction to our action (peer had seen it) is applied, not treated as a conflict", () => {
  const lo = makeWith({ selfId: "a" });
  const hi = makeWith({ selfId: "b" });
  hi.c.setPaused(true); lo.c.setPaused(true);
  const playEv = lo.c.onLocal("play", { time: 10 });
  lo.c.setPaused(false);
  hi.c.onRemote(playEv, "Lo", "a"); // hi applies lo's play
  hi.c.onLocal("play", { time: 10 }); // its echo
  hi.c.setPaused(false);
  hi.clock.t += 100;
  const pauseEv = hi.c.onLocal("pause", { time: 10.1 }); // user reacts 100 ms later
  lo.clock.t += 200;
  const a = lo.c.onRemote(pauseEv, "Hi", "b");
  assert.equal(a[0].type, "pause");
  assert.equal(lo.c.isLeader, false);
});

test("#5 user actions carry an increasing seq and ack the last peer action seen", () => {
  const { c } = make();
  const a = c.onLocal("pause", { time: 1 });
  const b = c.onLocal("play", { time: 1 });
  assert.ok(b.seq > a.seq);
  assert.equal(a.ack, undefined);
  c.onRemote({ kind: "pause", time: 2, seq: 77 }, "Sam", "z");
  c.setPaused(true);
  assert.equal(c.onLocal("play", { time: 2 }).ack, 77);
});
