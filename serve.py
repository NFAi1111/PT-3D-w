#!/usr/bin/env python3
"""Tiny static server for local use:  python3 tools/serve.py [port]   then open http://localhost:8080"""
import http.server, os, socketserver, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
os.chdir(ROOT)

class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

with socketserver.TCPServer(('', PORT), H) as s:
    print(f'Physio 3D World: http://localhost:{PORT}  (Ctrl+C to stop)')
    s.serve_forever()
