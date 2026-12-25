import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ROOT_REAL = fs.realpathSync(ROOT);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gz': 'application/gzip',
  '.gltf': 'model/gltf+json',
  '.txt': 'text/plain; charset=utf-8',
};

const BASE_HEADERS = {
  'Cache-Control': 'no-cache',
  'Permissions-Policy': 'hid=(self), serial=(self), gamepad=(self)',
  'X-Content-Type-Options': 'nosniff',
};

function parsePort(raw) {
  if (raw === undefined || raw === '') return 5173;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid PORT value: ${raw}`);
  }
  return port;
}

function sendText(res, statusCode, message, method = 'GET') {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(statusCode, {
    ...BASE_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
  });
  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(body);
  }
}

function isInsideRoot(candidatePath, rootDir) {
  return candidatePath === rootDir || candidatePath.startsWith(rootDir + path.sep);
}

const server = http.createServer((req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {
      ...BASE_HEADERS,
      Allow: 'GET, HEAD',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    res.end('Method Not Allowed\n');
    return;
  }

  let pathname;
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    sendText(res, 400, 'Bad Request\n', method);
    return;
  }

  if (pathname.includes('\0')) {
    sendText(res, 400, 'Bad Request\n', method);
    return;
  }

  if (pathname === '/') {
    pathname = '/index.html';
  } else if (pathname.endsWith('/')) {
    pathname = `${pathname}index.html`;
  }

  // Strip leading slashes so path.resolve always joins relative to ROOT.
  const relativePath = pathname.replace(/^\/+/, '');
  const resolvedPath = path.resolve(ROOT, relativePath);

  if (!isInsideRoot(resolvedPath, ROOT)) {
    sendText(res, 403, 'Forbidden\n', method);
    return;
  }

  fs.realpath(resolvedPath, (realErr, realPath) => {
    if (realErr) {
      if (realErr.code === 'ENOENT' || realErr.code === 'ENOTDIR') {
        sendText(res, 404, 'Not Found\n', method);
      } else {
        sendText(res, 500, 'Internal Server Error\n', method);
      }
      return;
    }

    if (!isInsideRoot(realPath, ROOT_REAL)) {
      sendText(res, 403, 'Forbidden\n', method);
      return;
    }

    fs.stat(realPath, (statErr, stats) => {
      if (statErr || !stats.isFile()) {
        sendText(res, 404, 'Not Found\n', method);
        return;
      }

      const ext = path.extname(realPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      res.writeHead(200, {
        ...BASE_HEADERS,
        'Content-Type': contentType,
        'Content-Length': stats.size,
      });

      if (method === 'HEAD') {
        res.end();
        return;
      }

      const stream = fs.createReadStream(realPath);
      stream.on('error', () => {
        if (!res.headersSent) {
          sendText(res, 500, 'Internal Server Error\n', method);
        } else {
          res.destroy();
        }
      });
      stream.pipe(res);
    });
  });
});

const port = parsePort(process.env.PORT);
const host = process.env.HOST || '0.0.0.0';

server.listen(port, host, () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  console.log(`FPV Simulator dev server running at http://${displayHost}:${actualPort}/ (bound ${host}:${actualPort})`);
  console.log(`Serving root: ${ROOT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
