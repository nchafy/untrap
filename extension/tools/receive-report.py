#!/usr/bin/env python3
"""Receive one diagnostic report from the extension and write it to disk.

Why this exists: the downloads API produced nothing across several attempts and
its failures are not visible from outside the browser. A POST is observable at
both ends.

Shape, deliberately narrow:
  - binds 127.0.0.1 only, so nothing off this machine can reach it
  - accepts a single POST, writes the file, then exits
  - requires Origin to be the extension's own id, which Chrome sets and a page
    cannot forge; any other origin is refused
  - serves nothing, so there is no endpoint to read data back out of

Usage:
  python3 -I tools/receive-report.py [--out PATH] [--timeout SECONDS]
"""
import http.server
import pathlib
import sys

HOST = "127.0.0.1"  # loopback only; never a wildcard bind
PORT = 8777
EXTENSION_ID = "pahdhpiefgdlmefegncgblmjmnleclik"
ALLOWED_ORIGIN = f"chrome-extension://{EXTENSION_ID}"
MAX_BYTES = 8 * 1024 * 1024

out_path = pathlib.Path(__file__).resolve().parent.parent / "test" / "captures" / "browser-report.txt"
timeout_seconds = 300.0


class Receiver(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    received = False

    def _refuse(self, code: int, why: str) -> None:
        body = why.encode()
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        # The extension's fetch is cross-origin, so the preflight has to pass the
        # same origin check as the POST.
        if self.headers.get("Origin") != ALLOWED_ORIGIN:
            self._refuse(403, "origin refused")
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        if self.path != "/report":
            self._refuse(404, "no such path")
            return
        origin = self.headers.get("Origin")
        if origin != ALLOWED_ORIGIN:
            print(f"refused a POST from origin {origin!r}", file=sys.stderr)
            self._refuse(403, "origin refused")
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            self._refuse(413, "unacceptable length")
            return

        body = self.rfile.read(length)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(body)
        print(f"wrote {out_path} ({len(body)} bytes)")

        reply = b"ok"
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)
        Receiver.received = True

    def do_GET(self) -> None:
        # Nothing is served: this exists to receive, not to hand anything back.
        self._refuse(405, "post only")

    def log_message(self, *args) -> None:
        pass


if __name__ == "__main__":
    argv = sys.argv[1:]
    if "--out" in argv:
        out_path = pathlib.Path(argv[argv.index("--out") + 1])
    if "--timeout" in argv:
        timeout_seconds = float(argv[argv.index("--timeout") + 1])

    server = http.server.HTTPServer((HOST, PORT), Receiver)
    server.timeout = 5.0
    print(f"listening on http://{HOST}:{PORT}/report for one report, {timeout_seconds:.0f}s max")
    waited = 0.0
    while not Receiver.received and waited < timeout_seconds:
        server.handle_request()
        waited += server.timeout
    server.server_close()
    if not Receiver.received:
        print("nothing arrived", file=sys.stderr)
        sys.exit(1)
