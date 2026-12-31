"""Loopback-only web and download fixture for the iOS simulator."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        titles = {"/start": "Vesper test page", "/second": "Second page", "/private-marker": "Private page"}
        download = path == "/file"
        title = titles.get(path, "Home")
        body = b"Vesper download fixture\n" if download else f"""<!doctype html>
<meta name=viewport content="width=device-width, initial-scale=1">
<title>{title}</title>
<style>body{{margin:27px;font:18px system-ui;color:#172e29;background:#f8f6f1}}
h1{{font:38px Georgia,serif;margin-top:12vh}}a{{color:#276353;display:block;padding:18px 0}}</style>
<h1>{title}</h1>
<a href="/second">Next page</a>
<a href="/file">Save fixture</a>""".encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream" if download else "text/html; charset=utf-8")
        if download:
            self.send_header("Content-Disposition", 'attachment; filename="fixture.txt"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 18421), Site).serve_forever()
