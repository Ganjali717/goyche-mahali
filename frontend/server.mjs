// Веб-сервер: статика, SSR публичного сайта и оболочка CMS. Почему SSR, а не пререндер: docs/adr/0002.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);
const apiUrl = new URL(process.env.API_URL ?? (dev ? 'http://localhost:8080' : 'http://api:8080'));
process.env.API_URL = apiUrl.origin;
// адрес сайта для canonical и соцсетей; без него страница обходится без абсолютных ссылок
const origin = /^https?:\/\//.test(process.env.PUBLIC_URL ?? '')
  ? new URL(process.env.PUBLIC_URL).origin
  : '';

const TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
};

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
// style 'unsafe-inline' нужен атрибутам style у React; инлайновых скриптов на страницах нет.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  'frame-src https://www.youtube-nocookie.com https://challenges.cloudflare.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra }));

let vite;
let template;
let cmsShell;
let render;
if (dev) {
  const { createServer } = await import('vite');
  vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom' });
} else {
  template = await readFile(path.join(root, 'dist/client/index.html'), 'utf8');
  cmsShell = await readFile(path.join(root, 'dist/client/cms.html'), 'utf8');
  ({ render } = await import('./dist/server/entry-server.js'));
}

/** API и медиа в проде разводит Caddy. Здесь то же самое для локального запуска и e2e. */
function proxy(req, res) {
  const up = http.request(
    {
      host: apiUrl.hostname,
      port: apiUrl.port || 80,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress ?? '' },
    },
    (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    },
  );
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end('{"error":{"code":"api_unavailable"}}');
  });
  req.pipe(up);
}

async function serveStatic(req, res, pathname) {
  const base = path.join(root, 'dist/client');
  const file = path.normalize(path.join(base, pathname));
  if (!file.startsWith(base + path.sep) || file.endsWith('.html') || file.includes(`${path.sep}.vite`))
    return false;
  let info;
  try {
    info = await stat(file);
  } catch {
    return false;
  }
  if (!info.isFile()) return false;
  const headers = {
    ...SECURITY,
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    // имя с хешем не меняет содержимое никогда
    'Cache-Control':
      pathname.startsWith('/assets/') || pathname.startsWith('/3d/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
    Vary: 'Accept-Encoding',
  };
  let served = file;
  for (const [enc, ext] of [
    ['br', '.br'],
    ['gzip', '.gz'],
  ]) {
    if (!String(req.headers['accept-encoding'] ?? '').includes(enc)) continue;
    try {
      info = await stat(file + ext);
      served = file + ext;
      headers['Content-Encoding'] = enc;
      break;
    } catch {
      /* сжатой копии нет */
    }
  }
  headers['Content-Length'] = info.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else createReadStream(served).pipe(res);
  return true;
}

function sendHTML(res, status, html, extra = {}) {
  res.writeHead(status, {
    ...SECURITY,
    // vite в разработке вставляет инлайновый скрипт обновления
    ...(dev ? {} : { 'Content-Security-Policy': CSP }),
    'Content-Type': 'text/html; charset=utf-8',
    // правка в CMS видна сразу, а вид зависит от cookie: общему кэшу страница не достаётся
    'Cache-Control': 'private, no-cache',
    ...extra,
  });
  res.end(html);
}

async function page(req, res, url) {
  if (url.pathname === '/cms' || url.pathname.startsWith('/cms/')) {
    let html = cmsShell;
    if (vite)
      html = await vite.transformIndexHtml(req.url, await readFile(path.join(root, 'cms.html'), 'utf8'));
    return sendHTML(res, 200, html, { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  }
  let html = template;
  let fn = render;
  if (vite) {
    html = await vite.transformIndexHtml(req.url, await readFile(path.join(root, 'index.html'), 'utf8'));
    ({ render: fn } = await vite.ssrLoadModule('/src/public/entry-server.tsx'));
  }
  // «Böyük şrift» хранится в cookie: страница сразу приходит крупной и не мигает
  const big = /(?:^|;\s*)big=1(?:;|$)/.test(req.headers.cookie ?? '');
  const out = await fn(url, { origin, big });
  if (out.redirect) {
    res.writeHead(out.status, { Location: out.redirect, 'Cache-Control': 'no-cache' });
    return res.end();
  }
  return sendHTML(
    res,
    out.status,
    html
      .replace('<html lang="az"', () => `<html lang="${out.lang}"${big ? ' data-big' : ''}`)
      .replace('<!--head-->', () => out.head)
      .replace('<!--app-->', () => out.html)
      .replace('<!--state-->', () => out.state),
  );
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://site.invalid');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }
  if (
    /^\/(api|media)\//.test(url.pathname) ||
    url.pathname === '/sitemap.xml' ||
    url.pathname === '/robots.txt'
  )
    return proxy(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  if (vite) await new Promise((next) => vite.middlewares(req, res, next));
  else if (await serveStatic(req, res, decodeURIComponent(url.pathname))) return undefined;
  if (res.writableEnded) return undefined;
  return page(req, res, url);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    vite?.ssrFixStacktrace(err);
    log('error', 'страница не собрана', { url: req.url, err: String(err?.stack ?? err) });
    if (!res.headersSent)
      res.writeHead(err instanceof URIError ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Səhifə açılmadı. Bir az sonra yenidən yoxlayın.');
  });
});
server.listen(port, () => log('info', 'сайт запущен', { port, dev }));
for (const sig of ['SIGTERM', 'SIGINT'])
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
