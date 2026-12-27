#!/usr/bin/env python3
"""Zero-dependency local HTTP server for Ai-X-Web (serves application/wasm)."""
import functools
import http.server
import mimetypes
import os
import sys

mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/json", ".json")


class AiXWebHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".json": "application/json",
        ".img": "application/octet-stream",
        ".rom": "application/octet-stream",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    web_dir = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(AiXWebHandler, directory=web_dir)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Ai-X-Web server listening at http://localhost:{port}/ (serving {web_dir})")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
        server.server_close()


if __name__ == "__main__":
    main()
