// Small static file server for the Flutter web preview build.
// Usage (from repository root):
//   node scripts/serve-web-preview.mjs
// Then open http://localhost:8090. Set PORT to use another port.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  'mobile',
  'build',
  'web',
);
const port = Number(process.env.PORT ?? 8090);
const host = process.env.HOST ?? '127.0.0.1';

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

if (!existsSync(join(rootDir, 'index.html'))) {
  console.error(
    'Web build not found. Run: cd mobile && flutter build web --release',
  );
  process.exit(1);
}

const server = createServer((request, response) => {
  const requestUrl = new URL(request.url ?? '/', `http://${host}:${port}`);
  let pathname = decodeURIComponent(requestUrl.pathname);
  if (pathname === '/') {
    pathname = '/index.html';
  }

  const relativePath = normalize(pathname).replace(/^([/\\])+/, '');
  let filePath = join(rootDir, relativePath);

  // Do not serve files outside the build/web folder.
  if (!filePath.startsWith(rootDir)) {
    response.writeHead(403);
    response.end('Forbidden');
    return;
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // Flutter web uses hash routes, but fall back to index.html for
    // extensionless paths so direct links still open the app.
    if (extname(relativePath) === '') {
      filePath = join(rootDir, 'index.html');
    } else {
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Not found');
      return;
    }
  }

  response.writeHead(200, {
    'Content-Type':
      mimeTypes[extname(filePath).toLowerCase()] ??
      'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, host, () => {
  console.log(`LEMONLINK web preview: http://localhost:${port}`);
});
