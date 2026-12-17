// Local preview: README layout at GitHub width, light and dark side by side.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT ?? 4173);
const manifest = JSON.parse(await readFile(path.join(root, 'profile/cards/manifest.json'), 'utf8'));
const page = (mode) => manifest.map((b) => `<p align="center">${b.items.map((i) => `<img src="/profile/cards/${i.name}-${mode}.svg" alt="${i.alt}" width="${b.width}">`).join('')}</p>`).join('\n');
const html = `<!doctype html><meta charset=utf-8><title>README preview</title>
<style>body{margin:0;font:14px system-ui;background:#888;display:flex;flex-wrap:wrap;gap:24px;justify-content:center;padding:24px}
.col{width:830px;padding:24px 32px;box-sizing:content-box;border-radius:8px}.light{background:#fff;color:#1f2328}.dark{background:#0d1117;color:#e6edf3}
.col h3{margin:0 0 8px;font:600 13px system-ui;opacity:.6}p{margin:0 0 16px;font-size:0;line-height:0}img{vertical-align:top}p[align=center]{text-align:center}</style>
<div class="col light"><h3>LIGHT (830px)</h3>${page('light')}</div><div class="col dark"><h3>DARK (830px)</h3>${page('dark')}</div>`;
const types = { '.svg': 'image/svg+xml', '.json': 'application/json' };
http.createServer(async (req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/' ) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(html); }
  const f = path.join(root, u);
  if (!f.startsWith(root) || !u.startsWith('/profile/cards/')) { res.writeHead(404); return res.end(); }
  try { res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'text/plain' }); res.end(await readFile(f)); } catch { res.writeHead(404); res.end(); }
}).listen(port, () => console.log(`Preview: http://localhost:${port}`));
