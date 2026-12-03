const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');

const MAX_PAYLOAD = 4096; // bytes; real messages are well under 1 KB
const MAX_NAME = 40;
const MAX_ROOM = 64;

function createServer({ port, heartbeatMs = 30000 }) {
  const rooms = new Map(); // room -> Set<ws>
  const httpServer = http.createServer((req, res) => {
    if (req.url === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_PAYLOAD });

  // Drop sockets that stop answering protocol pings (dead links never send a close).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, heartbeatMs);
  heartbeat.unref();

  const send = (ws, msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  const broadcastMembers = (room) => {
    const set = rooms.get(room);
    if (!set) return;
    const members = [...set].map((s) => ({ id: s.id, name: s.name }));
    for (const s of set) send(s, { type: 'members', members });
  };

  const leaveRoom = (ws) => {
    const room = ws.room;
    if (room === undefined) return;
    ws.room = undefined;
    const set = rooms.get(room);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) rooms.delete(room);
    else broadcastMembers(room);
  };

  wss.on('connection', (ws) => {
    ws.id = crypto.randomUUID();
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data) => {
      ws.isAlive = true;
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'join': {
          if (typeof msg.room !== 'string' || !msg.room) return;
          const room = msg.room.slice(0, MAX_ROOM);
          leaveRoom(ws);
          ws.name = typeof msg.name === 'string' ? msg.name.slice(0, MAX_NAME) : '';
          ws.room = room;
          if (!rooms.has(room)) rooms.set(room, new Set());
          rooms.get(room).add(ws);
          send(ws, { type: 'welcome', id: ws.id });
          broadcastMembers(room);
          break;
        }
        case 'leave':
          leaveRoom(ws);
          break;
        case 'event': {
          const set = ws.room !== undefined && rooms.get(ws.room);
          if (!set) return;
          const out = { type: 'event', from: { id: ws.id, name: ws.name }, event: msg.event };
          for (const s of set) if (s !== ws) send(s, out);
          break;
        }
        case 'ping':
          send(ws, { type: 'pong' });
          break;
      }
    });
    ws.on('close', () => leaveRoom(ws));
    ws.on('error', () => {});
  });

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, () => {
      resolve({
        port: httpServer.address().port,
        roomCount: () => rooms.size,
        close: () => new Promise((res) => {
          clearInterval(heartbeat);
          for (const c of wss.clients) c.terminate();
          wss.close(() => httpServer.close(() => res()));
        }),
      });
    });
  });
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8787;
  createServer({ port }).then((s) => console.log(`watchtogether relay listening on ${s.port}`));
}
