const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const WebSocket = require('ws');
const { createServer } = require('./server');

function connect(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.inbox = [];
    ws.waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      const w = ws.waiters.shift();
      if (w) w(m); else ws.inbox.push(m);
    });
    ws.next = (ms = 1000) => new Promise((res, rej) => {
      if (ws.inbox.length) return res(ws.inbox.shift());
      const t = setTimeout(() => rej(new Error('timeout waiting for message')), ms);
      ws.waiters.push((m) => { clearTimeout(t); res(m); });
    });
    ws.send_ = (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function join(port, room, name) {
  const ws = await connect(port);
  ws.send_({ type: 'join', room, name });
  const welcome = await ws.next();
  ws.id = welcome.id;
  return ws;
}

const quiet = (ws, ms = 150) => ws.next(ms).then(
  (m) => assert.fail('unexpected message ' + JSON.stringify(m)),
  () => {}
);

async function withServer(fn) {
  const srv = await createServer({ port: 0 });
  const clients = [];
  const track = (ws) => { clients.push(ws); return ws; };
  try { await fn(srv, track); } finally {
    clients.forEach((c) => c.terminate());
    await srv.close();
  }
}

test('GET / returns 200 ok', () => withServer(async (srv) => {
  const body = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${srv.port}/`, (res) => {
      let s = ''; res.on('data', (d) => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, s }));
    }).on('error', reject);
  });
  assert.strictEqual(body.status, 200);
  assert.strictEqual(body.s, 'ok');
}));

test('join gives welcome then members with itself', () => withServer(async (srv, track) => {
  const a = track(await connect(srv.port));
  a.send_({ type: 'join', room: 'movienight', name: 'A' });
  const w = await a.next();
  assert.strictEqual(w.type, 'welcome');
  assert.strictEqual(typeof w.id, 'string');
  const m = await a.next();
  assert.deepStrictEqual(m, { type: 'members', members: [{ id: w.id, name: 'A' }] });
}));

test('two clients in a room both see members of length 2', () => withServer(async (srv, track) => {
  const a = track(await join(srv.port, 'movienight', 'A'));
  await a.next(); // own members
  const b = track(await join(srv.port, 'movienight', 'B'));
  const mb = await b.next();
  const ma = await a.next();
  for (const m of [ma, mb]) {
    assert.strictEqual(m.type, 'members');
    assert.strictEqual(m.members.length, 2);
    assert.deepStrictEqual(m.members.map((x) => x.name).sort(), ['A', 'B']);
  }
}));

test('event is relayed to others only', () => withServer(async (srv, track) => {
  const a = track(await join(srv.port, 'movienight', 'A'));
  await a.next();
  const b = track(await join(srv.port, 'movienight', 'B'));
  await b.next(); await a.next();
  a.send_({ type: 'event', event: { kind: 'pause', time: 12 } });
  assert.deepStrictEqual(await b.next(), {
    type: 'event', from: { id: a.id, name: 'A' }, event: { kind: 'pause', time: 12 },
  });
  await quiet(a);
}));

test('rooms are isolated', () => withServer(async (srv, track) => {
  const a = track(await join(srv.port, 'movienight', 'A'));
  const o = track(await join(srv.port, 'other', 'O'));
  await a.next(); await o.next();
  a.send_({ type: 'event', event: { kind: 'play' } });
  await quiet(o);
}));

test('closing a socket updates members; empty rooms are deleted', () => withServer(async (srv, track) => {
  const a = track(await join(srv.port, 'movienight', 'A'));
  await a.next();
  const b = track(await join(srv.port, 'movienight', 'B'));
  await b.next(); await a.next();
  a.close();
  const m = await b.next();
  assert.strictEqual(m.type, 'members');
  assert.strictEqual(m.members.length, 1);
  assert.strictEqual(srv.roomCount(), 1);
  b.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(srv.roomCount(), 0);
}));

test('re-join moves socket to the new room; leave removes it', () => withServer(async (srv, track) => {
  const a = track(await join(srv.port, 'r1', 'A'));
  await a.next();
  const b = track(await join(srv.port, 'r1', 'B'));
  await b.next(); await a.next();
  b.send_({ type: 'join', room: 'r2', name: 'B' });
  await b.next(); // welcome
  await b.next(); // members r2
  assert.strictEqual((await a.next()).members.length, 1);
  b.send_({ type: 'leave' });
  await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(srv.roomCount(), 1);
}));

test('ping gets pong', () => withServer(async (srv, track) => {
  const a = track(await connect(srv.port));
  a.send_({ type: 'ping' });
  assert.deepStrictEqual(await a.next(), { type: 'pong' });
}));

test('malformed JSON is ignored', () => withServer(async (srv, track) => {
  const a = track(await connect(srv.port));
  a.send_('{not json');
  a.send_({ type: 'ping' });
  assert.deepStrictEqual(await a.next(), { type: 'pong' });
}));
