#!/usr/bin/env python3
"""Local webhook receiver for the F2 alert test: logs every POST body,
one per line, and answers 204. Usage: webhook-stub.py <port> <log-file>"""
import http.server
import sys

PORT = int(sys.argv[1])
LOG = sys.argv[2]


class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(n).decode("utf-8", "replace")
        with open(LOG, "a") as f:
            f.write(body + "\n")
        self.send_response(204)
        self.end_headers()

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
