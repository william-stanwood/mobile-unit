#!/usr/bin/env node
// Serves Mobile Unit locally with cross-origin isolation, so ONNX Runtime can
// run the detector on several CPU threads (GitHub Pages can't send these
// headers, so there it uses one). For a laptop, or a Raspberry Pi running the
// app in Chromium kiosk mode:
//
//   node tools/serve.mjs                 # http://localhost:8080/
//   node tools/serve.mjs --port 9000
//   node tools/serve.mjs --no-isolate    # plain server, one thread (to compare)
//   node tools/serve.mjs --native 8081   # also pass /detect to the native
//                                        # detector (tools/native_detect.py);
//                                        # open the page with ?native
//
// localhost counts as a secure page, so the camera works. To reach it from a
// phone you still need HTTPS (see README, "Run it on your phone").
// No dependencies; serves only files inside the repository.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

// The headers that make the page cross-origin isolated. 'credentialless'
// lets the detector libraries load from the CDN without it sending a
// Cross-Origin-Resource-Policy header (Chromium; other browsers may need
// require-corp and CORS on every resource).
export const ISOLATION = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'credentialless',
};

// native: port of tools/native_detect.py on 127.0.0.1, or 0. /detect is then
// passed to it (frames go from the page to that process on this machine and
// nowhere else).
export function createServer({ root = ROOT, isolate = true, native = 0 } = {}) {
  return http.createServer((req, res) => {
    if (native && new URL(req.url, 'http://x').pathname === '/detect') return toNative(req, res, native, isolate);
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400);
      return res.end();
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep) || rel.split('/').some((p) => p.startsWith('.') && p.length > 1)) {
      res.writeHead(403);
      return res.end();
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        return res.end('not found');
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-cache',
        ...(isolate ? ISOLATION : {}),
      });
      res.end(data);
    });
  });
}

function toNative(req, res, port, isolate) {
  const fwd = http.request(
    { host: '127.0.0.1', port, path: req.url, method: req.method, headers: { 'content-type': req.headers['content-type'] || '', 'content-length': req.headers['content-length'] || 0 } },
    (up) => {
      res.writeHead(up.statusCode, {
        'content-type': up.headers['content-type'] || 'application/octet-stream',
        ...(up.headers['x-dims'] ? { 'x-dims': up.headers['x-dims'] } : {}),
        'cache-control': 'no-store',
        ...(isolate ? ISOLATION : {}),
      });
      up.pipe(res);
    },
  );
  fwd.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end('{"ok":false,"error":"native detector not running"}');
  });
  req.pipe(fwd);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--port');
  const port = i >= 0 ? Number(args[i + 1]) : 8080;
  const isolate = !args.includes('--no-isolate');
  const n = args.indexOf('--native');
  const native = n >= 0 ? Number(args[n + 1]) || 8081 : 0;
  const server = createServer({ isolate, native });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Mobile Unit on http://localhost:${server.address().port}/  (${isolate ? 'isolated: multi-threaded detector' : 'not isolated: one thread'}${native ? `; /detect -> 127.0.0.1:${native}` : ''})`);
  });
}
