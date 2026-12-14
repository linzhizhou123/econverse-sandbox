const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;                     // 02_调研版
const PARENT = path.resolve(__dirname, '..'); // Econverse 根目录（可访问兄弟目录 01_完整版）
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2'
};

function resolveFile(p) {
  const rel = p.replace(/^\/+/, '');
  for (const base of [ROOT, PARENT]) {
    const fp = path.resolve(base, rel);
    if (fp !== base && !fp.startsWith(base + path.sep)) continue;
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) return fp;
  }
  return null;
}

http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); res.end('bad request'); return; }
  if (p === '/') p = '/survey.html';
  const fp = resolveFile(p);
  if (!fp) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(fp).pipe(res);
}).listen(8765, () => console.log('serving on :8765'));
