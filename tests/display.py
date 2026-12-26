"""Measure the Windows UI in a disposable 1540 by 962 test desktop.

Only changes Gecko's CSS pixel size in the temporary profile. Does not
change Windows scaling settings or certify per-monitor DWM behavior.
"""
import json
import os
import subprocess
import time
from driver import Driver


def key(name):
    subprocess.run(["xdotool", "key", "--clearmodifiers", name], check=True)


def scale(driver, value):
    driver.run('Services.prefs.setStringPref("layout.css.devPixelsPerPx",arguments[0]);', str(value))
    # Gecko quantizes the conversion to integer app units per device pixel.
    actual=60 / round(60/value)
    driver.until("Math.abs(window.devicePixelRatio-" + str(actual) + ")<.0001")
    time.sleep(.28)


def run():
    if os.getenv("VESPER_ISOLATED_TEST") != "1":
        raise RuntimeError("Run only in the isolated test display")
    with Driver() as d:
        assert d.run('return Services.appinfo.name==="Vesper" && ' +
                     'Services.appinfo.OS==="WINNT" && window.gBrowser.currentURI.spec==="about:home"')
        original = d.run('return Services.prefs.getStringPref("layout.css.devPixelsPerPx","-1.0")')
        scales = [1,1.25,1.5,1.75,2,2.25,2.5]
        try:
            d.run('window.focus(); ChromeUtils.importESModule("resource:///modules/vesper/Welcome.sys.mjs").show(window,true)')
            d.until('window.fullScreen && document.querySelector("#welcome[open]:not([data-waiting-for-window])") !== null')
            d.until('document.activeElement?.id==="welcome"')
            key("Return")
            d.until('!document.querySelector("#welcome .setup-sheet").hidden')
            time.sleep(.5)
            sheets=[]
            for factor in scales:
                scale(d,factor)
                dims=d.run("""
                    let panel=document.querySelector('#welcome .setup-sheet');
                    const next=panel.querySelector('[data-do=start]').getBoundingClientRect();
                    const r=panel.getBoundingClientRect();
                    return [Math.round(window.innerWidth),Math.round(window.innerHeight),
                      panel.scrollHeight-panel.clientHeight,Math.round(r.bottom-next.bottom),window.fullScreen];
                """)
                sheets.append(dims[:2])
                assert dims[2]<=1 and dims[3]>0 and dims[4], (factor,dims)
            print("Fullscreen choices",json.dumps(sheets),flush=True)
            key("Escape")
            d.until('!window.fullScreen && !document.querySelector("#welcome").open')
            time.sleep(.4)
            count=0
            for page in ["general","appearance","privacy","extensions","import","advanced","about","guide"]:
                uri="about:preferences#vesper-"+page
                d.run("""window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
                    {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()})""",uri)
                d.until("window.gBrowser.currentURI.spec==="+json.dumps(uri))
                d.until('document.querySelector("#vesper-preferences:not([hidden]) .vs-pane h1")!=null',content=True)
                time.sleep(.25)
                for factor in scales:
                    scale(d,factor)
                    result=d.run("""
                        const p=document.getElementById("vesper-preferences");
                        const rect=p.getBoundingClientRect();
                        const body=p.querySelector(".vs-body");
                        const controls=p.querySelectorAll(".vs-nav[aria-label]");
                        return [Math.round(window.innerWidth),Math.round(rect.left), Math.round(rect.right),
                          body.scrollWidth-body.clientWidth,controls.length,
                          p.querySelector("h1").textContent,document.location.hash];
                    """,content=True)
                    assert result[1]>=-1 and result[2]<=result[0]+1 and result[3]<=1, (page,factor,result)
                    assert result[4]==7 and result[5] and result[6]=="#vesper-"+page,(page,result)
                    count+=1
                print(page,"OK",flush=True)
            print(count,"page/scale pairs verified",flush=True)
        finally:
            d.run('Services.prefs.setStringPref("layout.css.devPixelsPerPx",arguments[0]);',original)


if __name__=="__main__":
    run()
