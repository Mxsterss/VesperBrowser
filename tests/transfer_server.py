"""A local-only, resumable, fixed-size download for UI and retention tests."""
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class Transfer(BaseHTTPRequestHandler):
    def do_GET(self):
        slow=self.path.startswith("/slow/")
        block=b"Vesper transfer test.\n"*2048
        size=len(block)*(120 if slow else 2)
        match=re.fullmatch(r"bytes=(\d+)-",self.headers.get("Range",""))
        start=int(match[1]) if match else 0
        if start>=size:
            self.send_error(416)
            return
        self.send_response(206 if start else 200)
        self.send_header("Accept-Ranges","bytes")
        self.send_header("Content-Type","text/plain")
        self.send_header("Content-Disposition",'attachment; filename="reading.txt"')
        self.send_header("ETag",'"fixture-1"')
        self.send_header("Content-Length",str(size-start))
        if start:self.send_header("Content-Range",f"bytes {start}-{size-1}/{size}")
        self.end_headers()
        try:
            for offset in range(start,size,len(block)):
                self.wfile.write(block[:size-offset])
                self.wfile.flush()
                if slow:time.sleep(.165)
        except (ConnectionError,OSError):
            pass

if __name__=="__main__":
    ThreadingHTTPServer(("127.0.0.1",18564),Transfer).serve_forever()
