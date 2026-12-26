"""Exercise native tab sleeping and form retention using an isolated Windows profile.

Start tests/fixture.py on port 18558 before running this file.
"""
import os
import subprocess
import time
from driver import Driver

url="http://www.vesper.localhost:18558"
def run(d):
    assert d.run("return window.gBrowser.tabs.length===1 && Services.appinfo.name==='Vesper'")
    sweep="""const done=arguments[0];
       ChromeUtils.importESModule("resource:///modules/vesper/Memory.sys.mjs").sweep(
       window,Date.now()+7200000).then(done,e=>done(String(e)))"""
    d.run("""const b=window.gBrowser;
        for (const part of ['typing','spare','pinned','playing','call','undiscardable','pip']) {
            b.addWebTab(arguments[0]+'/'+part,{inBackground:true,skipAnimation:true});
        }
        b.selectedTab=b.tabs[1]""",url)
    d.command("Marionette:SetContext",{"value":"content"})
    d.command("WebDriver:SwitchToWindow",{"handle":d.command("WebDriver:GetWindowHandles")[1],"focus":True})
    d.until("document.title==='Keyboard test'",content=True)
    d.run("document.getElementById('target').focus()",content=True)
    subprocess.run(["xdotool","type","--delay","32","draft"],check=True)
    d.until("document.getElementById('target').value==='draft'",content=True)
    d.until('''Array.from(window.gBrowser.tabs).slice(1).every(t=>t.linkedBrowser.currentURI.scheme==="http" &&
      !t.hasAttribute("busy") && !t.linkedBrowser.webProgress.isLoadingDocument)''')
    d.run("""const b=window.gBrowser, t=Array.from(b.tabs);
        b.selectedTab=t[0]; b.pinTab(t[3]);
        t[4].setAttribute("soundplaying","true");
        t[5].setAttribute("sharing","microphone");
        t[6].setAttribute("undiscardable","true");
        t[7].setAttribute("pictureinpicture","true");
        Services.prefs.setIntPref("vesper.sleepMinutes",0)""")
    assert d.run(sweep,wait=True)==0
    d.run('Services.prefs.clearUserPref("vesper.sleepMinutes")')
    assert d.run(sweep.replace("+7200000",""),wait=True)==0
    time.sleep(.35)
    count=d.run(sweep,wait=True)
    state=d.run('''return Array.from(window.gBrowser.tabs,t=>[t.linkedBrowser.currentURI.spec,!!t.linkedPanel])''')
    print("Slept",count,"was loaded",state)
    assert count==1 and [u for u,loaded in state if not loaded]==[url+"/spare"]
    d.run('''const b=window.gBrowser;
        b.selectedTab=Array.from(b.tabs).find(t=>t.linkedBrowser.currentURI.spec===arguments[0])''',url+"/typing")
    d.until("document.getElementById('target')?.value==='draft'",content=True)
    d.run('''const b=window.gBrowser;
        // The temporary pinned tab went to index 0. Preserve the original
        // tab whether it was Home, a local fixture or a web page.
        const home=b.tabs[1];
        b.selectedTab=home;
        for(const t of Array.from(b.tabs)) if(t!==home){
            for(const a of ["sharing","soundplaying","undiscardable","pictureinpicture"])t.removeAttribute(a);
            b.removeTab(t,{animate:false});
        }''')
    assert d.run("return window.gBrowser.tabs.length===1")
    print("Timing, Never, selected, pinned, typed draft, media, sharing, opt-out and PiP passed")

if __name__=="__main__":
    if os.environ.get("VESPER_ISOLATED_TEST")!="1":raise RuntimeError("Isolated test profile required")
    with Driver() as d: run(d)
