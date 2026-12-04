const test = require("node:test");
const assert = require("node:assert/strict");
const { createConnection } = require("./connection.js");

function harness(opts = {}) {
  const sockets = [];
  const timers = [];
  let nextId = 1;
  const makeSocket = (url) => {
    const s = { url, sent: [], closed: false, readyState: 0 };
    s.send = (d) => s.sent.push(JSON.parse(d));
    s.close = () => { s.closed = true; s.readyState = 3; };
    s.open = () => { s.readyState = 1; s.onopen && s.onopen(); };
    s.recv = (m) => s.onmessage && s.onmessage({ data: JSON.stringify(m) });
    s.drop = () => { s.readyState = 3; s.onclose && s.onclose(); };
    sockets.push(s);
    return s;
  };
  const setTimer = (fn, ms) => { const t = { id: nextId++, fn, ms, live: true }; timers.push(t); return t.id; };
  const clearTimer = (id) => { const t = timers.find((x) => x.id === id); if (t) t.live = false; };
  const live = () => timers.filter((t) => t.live);
  const fire = (ms) => { const t = live().find((x) => x.ms === ms); assert.ok(t, "no live timer " + ms); t.live = false; t.fn(); };
  const conn = createConnection({ makeSocket, setTimer, clearTimer, random: () => 0.5, ...opts });
  const statuses = [];
  const events = [];
  conn.onStatus((s) => statuses.push(s));
  conn.onEvent((e) => events.push(e));
  return { sockets, live, fire, conn, statuses, events };
}
const last = (a) => a[a.length - 1];

test("connect -> connecting, join on open, members -> connected", () => {
  const h = harness();
  h.conn.connect("ws://x", "room1", "Ann");
  assert.equal(last(h.statuses).status, "connecting");
  assert.equal(h.sockets[0].url, "ws://x");
  h.sockets[0].open();
  assert.deepEqual(h.sockets[0].sent[0], { type: "join", room: "room1", name: "Ann" });
  h.sockets[0].recv({ type: "welcome", id: "a1" });
  h.sockets[0].recv({ type: "members", members: [{ id: "a1", name: "Ann" }, { id: "b2", name: "Bob" }] });
  const s = last(h.statuses);
  assert.equal(s.status, "connected");
  assert.equal(s.room, "room1");
  assert.equal(s.selfId, "a1");
  assert.equal(s.members.length, 2);
});

test("unexpected close -> connecting, reconnect at 1000 then 2000, rejoin same room", () => {
  const h = harness();
  h.conn.connect("ws://x", "room1", "Ann");
  h.sockets[0].open();
  h.sockets[0].recv({ type: "members", members: [] });
  h.sockets[0].drop();
  assert.equal(last(h.statuses).status, "connecting");
  h.fire(1000);
  assert.equal(h.sockets.length, 2);
  h.sockets[1].drop(); // fails without opening
  h.fire(2000);
  assert.equal(h.sockets.length, 3);
  h.sockets[2].open();
  assert.deepEqual(h.sockets[2].sent[0], { type: "join", room: "room1", name: "Ann" });
});

test("backoff caps at 10000", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  for (const ms of [1000, 2000, 4000, 8000, 10000, 10000]) {
    last(h.sockets).drop();
    h.fire(ms);
  }
});

test("leave closes, sends leave, does not reconnect, goes idle", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.conn.leave();
  assert.ok(h.sockets[0].closed);
  assert.deepEqual(h.sockets[0].sent.at(-1), { type: "leave" });
  h.sockets[0].drop();
  assert.equal(h.live().filter((t) => t.ms !== 20000).length, 0);
  assert.equal(h.sockets.length, 1);
  assert.equal(last(h.statuses).status, "idle");
});

test("leave while a reconnect is pending cancels it", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].drop();
  h.conn.leave();
  assert.equal(h.live().length, 0);
});

test("ping every 20000ms while open, stops on close", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.fire(20000);
  assert.deepEqual(h.sockets[0].sent.at(-1), { type: "ping" });
  h.fire(20000);
  assert.equal(h.sockets[0].sent.filter((m) => m.type === "ping").length, 2);
  h.sockets[0].drop();
  assert.equal(h.live().filter((t) => t.ms === 20000).length, 0);
});

test("send wraps event; dropped when not open", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.conn.send({ kind: "pause" }); // not open yet
  h.sockets[0].open();
  h.conn.send({ kind: "pause", t: 3 });
  assert.deepEqual(h.sockets[0].sent.at(-1), { type: "event", event: { kind: "pause", t: 3 } });
  assert.equal(h.sockets[0].sent.filter((m) => m.type === "event").length, 1);
});

test("server events are forwarded; buffering tracked in status", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.sockets[0].recv({ type: "members", members: [{ id: "a", name: "A" }, { id: "b", name: "Bob" }] });
  h.sockets[0].recv({ type: "event", from: { id: "b", name: "Bob" }, event: { kind: "buffering" } });
  assert.equal(h.events.length, 1);
  assert.equal(last(h.statuses).buffering, "Bob");
  h.sockets[0].recv({ type: "event", from: { id: "b", name: "Bob" }, event: { kind: "ready" } });
  assert.equal(last(h.statuses).buffering, null);
});

test("buffering clears when the buffering member leaves", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.sockets[0].recv({ type: "members", members: [{ id: "a", name: "A" }, { id: "b", name: "Bob" }] });
  h.sockets[0].recv({ type: "event", from: { id: "b", name: "Bob" }, event: { kind: "buffering" } });
  h.sockets[0].recv({ type: "members", members: [{ id: "a", name: "A" }] });
  assert.equal(last(h.statuses).buffering, null);
});

test("status resets members/buffering when reconnecting", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.sockets[0].recv({ type: "members", members: [{ id: "a", name: "A" }] });
  h.sockets[0].drop();
  const s = last(h.statuses);
  assert.equal(s.status, "connecting");
  assert.deepEqual(s.members, []);
  assert.equal(s.room, "r");
});

test("resume connects when nothing happened since the epoch was read", () => {
  const h = harness();
  const e = h.conn.getEpoch();
  assert.equal(h.conn.resume(e, "ws://x", "r", "A"), true);
  assert.equal(h.sockets.length, 1);
});

test("resume is a no-op after a leave in the window (race)", () => {
  const h = harness();
  const e = h.conn.getEpoch();
  h.conn.leave();
  assert.equal(h.conn.resume(e, "ws://x", "r", "A"), false);
  assert.equal(h.sockets.length, 0);
});

test("resume is a no-op after a join in the window, and when already connected (no leave/reconnect churn)", () => {
  const h = harness();
  const e = h.conn.getEpoch();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  assert.equal(h.conn.resume(e, "ws://x", "r", "A"), false);
  assert.equal(h.conn.resume(h.conn.getEpoch(), "ws://x", "r", "A"), false);
  assert.equal(h.sockets.length, 1);
  assert.ok(!h.sockets[0].closed);
});

test("#4 no reply within 10000ms of a ping: socket torn down and reconnect scheduled", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.sockets[0].recv({ type: "members", members: [{ id: "a", name: "A" }] });
  h.fire(20000); // ping
  h.fire(10000); // no pong
  assert.ok(h.sockets[0].closed);
  assert.equal(last(h.statuses).status, "connecting");
  h.fire(1000);
  assert.equal(h.sockets.length, 2);
  h.sockets[1].open();
  assert.deepEqual(h.sockets[1].sent[0], { type: "join", room: "r", name: "A" });
  // the late close of the dead socket changes nothing
  const n = h.statuses.length;
  h.sockets[0].onclose && h.sockets[0].onclose();
  assert.equal(h.statuses.length, n);
});

test("#4 any message after a ping cancels the dead-socket timer", () => {
  const h = harness();
  h.conn.connect("ws://x", "r", "A");
  h.sockets[0].open();
  h.fire(20000);
  h.sockets[0].recv({ type: "pong" });
  assert.equal(h.live().filter((t) => t.ms === 10000).length, 0);
  assert.ok(!h.sockets[0].closed);
  h.fire(20000); // next ping still scheduled
  assert.equal(h.sockets[0].sent.filter((m) => m.type === "ping").length, 2);
});

test("#10 reconnect backoff has +-20% jitter from the injected random", () => {
  const lo = harness({ random: () => 0 });
  lo.conn.connect("ws://x", "r", "A");
  lo.sockets[0].drop();
  lo.fire(800);
  const hi = harness({ random: () => 1 });
  hi.conn.connect("ws://x", "r", "A");
  hi.sockets[0].drop();
  hi.fire(1200);
  for (const ms of [2400, 4800, 9600, 12000, 12000]) { last(hi.sockets).drop(); hi.fire(ms); }
});
