"""Loopback-only test server for navigation, site icons and tab audio."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import html,sys,time,urllib.parse
from pathlib import Path
from base64 import b64decode
import wave, io, struct, math, functools, subprocess

@functools.cache
def test_video():
    # Generate a small, genuinely decodable 70-second VP8 stream on demand.
    # The default user-agent Picture-in-Picture toggle excludes short videos.
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "smptebars=size=640x360:rate=3", "-t", "70", "-threads", "2",
        "-c:v", "libvpx", "-deadline", "realtime", "-f", "webm", "pipe:1"
    ])

ROOT=Path(__file__).resolve().parents[1]
AUDIO=io.BytesIO()
with wave.open(AUDIO,'wb') as sound:
    sound.setnchannels(1)
    sound.setsampwidth(2)
    sound.setframerate(16000)
    sound.writeframes(b''.join(struct.pack('<h', int(40 * math.sin(2*math.pi*220*i/16000))) for i in range(16000)))

class Site(BaseHTTPRequestHandler):
    def send(self,data,kind="text/html; charset=utf-8",slow=False):
        self.send_response(200)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        if slow:
            chunk=(len(data)//16)+1
            for i in range(0,len(data),chunk):
                self.wfile.write(data[i:i+chunk])
                self.wfile.flush()
                time.sleep(.16)
        else:
            self.wfile.write(data)

    def do_GET(self):
        path=urllib.parse.urlparse(self.path).path
        if path=="/video.webm":
            return self.send(test_video(), "video/webm")
        if path in ("/player","/player-custom"):
            controls=b"controls" if path=="/player" else b""
            return self.send(b"""<!doctype html><meta charset="utf-8"><title>Player test</title>
              <style>body{background:#121715;color:#ddd;margin:45px}</style>
              <video width="720" height="405" src="/video.webm" muted autoplay loop """+controls+b"""></video>""")
        if path=="/redirect":
            self.send_response(302)
            self.send_header("Location", "http://www.vesper.localhost:%d/typing?from=redirect#played" % self.server.server_port)
            self.end_headers()
            return
        if path=="/noicon":
            return self.send(b"""<!doctype html><title>No icon</title><link rel="icon" href="data:,">""")
        if path=="/filter":
            return self.send(b"""<!doctype html><meta charset="UTF-8"><title>Tracker test</title>
            <link rel="icon" href="/icon.svg"><style>body{padding:9vh 9vw;font:18px sans-serif;color:#14251e}h1{font:46px Georgia,serif}</style>
            <h1>Local filter test</h1>
            <p id="control">Control script did not load.</p><p id="ad">Ad script blocked.</p>
            <script src="/ok.js"></script><script src="/ads/cbr.js"></script>""")
        if path in ("/ok.js","/ads/cbr.js"):
            return self.send(b'document.getElementById("control").textContent = "Control script loaded."' if path=="/ok.js"
                else b'document.getElementById("ad").textContent = "Ad script loaded."', "application/javascript")
        if path=="/translate":
            return self.send(( '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Les montagnes</title>'
                '<link rel="icon" href="/icon.svg"><style>body{font:20px/1.5 Georgia;max-width:680px;margin:12vh auto}</style>'
                '<h1>Les montagnes et la mer</h1><p>Le matin, le soleil se lève et la lumière traverse les arbres. '
                'Nous marchons vers le sommet de la montagne, et nous regardons les oiseaux voler au-dessus des rochers. '
                'Le chemin est long, mais la vue est magnifique.</p><p>Sur le chemin du retour, nous nous arrêtons près du lac. '
                "Il fait très beau aujourd’hui et nous avons le temps de faire une promenade avec nos amis avant le coucher du soleil.</p></html>").encode())
        if path in ('/icon.png','/favicon.ico'):
            return self.send((ROOT/'assets/icons/vesper64.png').read_bytes(),"image/png")
        if path=='/icon.svg':
            return self.send(b'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect rx="13" width="48" height="48" fill="#287c64"/><circle cx="24" cy="24" r="13" fill="#f3f5ef"/></svg>', 'image/svg+xml')
        if path=='/tone.wav':
            return self.send(AUDIO.getvalue(),"audio/wav")
        kind = 'png' if path=='/png' else 'svg'
        audio='<audio id="audio" controls loop src="/tone.wav"></audio><video id="video" controls width="180" height="65" src="/tone.wav"></video>'
        embedded='<iframe src="http://localhost:'+str(self.server.server_port)+'/frame"></iframe>' if path=='/media' else ''
        title={'/media':'Playback','/slow':'Long read','/typing':'Keyboard test','/frame':'Audio frame'}.get(path,'Studio')
        value='''<!doctype html><meta charset="utf-8"><title>''' + title + '''</title><link rel="icon" href="/icon.'''+kind+'''"><style>body{padding:9vh 9vw;color:#24322e;font:16px sans-serif}h1{font:46px Georgia,serif}audio,video,iframe{display:block;margin-bottom:12px}iframe{width:420px; height:250px}input{font:17px sans-serif;padding:13px;width:70%}</style>
<h1>'''+title+'''</h1>
<input type="text" placeholder="Type here" autofocus="" id="target">
<p><a href="/slow">Read the next page</a> &nbsp; <a href="/media">Media</a></p>
<script>window.keys=[]; for (const type of ["keydown","paste","beforeinput","input"]) addEventListener(type, ev=>keys.push({type,key:ev.key,data:ev.data}));</script>
'''+(audio+embedded+'''<script>audio.volume=.8;video.volume=.4;</script>''' if path in ('/media','/frame') else '')
        self.send(value.encode(),slow=path=='/slow')

if __name__=='__main__':
    ThreadingHTTPServer(("127.0.0.1",int(sys.argv[1]) if len(sys.argv)>1 else 18558),Site).serve_forever()
