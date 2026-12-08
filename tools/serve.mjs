#!/usr/bin/env node
// Serves Mobile Unit locally with cross-origin isolation, so ONNX Runtime can
// run the detector on several CPU threads (GitHub Pages can't send these
// headers, so there it uses one). For a laptop, or a Raspberry Pi running the
// app in Chromium kiosk mode:
//
//   node tools/serve.mjs                 # http://localhost:8080/
//   node tools/serve.mjs --port 9000
//   node tools/serve.mjs --no-isolate    # plain server, one thread (to compare)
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

export function createServer({ root = ROOT, isolate = true } = {}) {
  return http.createServer((req, res) => {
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--port');
  const port = i >= 0 ? Number(args[i + 1]) : 8080;
  const isolate = !args.includes('--no-isolate');
  const server = createServer({ isolate });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Mobile Unit on http://localhost:${server.address().port}/  (${isolate ? 'isolated: multi-threaded detector' : 'not isolated: one thread'})`);
  });
}
