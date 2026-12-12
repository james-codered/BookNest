"""BookNest local server. Same as `python -m http.server`, but tells Chrome to re-check files
every time, so an update shows up instead of an old cached copy."""
import functools, http.server, os, sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
folder = os.path.dirname(os.path.abspath(__file__))
handler = functools.partial(Handler, directory=folder)
http.server.ThreadingHTTPServer(('127.0.0.1', port), handler).serve_forever()
