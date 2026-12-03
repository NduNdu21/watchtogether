const http = require("http"), fs = require("fs"), path = require("path");
// Static server with HTTP Range support (python http.server lacks it, so seeking breaks).
// Usage: node serve.js [port=8000] [dir=<this dir>]
const port = +process.argv[2] || 8000;
const root = process.argv[3] || __dirname;
http.createServer((req, res) => {
  const f = path.join(root, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  fs.stat(f, (e, st) => {
    if (e) { res.writeHead(404); return res.end(); }
    const type = f.endsWith(".mp4") ? "video/mp4" : f.endsWith(".html") ? "text/html" : "application/octet-stream";
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
    if (m) {
      const s = m[1] ? +m[1] : 0, en = m[2] ? +m[2] : st.size - 1;
      res.writeHead(206, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Range": `bytes ${s}-${en}/${st.size}`, "Content-Length": en - s + 1 });
      fs.createReadStream(f, { start: s, end: en }).pipe(res);
    } else {
      res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": st.size });
      fs.createReadStream(f).pipe(res);
    }
  });
}).listen(port);
