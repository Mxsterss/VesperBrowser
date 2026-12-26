"""Positive and negative visual checks for the native floating video toggle.

Requires fixture.py on 18560, ffmpeg with VP8 encoding, xdotool and the
ImageMagick screen capture utility. Only the static test video is sampled.
"""
import json
import os
import subprocess
import time
from driver import Driver

PREF="media.videocontrols.picture-in-picture.video-toggle.enabled"


def native(*args):
    subprocess.run(["xdotool",*map(str,args)],check=True)


def run(d):
    assert d.run("return window.devicePixelRatio===1 && Services.appinfo.OS==='WINNT'")
    assert not d.run("return Services.prefs.prefHasUserValue(arguments[0])",PREF)
    assert not d.run("return Services.prefs.getBoolPref(arguments[0])",PREF)
    assert d.run("return Services.prefs.getBoolPref('media.videocontrols.picture-in-picture.enabled')")
    results={}
    for mode in ("player","player-custom"):
        url="http://127.0.0.1:18560/"+mode
        d.run("""window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
          {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})})""",url)
        d.until("window.gBrowser.currentURI.spec==="+json.dumps(url))
        d.until('''!!document.querySelector("video") && document.querySelector("video").videoWidth===640 &&
          document.querySelector("video").currentTime>0 && document.querySelector("video").duration>=60''',
                content=True)
        bx,by=d.run("""const b=window.gBrowser.selectedBrowser.getBoundingClientRect();
            return [window.mozInnerScreenX+b.x,window.mozInnerScreenY+b.y]""")
        vx,vy,w,h=d.run("""const b=document.querySelector('video').getBoundingClientRect();
            return [b.x,b.y,b.width,b.height]""",content=True)
        x,y=round(bx+vx),round(by+vy)
        assert w==720 and h==405,(vx,vy,w,h)
        def sample():
            native("mousemove",x+int(w)+36,y+80)
            time.sleep(.17)
            native("mousemove",x+310,y+125)
            time.sleep(.58)
            frame=subprocess.check_output(["import","-window","root","-crop",f"720x190+{x}+{y+108}",
                                           "+repage","-depth","8","rgb:-"])
            assert len(frame)==720*190*3
            return frame
        hidden=sample()
        try:
            d.run("Services.prefs.setBoolPref(arguments[0],true)",PREF)
            enabled=sample()
        finally:
            d.run("Services.prefs.clearUserPref(arguments[0])",PREF)
        again=sample()
        difference=sum(abs(a-b)>18 for a,b in zip(hidden,enabled))
        restored=sum(abs(a-b)>18 for a,b in zip(hidden,again))
        assert difference>900 and restored<90,(mode,difference,restored)
        results[mode]=[difference,restored]
    native("key","--clearmodifiers","ctrl+shift+bracketright")
    pip="Services.wm.getMostRecentWindow('Toolkit:PictureInPicture')"
    d.until("!!"+pip)
    d.run(pip+".close()")
    d.until("!"+pip)
    results["keyboard"]=True
    return results


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1":
        raise RuntimeError("Run only in an isolated test display and profile")
    with Driver() as browser:
        print(json.dumps(run(browser)))
