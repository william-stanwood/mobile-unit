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

GET /detect also reports the Pi's power ("power": under-voltage now and
since boot, from `vcgencmd get_throttled`), so a page with no screen can say
"Power low" before a sagging power bank resets the Pi. null off a Pi.
"""

import argparse
import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
SIZES = (320, 416)  # the two exported models in models/


def read_power(cmd="vcgencmd"):
    """The Pi firmware's throttle flags: bit 0 under-voltage now, bit 2
    throttled now, bit 16 under-voltage since boot (Raspberry Pi
    documentation, "get_throttled"). None where there is no vcgencmd."""
    try:
        out = subprocess.run([cmd, "get_throttled"], capture_output=True, text=True, timeout=1).stdout
        bits = int(out.strip().split("=", 1)[1], 16)
    except (OSError, subprocess.SubprocessError, IndexError, ValueError):
        return None
    return {"undervolt": bool(bits & 0x1), "throttled": bool(bits & 0x4), "undervolt_since_boot": bool(bits & 0x10000)}


def make_handler(threads, stall_timeout=5.0, power_cmd="vcgencmd"):
    sessions = {}

    def session(size):
        if size not in sessions:
            so = ort.SessionOptions()
            so.intra_op_num_threads = threads
            path = ROOT / "models" / f"yolov8n-oiv7-{size}.onnx"
            sessions[size] = ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])
        return sessions[size]

    class Handler(BaseHTTPRequestHandler):
        # One request at a time, so an upload that stalls mid-body must not
        # hold up every later frame: give up on it after this many seconds.
        timeout = stall_timeout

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
            info = {"ok": True, "runtime": f"onnxruntime {ort.__version__}", "threads": threads, "power": read_power(power_cmd)}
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
            try:
                n = int(self.headers.get("content-length") or 0)
            except ValueError:
                n = -1
            if size not in SIZES or not (0 <= top and 0 < rows and top + rows <= size) or n != 3 * rows * size:
                # Refuse without reading the body (it could be any size) and
                # close the connection, since its unread bytes are still in it.
                self.close_connection = True
                return self.send(400, b'{"error": "expected 3 x rows x size bytes, size 320 or 416"}', extra={"connection": "close"})
            body = self.rfile.read(n)
            if len(body) != n:
                self.close_connection = True
                return
            # Planar RGB bytes of the picture's rows only; the grey letterbox
            # bars above and below (114, as the page draws them) are put back
            # here. Scaled to 0..1, the layout the model wants.
            img = np.full((3, size, size), 114, dtype=np.uint8)
            img[:, top:top + rows, :] = np.frombuffer(body, dtype=np.uint8).reshape(3, rows, size)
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
    p.add_argument("--timeout", type=float, default=5.0, help="seconds to wait for a stalled upload")
    p.add_argument("--power-cmd", default="vcgencmd", help="what reads the Pi's throttle flags (tests pass a stand-in)")
    a = p.parse_args(argv)
    server = HTTPServer(("127.0.0.1", a.port), make_handler(a.threads, a.timeout, a.power_cmd))
    print(f"Native detector on 127.0.0.1:{server.server_address[1]} ({a.threads} threads)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    sys.exit(main())
