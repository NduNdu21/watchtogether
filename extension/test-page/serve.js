const http = require("http"), fs = require("fs"), path = require("path");
// Static server with HTTP Range support (python http.server lacks it, so seeking breaks).
// Usage: node serve.js [port=8000] [dir=<this dir>]
// Listens on 127.0.0.1 only. Set SLOW_SEEK_MS=<ms> to imitate a streaming site: video bodies are
// throttled (so the file is never fully buffered) and range requests that start past byte 0
// (i.e. seeks) wait that long before any data is sent.
const port = +process.argv[2] || 8000;
const root = path.resolve(process.argv[3] || __dirname);
const slowMs = +process.env.SLOW_SEEK_MS || 0;
const SLOW_CHUNK = 8 * 1024, SLOW_EVERY_MS = 250; // ~32 KB/s (the test video needs ~4 KB/s)

function throttled(f, opts, res) {
  const stream = fs.createReadStream(f, { ...opts, highWaterMark: SLOW_CHUNK });
  stream.on("data", (chunk) => {
    stream.pause();
    res.write(chunk);
    setTimeout(() => stream.resume(), SLOW_EVERY_MS);
  });
  stream.on("end", () => res.end());
  res.on("close", () => stream.destroy());
}

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(req.url.split("?")[0]); } catch { res.writeHead(400); return res.end(); }
  const f = path.resolve(root, "." + (rel === "/" ? "/index.html" : rel));
  if (f !== root && !f.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
    const type = f.endsWith(".mp4") ? "video/mp4" : f.endsWith(".html") ? "text/html" : "application/octet-stream";
    const slow = slowMs > 0 && type === "video/mp4";
    const send = (opts) => (slow ? throttled(f, opts, res) : fs.createReadStream(f, opts).pipe(res));
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const s = m[1] ? +m[1] : 0, en = m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      const go = () => {
        res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${en}/${st.size}`, "Content-Length": en - s + 1 });
        send({ start: s, end: en });
      };
      if (slow && s > 0) setTimeout(go, slowMs); else go();
    } else {
      res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": st.size });
      send({});
    }
  });
}).listen(port, "127.0.0.1");
