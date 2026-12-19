// Lokale testserver:  npm start  →  http://localhost:8068
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/** `override` = { '/pad': inhoud }, `api(req, res, body)` voor /auth en /rest. */
export function serve({ port = 8068, override = {}, api } = {}) {
  const sockets = new Set();
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (api && /^\/(auth|rest)\/v1\//.test(path)) {
      let body = '';
      for await (const chunk of req) body += chunk;
      return api(req, res, body);
    }
    const file = normalize(path.endsWith('/') ? path + 'index.html' : path).replace(/^[\\/]+/, '');
    try {
      if (/(^|[\\/])(\.|node_modules|tests)/.test(file)) throw new Error('verboden');
      const content = override[path] ?? await readFile(join(ROOT, file));
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end('Niet gevonden');
    }
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({
    url: `http://localhost:${server.address().port}/`,
    close: () => new Promise((done) => { sockets.forEach((s) => s.destroy()); server.close(done); }),
  })));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await serve();
  console.log('App draait op ' + s.url);
}
