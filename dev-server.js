// Local stand-in for Vercel: serves public/ and routes /api/room to the same handler.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from './api/room.js';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };

http.createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (path === '/api/room') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      try { req.body = JSON.parse(raw); } catch { req.body = null; }
      return await handler(req, res);
    }
    const file = join(PUBLIC, path === '/' ? 'index.html' : path);
    if (!file.startsWith(PUBLIC)) throw new Error('outside public');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    if (!res.headersSent) res.writeHead(404).end('Not found');
  }
}).listen(process.env.PORT || 3000, () => console.log(`Bot Fighters Max on http://localhost:${process.env.PORT || 3000}`));
