#!/usr/bin/env python3
"""Serve bdciv locally (browsers block fetch() of data/*.json on file:// URLs).

    python3 serve.py          # http://localhost:8000
    python3 serve.py 9000     # custom port
"""
import http.server, os, socketserver, sys, threading, webbrowser

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.json': 'application/json', '.js': 'text/javascript'}
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')   # always pick up edited JSON
        super().end_headers()
    def log_message(self, *a): pass

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('127.0.0.1', port), Handler) as httpd:
    url = f'http://localhost:{port}/'
    print(f'bdciv running at {url}  (Ctrl+C to stop)')
    threading.Timer(.6, lambda: webbrowser.open(url)).start()
    try: httpd.serve_forever()
    except KeyboardInterrupt: print('\nbye')
