"""Windows browser chrome, tabs menu, site controls and real video regression tests.

Run only on a temporary, English-language Wine desktop with the 0.7.0 app,
Marionette chrome access, 100% scaling, one tab and fixture.py on 18560.
Synthetic input and clipboard content are confined to that display.
"""
import json
import os
import subprocess
import time
from driver import Driver

SITE="http://www.vesper.localhost:18560"
PLAYER="media.videocontrols.picture-in-picture.video-toggle.enabled"


def native(*args):
    subprocess.run(["xdotool",*map(str,args)],check=True)


def key(name, delay=.2):
    native("key","--clearmodifiers",name)
    time.sleep(delay)


def run(d):
    assert d.run("return window.devicePixelRatio==1 && window.gBrowser.tabs.length===1")
    assert d.run('return window.gBrowser.tabContainer && Services.appinfo.OS==="WINNT"')
    results={}

    def click(selector, delay=.27):
        xy=d.run('''const el=document.querySelector(arguments[0]);const r=el?.getBoundingClientRect();
           return r?.width && r.height ? [Math.round(window.mozInnerScreenX+r.x+r.width/2),
                     Math.round(window.mozInnerScreenY+r.y+r.height/2)] : null''',selector)
        assert xy, selector
        native("mousemove",*xy,"click",1)
        time.sleep(delay)

    def visit(path):
        url=SITE+path
        d.run('''window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
          {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})})''',url)
        if path!="/redirect":
            d.until("window.gBrowser.currentURI.spec==="+json.dumps(url))
        else:
            d.until('window.gBrowser.currentURI.spec.endsWith("from=redirect#played")')
        d.until("!window.gBrowser.selectedTab.hasAttribute('busy')")
        d.until("document.readyState==='complete'",content=True)

    def leave():
        native("mousemove",343,317,"click",1)
        time.sleep(.16)

    compact='''document.querySelector("#vesper-domain-text").textContent==="vesper.localhost:18560" &&
        window.getComputedStyle(document.getElementById("vesper-domain")).display==="flex" &&
        window.getComputedStyle(window.gURLBar.inputField).opacity==="0"'''
    visit("/redirect")
    leave()
    d.until(compact)
    d.until('document.querySelector("#vesper-domain-icon[has-icon] > image")?.getAttribute("src") === window.gBrowser.selectedTab.getAttribute("image")')
    url=d.run('return window.gBrowser.currentURI.spec')
    assert url==SITE+"/typing?from=redirect#played"
    for action in ("click","ctrl+l","alt+d"):
        if action=="click":
            click("#urlbar-input")
        else:
            key(action)
        assert d.run('''const bar=window.gURLBar;
          return bar.focused && bar.inputField.value===arguments[0] &&
            bar.inputField.selectionStart===0 && bar.inputField.selectionEnd===arguments[0].length &&
            window.getComputedStyle(document.querySelector("#vesper-domain")).display==="none" &&
            window.getComputedStyle(bar.inputField).opacity==="1"''',url), action
        key("ctrl+c")
        copied=d.run('''const t=Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
            t.init(null); t.addDataFlavor("text/plain");
            Services.clipboard.getData(t,Ci.nsIClipboard.kGlobalClipboard);
            const out={};t.getTransferData("text/plain",out);
            return out.value.QueryInterface(Ci.nsISupportsString).data''')
        assert copied==url,(copied,action)
        key("Escape")
        leave()
        d.until(compact)
    try:
        d.run('Services.prefs.setBoolPref("vesper.compactAddress",false)')
        d.until('!window.gURLBar.hasAttribute("vesper-domain")')
        assert d.run('return window.gURLBar.value')==url
    finally:
        d.run('Services.prefs.clearUserPref("vesper.compactAddress")')
    d.until(compact)
    click("#trust-icon-container")
    d.until('document.getElementById("trustpanel-popup")?.state==="open"')
    assert d.run('''const p=document.querySelector("#trustpanel-popup"),r=p.getBoundingClientRect();
      return r.left>=0 && r.right<=window.innerWidth &&
             document.getElementById("trustpanel-popup-connection").getBoundingClientRect().width>0''')
    key("Escape")
    visit("/png")
    d.until(compact)
    d.until('document.querySelector("#vesper-domain-icon[has-icon] > image")?.getAttribute("src")?.startsWith("data:image/png")')
    results["address"]="redirect, click, Ctrl+L, Alt+D, clipboard, toggle, site info, SVG and PNG"

    samples=d.run('''const [url,done]=arguments, b=window.gBrowser;
      const el=document.querySelector("#vesper-progress"),out=[];
      const id=window.setInterval(()=>{
        const r=el.getBoundingClientRect(),pill=window.gURLBar.getBoundingClientRect();
        out.push([el.className,Math.round(r.width),parseFloat(window.getComputedStyle(el).opacity),
            r.x>=pill.x && r.right<=pill.right+.01 && r.y>=pill.y && r.bottom<=pill.bottom+.01]);
        if (out.length===41) { window.clearInterval(id);done(out); }
      },100);
      b.selectedBrowser.loadURI(Services.io.newURI(url),
           {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});''',
      SITE+"/slow?demo=1",wait=True)
    moving=[r[1] for r in samples if r[0]=="moving"]
    assert len(set(moving))>=5 and moving==sorted(moving),samples
    assert all(r[3] for r in samples if r[2]>0)
    assert any(r[0]=="complete" for r in samples) and samples[-1][2]==0
    results["loadBar"]=[min(moving),max(moving),samples[-1][1]]

    d.run('''let panel=document.querySelector("#vesper-sound-panel");
      panel.addEventListener("popupshown",()=>{
        const t=performance.now(),content=document.querySelector("#vesper-sound");
        window.vesperSoundFrames=[];
        function frame(){
          const css=window.getComputedStyle(content);
          window.vesperSoundFrames.push([css.opacity,css.transform]);
          if (performance.now()-t<360) window.requestAnimationFrame(frame);
        }
        frame();
      },{once:true})''')
    click("#vesper-volume",.72)
    frames=d.run('return window.vesperSoundFrames')
    assert len(frames)>=4 and all(frame==["1","none"] for frame in frames),frames
    results["stableVolumeFrames"]=len(frames)
    click("#vesper-volume")
    d.until('document.querySelector("#vesper-sound-panel").state==="closed"')
    assert d.run('return !document.querySelector("#vesper-volume").hasAttribute("open")')
    assert d.run('return document.getElementById("alltabs-button").getBoundingClientRect().width===0')
    click("#PanelUI-menu-button")
    click("#vesper-all-tabs",.46)
    assert d.run('''const v=document.querySelector("#allTabsMenu-allTabsView");
       return v.getBoundingClientRect().height>90 && v.getBoundingClientRect().height<450 &&
         document.querySelectorAll("#allTabsMenu-allTabsView-tabs .all-tabs-item").length>0''')
    click("#allTabsMenu-searchTabs")
    switcher='document.querySelector("#vesper-switcher").open && document.activeElement.id==="vs-tab-query"'
    d.until(switcher)
    native("type","--delay",20,"vesper.localhost")
    d.until('document.querySelectorAll("#vs-tab-results [aria-selected=true]").length===1')
    assert d.run('return document.getElementById("vs-tab-query").value')=="vesper.localhost"
    click('#vs-tab-filters button[data-filter="pinned"]')
    d.until('!document.getElementById("vs-tab-empty").hidden')
    key("Escape")
    d.until('!document.querySelector("#vesper-switcher").open')
    leave()
    key("ctrl+shift+a")
    d.until(switcher)
    assert d.run('return document.querySelector("#vs-tab-query").value==="" && document.querySelector("#vs-tab-count").textContent==="1 tab"')
    key("Return")
    d.until('!document.querySelector("#vesper-switcher").open')
    leave()
    key("ctrl+shift+f",.44)
    d.until('window.gBrowser.currentURI.spec.startsWith("about:addons")')
    d.until("!window.gBrowser.selectedTab.hasAttribute('busy') && " +
            "window.gBrowser.tabContainer.tabAnimationsInProgress===0")
    click("#tabbrowser-tabs .tabbrowser-tab[selected] .tab-close-button",.36)
    d.until("window.gBrowser.tabs.length===1")
    results["keyboard"]="tab search and extension manager"
    results["tabSearch"]="pass"
    return results


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1":
        raise RuntimeError("Run only in an isolated test display and profile")
    with Driver() as browser:
        print(json.dumps(run(browser)))
