import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function plain(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
  res.end(message);
}

/**
 * Serves the built control pages from the backend so they can be previewed on one origin with the API.
 * Returns false only for /api/ paths, which the caller must route itself.
 * Unknown paths without a file extension fall back to index.html (client-side routing).
 */
export function createStaticHandler(webDir: string) {
  const root = resolve(webDir);
  const indexFile = join(root, 'index.html');

  return function serveStatic(req: IncomingMessage, res: ServerResponse): boolean {
    const rawPath = (req.url ?? '/').split('?')[0];
    if (rawPath.startsWith('/api/')) return false;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      plain(res, 405, 'Method not allowed');
      return true;
    }
    // Browsers ask for a favicon on every load. Answer it explicitly instead of a 404, unless a file exists.
    if (rawPath === '/favicon.ico' && !isFile(join(root, 'favicon.ico'))) {
      res.writeHead(204);
      res.end();
      return true;
    }
    if (!existsSync(indexFile)) {
      plain(res, 503, 'الواجهة غير مبنية. شغّل npm run build ثم أعد التشغيل.');
      return true;
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      plain(res, 400, 'Bad request');
      return true;
    }
    if (pathname.includes('\0')) {
      plain(res, 400, 'Bad request');
      return true;
    }

    // Resolve under the web root only. Anything that escapes it is refused, not read.
    const target = resolve(root, '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));
    const inside = target === root || target.startsWith(root + sep);
    if (!inside) {
      plain(res, 403, 'Forbidden');
      return true;
    }

    const file = isFile(target) ? target : extname(target) === '' ? indexFile : null;
    if (!file) {
      plain(res, 404, 'Not found');
      return true;
    }

    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': file === indexFile ? 'no-cache' : 'public, max-age=3600',
      ...SECURITY_HEADERS,
    });
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    createReadStream(file).pipe(res);
    return true;
  };
}
