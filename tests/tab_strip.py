"""Window regression checks in a disposable Windows profile under Wine.

Uses real toolbar mouse/keyboard events, counts disconnected DOM nodes, and
checks the strip's native counters. Never run on an everyday browser profile.
"""
import json
import os
import subprocess
import time

from driver import Driver


def mouse(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True)


def run(d):
    assert d.run("return window.gBrowser.tabs.length===1 && !window.gBrowser.selectedTab.pinned")
    start = d.run('''const p=Services.prefs;
        return p.prefHasUserValue("vesper.reduceMotion")?p.getBoolPref("vesper.reduceMotion"):null''')
    results = {}
    ready = '''window.gBrowser.tabContainer.tabAnimationsInProgress===0 &&
        !window.gBrowser._removingTabs.size &&
        !document.querySelector("#tabbrowser-tabs .tabbrowser-tab:not([fadein])")'''

    def reset(n, selected=0):
        d.run('''const [n,index]=arguments,b=window.gBrowser;
            for (const t of Array.from(b.tabs).slice(n)) b.removeTab(t,{animate:false});
            for(let i=b.tabs.length; i<n; ++i) b.addTrustedTab("about:newtab",{skipAnimation:true});
            b.selectedTab=b.tabs[index];''', n, selected)
        d.until(ready)
        time.sleep(.23)

    def xy(i, close=True):
        return d.run('''const tab=window.gBrowser.tabs[arguments[0]];
            const e=arguments[1]?tab.querySelector(".tab-close-button"):tab;
            const r=e.getBoundingClientRect();
            if (!r.width || !r.height) throw Error("missing hit area");
            return [Math.round(window.mozInnerScreenX+r.x+r.width/2),
                     Math.round(window.mozInnerScreenY+r.y+r.height/2)]''', i, close)

    def arm(i):
        d.run('''const b=window.gBrowser,t=b.tabs[arguments[0]],n=b.tabs[arguments[0]+1];
          window.vesperCloseProbe={before:t.getBoundingClientRect().x};
          t.addEventListener("TabClose",()=>{
            let start=performance.now(),o=window.vesperCloseProbe;
            const frame=()=>{
              if(!t.isConnected) {
                o.time=Math.round(performance.now()-start);
                o.next=n?.getBoundingClientRect().x;
                return;
              }
              window.requestAnimationFrame(frame);
            }; frame();
          },{once:true})''', i)

    def verify(n):
        d.until(ready + ' && window.gBrowser.tabs.length===' + str(n), timeout=1.6)
        gap = d.run('''const list=Array.from(window.gBrowser.visibleTabs)
            .filter(t=>!t.pinned).map(t=>t.getBoundingClientRect());
            return Math.max(0,...list.slice(1).map((r,i)=>r.x-list[i].right))''')
        assert gap < 1.5, gap

    try:
        d.run('Services.prefs.setBoolPref("vesper.reduceMotion",false)')
        reset(5, 2)
        arm(2)
        where = xy(2)
        mouse("mousemove", *where, "click", 1)
        d.until('window.vesperCloseProbe?.time>=0', timeout=1.6)
        results["mouse"] = d.run("return window.vesperCloseProbe")
        r = results["mouse"]
        assert r["time"] < 650 and abs(r["next"] - r["before"]) <= 2, r
        verify(4)
        # Keep the pointer stationary for the next two clicks.
        mouse("click", "--repeat", 2, "--delay", 200, 1)
        verify(2)
        mouse("mousemove", 450, 445)
        d.run('''window.vesperOpenProbe=[];
          window.gBrowser.tabContainer.addEventListener("TabOpen", event=>{
            const t=event.target;
            const start=performance.now();
            function sample(){
              let s=window.getComputedStyle(t.querySelector(".tab-stack"));
              window.vesperOpenProbe.push([Math.round(t.getBoundingClientRect().width),Number(s.opacity)]);
              if (performance.now()-start<500) window.requestAnimationFrame(sample);
            } sample();
          },{once:true});''')
        mouse("key", "--clearmodifiers", "ctrl+t")
        verify(3)
        time.sleep(.5)
        widths = d.run("return window.vesperOpenProbe")
        results["animated"] = any(0 < a < widths[-1][0] and 0 < b < 1 for a, b in widths)
        if not d.run("return window.gReduceMotion"):
            assert results["animated"], widths
        mouse("key", "--clearmodifiers", "ctrl+w")
        verify(2)
        reset(5)
        # Close a tab with transitions temporarily disabled (e.g. immediately
        # after a prior mouse close, while neighbour widths are being held).
        d.run('''let b=window.gBrowser;
          b.tabs[2].animationsEnabled=false;
          b.removeTab(b.tabs[2],{animate:true})''')
        verify(4)
        reset(4)
        d.run("window.gBrowser.pinTab(window.gBrowser.tabs[0]);")
        time.sleep(.16)
        mouse("mousemove", *xy(2, False), "click", 2)
        verify(3)
        assert d.run("return window.gBrowser.tabs[0].pinned")
        d.run("window.gBrowser.unpinTab(window.gBrowser.tabs[0]);")
        reset(24, 1)
        results["overflow"] = d.run("return window.gBrowser.tabContainer.overflowing")
        assert results["overflow"]
        mouse("mousemove", *xy(1, False), "click", 2)
        verify(23)
        d.run('''const b=window.gBrowser;
            for (let t of Array.from(b.tabs).slice(3,14)) b.removeTab(t,{animate:true});''')
        verify(12)
        # A new tab can be closed before its first layout, or at any point
        # in the reveal. A cancelled transition must release both counters.
        reset(1)
        interrupted=d.run('''const done=arguments[0], b=window.gBrowser;
          const delay=ms=>new Promise(resolve=>window.setTimeout(resolve,ms));
          (async()=>{
            const timings=[];
            for(const ms of [0,5,20,45,70,100,140,165,190,20,60,150]) {
              const t=b.addTrustedTab("about:newtab");
              if(timings.length%2===0) b.selectedTab=t;
              if(ms) await delay(ms);
              const start=performance.now();
              b.removeTab(t,{animate:true});
              while(t.isConnected && performance.now()-start<1200) await delay(12);
              if(t.isConnected) throw Error("Stranded tab at "+ms+" ms");
              timings.push(Math.round(performance.now()-start));
            }
            done(timings);
          })().catch(error=>done(String(error)));''',wait=True)
        assert isinstance(interrupted,list) and len(interrupted)==12, interrupted
        results["interrupted"]=interrupted
        verify(1)
        reset(3)
        d.run('Services.prefs.setBoolPref("vesper.reduceMotion",true);')
        results["reduced"] = d.run('''const b=window.gBrowser;
            const t=b.addTrustedTab("about:newtab");
            const fade=t.hasAttribute("fadein");
            b.removeTab(b.tabs[1],{animate:true});
            return [window.gReduceMotion,fade,!b._removingTabs.size]''')
        assert all(results["reduced"]), results
        verify(3)
        assert not d.run('''return Services.console.getMessageArray()
            .some(x=>x.message.includes("Giving up waiting for the tab closing animation"))''')
        return results
    finally:
        d.run('''const p=Services.prefs;delete window.vesperCloseProbe;delete window.vesperOpenProbe;
           if(arguments[0]===null)p.clearUserPref("vesper.reduceMotion");
           else p.setBoolPref("vesper.reduceMotion",arguments[0]);''',start)
        reset(1)


if __name__ == "__main__":
    if os.getenv("VESPER_ISOLATED_TEST") != "1":
        raise RuntimeError("Run on a disposable test profile and display")
    with Driver() as browser:
        print(json.dumps(run(browser)))
