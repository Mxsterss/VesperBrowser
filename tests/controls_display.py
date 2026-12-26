"""Check toolbar control geometry and interaction on an isolated Wine display.

Start on the loopback /typing page in a maximized 1540 x 962 desktop with
no installed extensions. Device pixel scaling applies only to this profile.
"""
import os
import time
from driver import Driver
from display import scale
from window_controls import native, key


def run(d):
    assert d.run('''return Services.appinfo.OS==="WINNT" &&
        window.gBrowser.currentURI.host==="www.vesper.localhost" &&
        window.gBrowser.currentURI.filePath==="/typing"''')
    initial=d.run('return Services.prefs.getStringPref("layout.css.devPixelsPerPx","-1.0")')
    def hit(sel):
        rect=d.run('''const e=document.querySelector(arguments[0]),r=e.getBoundingClientRect();
           const k=window.devicePixelRatio;
           return [Math.round(k*(window.mozInnerScreenX+r.x+r.width/2)),
               Math.round(k*(window.mozInnerScreenY+r.y+r.height/2)),r.width,r.height]''',sel)
        assert rect[-1] and rect[-2],(sel,rect)
        native("mousemove",*rect[:2],"click",1)
        time.sleep(.34)

    def visible(sel,check_width=True):
        info=d.run('''const e=document.querySelector(arguments[0]),r=e.getBoundingClientRect();
            return [r.left,r.right,r.top,r.bottom,window.innerWidth,window.innerHeight,
                    e.scrollWidth-e.clientWidth]''',sel)
        assert -1<=info[0]<info[1]<=info[4]+1 and -1<=info[2]<info[3]<=info[5]+1,(sel,info)
        if check_width:
            assert info[6]<=1,(sel,info)

    try:
        for factor in [1,1.25,1.5,1.75,2,2.25,2.5]:
            scale(d,factor)
            visible("#vesper-domain",False)
            hit("#vesper-volume")
            visible("#vesper-sound")
            hit("#vesper-sound-range")
            assert int(d.run('return document.getElementById("vesper-sound-range").value')) in (49,50,51)
            hit("#vesper-sound-reset")
            key("Escape")
            hit("#unified-extensions-button")
            visible("#unified-extensions-view")
            visible("#unified-extensions-manage-extensions")
            visible("#vesper-extension-add")
            key("Escape")
            hit("#PanelUI-menu-button")
            visible("#vesper-all-tabs")
            hit("#vesper-all-tabs")
            visible("#allTabsMenu-searchTabs")
            key("Escape")
            print(factor,"ok",flush=True)
    finally:
        d.run('Services.prefs.setStringPref("layout.css.devPixelsPerPx",arguments[0]);',initial)


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1":
        raise RuntimeError("Run only in an isolated test display and profile")
    with Driver() as browser:
        run(browser)
