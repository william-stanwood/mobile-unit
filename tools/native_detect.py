#!/usr/bin/env python3
"""Native detector for a Raspberry Pi (or any computer) running Mobile Unit.

The browser's WebAssembly build of ONNX Runtime is several times slower than
the native library on the same CPU (4.5x for this model on a 4-core x86
server: 87 ms vs 19 ms a pass). This small server runs the same model
natively. The page sends it the frame it has already shrunk to the model's
input (416 x 416 RGB, less the grey letterbox bars: 292 KB for a 16:9
camera) and gets back the model's output for the
anchors that scored above its threshold (a few KB); all the decoding, plate
masking and the rest stay in the page.

Frames never leave the machine: it listens on 127.0.0.1 only, and the page
reaches it through tools/serve.mjs (same origin, `--native`). It keeps
nothing: each frame is dropped as soon as the answer is sent.

    python3 tools/native_detect.py                 # 127.0.0.1:8081, all cores
    node tools/serve.mjs --native 8081             # then open /?native

Needs: numpy and onnxruntime (pip, or a venv on Raspberry Pi OS:
puck/setup.sh in the glasses repo does it).
"""

import argparse
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
SIZES = (320, 416)  # the two exported models in models/


def make_handler(threads):
    sessions = {}

    def session(size):
        if size not in sessions:
            so = ort.SessionOptions()
            so.intra_op_num_threads = threads
            path = ROOT / "models" / f"yolov8n-oiv7-{size}.onnx"
            sessions[size] = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
        return sessions[size]

    class Handler(BaseHTTPRequestHandler):
        def send(self, code, body, ctype="application/json", extra=None):
            self.send_response(code)
            self.send_header("content-type", ctype)
            self.send_header("content-length", str(len(body)))
            self.send_header("cache-control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if urlparse(self.path).path != "/detect":
                return self.send(404, b"{}")
            info = {"ok": True, "runtime": f"onnxruntime {ort.__version__}", "threads": threads}
            self.send(200, json.dumps(info).encode())

        def do_POST(self):
            url = urlparse(self.path)
            if url.path != "/detect":
                return self.send(404, b"{}")
            q = parse_qs(url.query)
            try:
                size = int(q.get("size", ["0"])[0])
                floor = float(q.get("min", ["0"])[0])
                top = int(q.get("top", ["0"])[0])
                rows = int(q.get("rows", [str(size)])[0])
            except ValueError:
                size = 0
            n = int(self.headers.get("content-length") or 0)
            if size not in SIZES or not (0 <= top and 0 < rows and top + rows <= size) or n != 3 * rows * size:
                self.rfile.read(n)
                return self.send(400, b'{"error": "expected 3 x rows x size bytes, size 320 or 416"}')
            # Planar RGB bytes of the picture's rows only; the grey letterbox
            # bars above and below (114, as the page draws them) are put back
            # here. Scaled to 0..1, the layout the model wants.
            img = np.full((3, size, size), 114, dtype=np.uint8)
            img[:, top:top + rows, :] = np.frombuffer(self.rfile.read(n), dtype=np.uint8).reshape(3, rows, size)
            x = img[None].astype(np.float32) / 255
            s = session(size)
            out = s.run(None, {s.get_inputs()[0].name: x})[0][0]  # (4 + classes, anchors)
            # The full output is 8.6 MB a frame at 416 px, mostly anchors with
            # nothing in them. Send only anchors where some class reaches
            # ?min (the page's score floor), in the same layout, so the page
            # decodes them exactly as it would the whole thing.
            keep = np.nonzero(out[4:].max(axis=0) >= floor)[0]
            out = np.ascontiguousarray(out[:, keep], dtype="<f4")[None]
            self.send(200, out.tobytes(), "application/octet-stream", {"x-dims": ",".join(map(str, out.shape))})

        def log_message(self, *args):  # quiet: no per-frame lines
            pass

    return Handler


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--port", type=int, default=8081)
    p.add_argument("--threads", type=int, default=min(4, os.cpu_count() or 1))
    a = p.parse_args(argv)
    server = HTTPServer(("127.0.0.1", a.port), make_handler(a.threads))
    print(f"Native detector on 127.0.0.1:{server.server_address[1]} ({a.threads} threads)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
