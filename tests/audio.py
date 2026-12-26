"""Exercise the actual toolbar, media, dynamic media and a cross-origin frame.

Run with fixture.py on localhost, a disposable Vesper profile with -marionette
and the browser's own test DISPLAY. No external traffic or login required.
"""
import json
import subprocess
import time
from driver import Driver

URL="http://127.0.0.1:18558/media"
wait_open='document.querySelector("#vesper-sound-panel").state==="open"'
def run(browser):
    def click(name):
        xy=browser.run('''const el=document.querySelector("#vesper-"+arguments[0]);
        const r=el.getBoundingClientRect();
        return r.width&&r.height?[Math.round(window.mozInnerScreenX+r.x+r.width/2),
        Math.round(window.mozInnerScreenY+r.y+r.height/2)]:null;''',name)
        assert xy, name
        subprocess.run(["xdotool","mousemove",*map(str,xy),"click","1"],check=True)
        time.sleep(.14)
    def volumes():
        return browser.run('return [...document.querySelectorAll("audio,video")].map(e=>Number(e.volume.toFixed(5)))',content=True)
    def expect(values,part):
        for i in range(12):
            actual=volumes()
            if actual==values: return
            time.sleep(.08)
        raise AssertionError((part,actual,values))
    def frame():
        browser.run('return true',content=True)
        browser.command('WebDriver:SwitchToFrame',{'id':0})
        result=volumes()
        browser.command('WebDriver:SwitchToFrame',{'id':None})
        return result
    def select(index):
        browser.command("Marionette:SetContext",{"value":"content"})
        handles=browser.command("WebDriver:GetWindowHandles")
        browser.command("WebDriver:SwitchToWindow",{"handle":handles[index],"focus":True})
        time.sleep(.18)
    def new():
        idx=browser.run('''const b=window.gBrowser;
        const t=b.addTab(arguments[0],{triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
        b.selectedTab=t;return Array.from(b.tabs).indexOf(t)''',URL)
        select(idx)
        browser.until('document.readyState==="complete" && !!document.querySelector("#video")',content=True)
        return idx
    browser.run('document.querySelector("#vesper-sound-panel").hidePopup()')
    time.sleep(.2)
    first,second=new(),new()
    select(first)
    expect([.8,.4],'start')
    browser.run('''const host=document.body.appendChild(document.createElement("section"));
      host.id="player-card";
      const el=host.attachShadow({mode:"open"}).appendChild(document.createElement("video"));
      el.volume=.64;''',content=True)
    click("volume")
    browser.until(wait_open)
    click("sound-range")
    level=browser.run('return Number(document.getElementById("vesper-sound-range").value)')
    assert level==50,level
    expect([.4,.2],"slider")
    assert frame()==[.4,.2], "cross-origin embedded media"
    shadow='document.querySelector("#player-card").shadowRoot.querySelector("video")'
    browser.until(shadow+'.volume===.32',content=True)
    browser.run(shadow+'.volume=.88',content=True)
    browser.until(shadow+'.volume===.44',content=True)
    browser.run('''const host=document.body.appendChild(document.createElement("section"));
      host.id="late-card";
      const el=host.attachShadow({mode:"closed"}).appendChild(document.createElement("audio"));
      el.addEventListener("volumechange",()=>{host.dataset.level=String(el.volume)});
      el.volume=.54;''',content=True)
    late='document.querySelector("#late-card").dataset.level'
    browser.until(late+'==="0.27"',content=True)
    browser.run('const a=document.createElement("audio");a.volume=.74;document.body.appendChild(a);',content=True)
    expect([.4,.2,.37],"dynamic")
    browser.run('document.querySelector("video").volume=.9',content=True)
    expect([.4,.45,.37],"site controls")
    click("sound-mute")
    assert browser.run("return window.gBrowser.selectedBrowser.audioMuted")
    assert not browser.run("return window.gBrowser.tabs[arguments[0]].linkedBrowser.audioMuted",second)
    click("sound-mute")
    assert not browser.run("return window.gBrowser.selectedBrowser.audioMuted")
    select(second)
    expect([.8,.4],"second tab unaffected")
    assert frame()==[.8,.4]
    assert browser.run('return document.getElementById("vesper-sound-panel").state==="closed"')
    select(first)
    expect([.4,.45,.37],"after switching back")
    click("volume")
    browser.until(wait_open)
    click("sound-reset")
    expect([.8,.9,.74],"restore original levels")
    browser.until(shadow+'.volume===.88',content=True)
    browser.until(late+'==="0.54"',content=True)
    assert frame()==[.8,.4]
    click("sound-range")
    expect([.4,.45,.37],"second adjustment")
    browser.run('document.getElementById("vesper-sound-panel").hidePopup(); window.gBrowser.selectedBrowser.reload()')
    time.sleep(.6)
    browser.until('document.readyState==="complete" && !!document.querySelector("#video")',content=True)
    expect([.4,.2],"reloaded site")
    assert frame()==[.4,.2]
    select(second)
    expect([.8,.4],"second tab after reload")
    for idx in sorted([first,second],reverse=True):
        browser.run("const g=window.gBrowser;g.removeTab(g.tabs[arguments[0]],{animate:false})",idx)
    print(json.dumps({"slider":level,"top":"pass","crossOrigin":"pass","dynamic":"pass",
        "webComponents":"pass","siteVolume":"pass","mute":"pass","isolation":"pass","reset":"pass","navigation":"pass"}))

if __name__=="__main__":
    with Driver() as browser: run(browser)
