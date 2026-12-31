"""Regression test for automatic Windows recovery, in a disposable Wine prefix.

Start fixture.py on 18560. Launch Vesper on that prefix with a new test
profile, finish onboarding and leave a single Home tab. This test restarts
the installed browser several times. It never writes a session file itself.
"""
import os
from pathlib import Path
import subprocess
import sys
import time
from driver import Driver

WINDOWS = "Array.from(Services.wm.getEnumerator('navigator:browser')).filter(w=>!w.closed)"
TEST = "http://127.0.0.1:18560/typing?restore="
REPORT = """return %s.map(w=>({
    tabs:w.gBrowser.tabs.map(t=>[t.linkedBrowser.currentURI.spec,t.pinned]),
    selected:w.gBrowser.selectedTab.linkedBrowser.currentURI.spec
}))""" % WINDOWS
NORMAL = WINDOWS+".every(w=>!w.PrivateBrowsingUtils.isWindowPrivate(w) && w.toolbar.visible)"


def ready(d,count):
    d.until(WINDOWS+".filter(w=>w.gBrowserInit?.delayedStartupFinished).length==="+str(count),timeout=95)
    d.until(NORMAL)
    d.until("document.documentElement.hasAttribute('vesper-identity')")
    d.until("!window.gBrowser.selectedTab.hasAttribute('busy')",timeout=60)
    # Give a redundant, late-created extra window time to become visible.
    time.sleep(1.3)
    report=d.run(REPORT)
    assert len(report)==count,report
    return report


def restart(d,launcher,os_restart=False,burst=False):
    if os_restart:
        d.run("""Services.prefs.setBoolPref('browser.sessionstore.resuming_after_os_restart',true);
           Services.prefs.setBoolPref('browser.sessionstore.resume_session_once',true)""")
    old=d.run("return Services.appinfo.processID")
    d.command("Marionette:Quit",{"flags":["eAttemptQuit"]})
    d.stream.close()
    d.socket.close()
    # Wine process IDs are Windows IDs. Wait on the specific application
    # without terminating any process or deleting any lock files.
    for _ in range(90):
        names=subprocess.check_output(["wine","tasklist","/NH"],text=True,errors="ignore")
        if not any(len(c)>1 and c[1]==str(old) for c in map(str.split,names.splitlines())):
            break
        time.sleep(.25)
    else:
        raise TimeoutError("Previous Vesper process is still open")
    args=[str(launcher)]
    if os_restart:
        core=launcher.parent/"Core"
        config=subprocess.check_output(["winepath","-w",str(core/"browser/application.ini")],text=True).strip()
        args=[str(core/"Vesper.exe"),"-app",config,"-os-restarted"]
    environment=dict(os.environ,MOZ_MARIONETTE="1",MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1")
    for _ in range(4 if burst else 1):
        subprocess.Popen(["wine",*args],env=environment,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    deadline=time.monotonic()+145
    while True:
        try:
            d=Driver(timeout=110)
            break
        except ConnectionRefusedError:
            if time.monotonic()>deadline: raise
            time.sleep(.25)
    assert d.run("return Services.appinfo.processID!==arguments[0] && Services.appinfo.restartedByOS===arguments[1]",old,os_restart)
    return d


def run(launcher):
    d=Driver(timeout=110)
    assert d.run("""return Services.appinfo.OS==='WINNT' && Services.prefs.getBoolPref('vesper.welcome.complete')
        && !Services.prefs.getBoolPref('vesper.keepWindowLayout',false)""")
    start=ready(d,1)
    assert len(start[0]["tabs"])==1 and start[0]["selected"] in ("about:home","about:newtab")
    d.run("""Services.prefs.setIntPref('browser.startup.page',3);
        document.getElementById('cmd_newNavigator').doCommand()""")
    ready(d,2)
    d=restart(d,launcher,burst=True)
    windows=ready(d,1)
    assert len(windows[0]["tabs"])==1 and windows[0]["selected"] in ("about:home","about:newtab"),windows
    print("PASS  two saved Home windows, four simultaneous launches, one restored Home")
    d.run("""Services.prefs.setBoolPref('vesper.keepWindowLayout',true);
        document.getElementById('cmd_newNavigator').doCommand()""")
    ready(d,2)
    d.run("""const list=%s;
      for(const [i,w] of list.entries()){
        const b=w.gBrowser;
        b.selectedBrowser.loadURI(Services.io.newURI(arguments[0]+i),
          {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
        if(i===1)b.pinTab(b.selectedTab);
      }"""%WINDOWS, TEST)
    d.until(WINDOWS+".every(w=>!w.gBrowser.selectedTab.hasAttribute('busy') && w.gBrowser.currentURI.spec.startsWith('"+TEST+"'))",timeout=80)
    expected=sorted((TEST+str(i),bool(i)) for i in range(2))
    def check(history):
        tabs=[(url,pinned) for w in history for url,pinned in w["tabs"]]
        assert sorted(tabs)==expected,history
    d=restart(d,launcher)
    check(ready(d,2))
    print("PASS  separate windows preference and restored pin")
    d.run("Services.prefs.clearUserPref('vesper.keepWindowLayout')")
    d=restart(d,launcher,os_restart=True)
    normal=ready(d,1)
    check(normal)
    assert normal[0]["tabs"][0][1]
    print("PASS  one window with both pages and the pin on OS restart")
    d.run("""Services.prefs.setIntPref('browser.startup.page',1);
      Services.prefs.setStringPref('browser.startup.homepage','about:home')""")
    d=restart(d,launcher,os_restart=True)
    home=ready(d,1)
    assert home[0]["tabs"]==[["about:home",False]],home
    d.until("!!document.querySelector('input#search')",timeout=75,content=True)
    print("PASS  Home-only startup after OS restart")
    d.close()


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1" or not os.getenv("WINEPREFIX"):
        raise SystemExit("Use a disposable test profile and display")
    path=Path(sys.argv[1]).resolve(strict=True)
    assert path.is_relative_to(Path(os.environ["WINEPREFIX"]).resolve())
    assert path.name=="Vesper.exe" and (path.parent/"Core/browser/application.ini").is_file()
    run(path)
