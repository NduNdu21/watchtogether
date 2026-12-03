const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');

function createServer({ port }) {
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
  const wss = new WebSocketServer({ server: httpServer });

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
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'join': {
          if (typeof msg.room !== 'string' || !msg.room) return;
          leaveRoom(ws);
          ws.name = typeof msg.name === 'string' ? msg.name : '';
          ws.room = msg.room;
          if (!rooms.has(msg.room)) rooms.set(msg.room, new Set());
          rooms.get(msg.room).add(ws);
          send(ws, { type: 'welcome', id: ws.id });
          broadcastMembers(msg.room);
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
