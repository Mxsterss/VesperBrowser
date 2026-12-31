"""Run against an isolated Windows profile with the original five Home shortcuts.

Requires a maximizable Wine desktop, a single Home tab and Marionette.
"""
import os
import subprocess
import time
from driver import Driver


def x(*args):
    subprocess.run(["xdotool", *map(str, args)], check=True)


def key(chord):
    x("key","--clearmodifiers","--delay","70",chord)


def run(d):
    assert d.run("""return Services.appinfo.OS==="WINNT" &&
        window.gBrowser.tabs.length===1 && ["about:home","about:newtab"].includes(window.gBrowser.currentURI.spec)""")
    d.run("window.maximize();window.focus()")
    home="document.body?.dataset.ready==='home' && document.querySelectorAll('#sites [data-index]').length===5"
    d.until(home,content=True)
    names="Array.from(document.querySelectorAll('#sites [data-index]'),el=>el.title)"
    original=d.run("return "+names,content=True)
    assert original[:2]==["YouTube","GitHub"],original
    prefs=d.run("""const prefs=Services.prefs;return ["vesper.shortcuts","vesper.reduceMotion"].map(k=>
      prefs.prefHasUserValue(k)?(k.endsWith("shortcuts")?prefs.getStringPref(k):prefs.getBoolPref(k)):null)""")
    try:
        # Use real keyboard events after focusing the actual Home control.
        d.run("""Services.prefs.setBoolPref('vesper.reduceMotion',false)""")
        d.run("document.querySelector('#sites button').focus()",content=True)
        key("alt+Right")
        d.until(names+"[1]==='YouTube' && document.activeElement.title==='YouTube'",content=True)
        key("alt+Left")
        d.until(names+"[0]==='YouTube'",content=True)
        assert d.run("return "+names,content=True)==original
        query="document.getElementById('search')"
        d.run(query+".focus()",content=True)
        d.until("document.querySelector('.vesper-scopes')?.getBoundingClientRect().height>40",content=True)
        x("type","--delay","65","vesper")
        d.until("document.getElementById('results').children.length>=1",content=True)
        # Rapidly supersede one query with another. No stale selection may
        # navigate a different URL in response to Enter.
        key("ctrl+a")
        x("type","--delay","20","zzqa7417")
        d.until("document.querySelector('#results strong')?.textContent==='zzqa7417'",content=True)
        time.sleep(.28)
        assert d.run("""return document.querySelectorAll('#results [role=option]').length===1 &&
            document.querySelector('#results [aria-selected=true] strong')?.textContent==='zzqa7417'""",content=True)
        key("Escape")
        d.until("document.querySelector('#results').hidden && !document.querySelector('#results').children.length",content=True)
        key("Escape")
        d.until("document.activeElement?.id!=='search'",content=True)

        d.run("window.openTrustedLinkIn('about:preferences#vesper-appearance','tab')")
        d.until("""window.gBrowser.currentURI.spec.startsWith("about:preferences") &&
            window.gBrowser.selectedBrowser.contentDocument?.querySelectorAll('#vesper-preferences .vs-swatch').length===8""",
            timeout=50)
        assert d.run("""const page=window.gBrowser.selectedBrowser.contentDocument;
            return page.querySelectorAll('.vs-swatch[aria-pressed=true]').length===1 &&
            [...page.querySelectorAll('.vs-swatch')].every(tile=>tile.querySelector('.mini-check') &&
                tile.querySelector('.mini-sites')?.children.length===5 && tile.scrollWidth<=tile.clientWidth+1)""")
        d.run("Services.prefs.setBoolPref('vesper.reduceMotion',true)")
        d.until("!document.documentElement.hasAttribute('vesper-motion')")
        key("ctrl+shift+a")
        d.until("document.getElementById('vesper-switcher').open")
        assert d.run("return !document.getElementById('vesper-switcher').getAnimations().length")
        x("type","--delay","60","new tab")
        d.until("document.getElementById('vs-tab-results').children.length===1")
        key("Return")
        d.until("window.gBrowser.selectedTab===window.gBrowser.tabs[0]")
        d.until(home,content=True)
        d.until("document.documentElement.hasAttribute('data-reduce')",content=True)
        assert d.run("return !document.querySelector('#sites button').getAnimations().length",content=True)
        assert d.run("return !document.getElementById('vesper-switcher').open && document.getElementById('vs-tab-query').value===''")
        print("PASS  Home reorder, focus, scopes, stale matches, theme previews, switcher, reduced motion")
    finally:
        d.run("""const prefs=Services.prefs; const values=arguments[0];
          ["vesper.shortcuts","vesper.reduceMotion"].forEach((key,i)=>{
            if (values[i]===null) prefs.clearUserPref(key);
            else if(i===0) prefs.setStringPref(key,values[i]);
            else prefs.setBoolPref(key,values[i]);
          });
          const panel=document.getElementById("vesper-switcher");
          if(panel?.open)panel.close();
          const b=window.gBrowser;
          if(b.tabs.length===2 && b.tabs[1].linkedBrowser.currentURI.spec.startsWith("about:preferences"))
            b.removeTab(b.tabs[1],{animate:false});
        """,prefs)


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1" or not os.getenv("WINEPREFIX"):
        raise SystemExit("Use a disposable test profile and display")
    with Driver(timeout=55) as driver:
        run(driver)
