"""Exercise the actual Windows launcher on a disposable Wine desktop.

Start fixture.py on 18560. Start Vesper with a fresh disposable profile,
finished setup and one ordinary tab. Pass the installed top-level Vesper.exe.
The test uses the same profile and adds one loopback tab, then closes it.
"""
import os
from pathlib import Path
import subprocess
import sys
import time

from driver import Driver

WINDOWS = "Array.from(Services.wm.getEnumerator('navigator:browser')).filter(w=>!w.closed)"
REPORT = """return %s.map(w=>({
    ready:!!w.gBrowserInit?.delayedStartupFinished,
    private:w.PrivateBrowsingUtils.isWindowPrivate(w),
    minimized:w.windowState===w.STATE_MINIMIZED,
    tabs:w.gBrowser?.tabs?.length
}))""" % WINDOWS
URL = "http://127.0.0.1:18560/typing?handoff"


def launch(exe, *args):
    return subprocess.Popen(["wine", str(exe), *args], stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)


def checked(process):
    assert process.wait(timeout=65) == 0


def run(d, launcher):
    start = d.run(REPORT)
    assert len(start) == 1 and not start[0]["private"] and start[0]["ready"], start
    count = start[0]["tabs"]
    assert d.run("return Services.appinfo.OS==='WINNT' && window.gBrowser.currentURI.spec!==arguments[0]", URL)
    host = launcher.parent / "Core" / "Vesper.exe"
    config = subprocess.check_output(["winepath", "-w", str(host.parent / "browser" / "application.ini")],
                                     text=True).strip()
    d.run("window.minimize()")
    d.until("window.windowState===window.STATE_MINIMIZED")
    checked(launch(launcher))
    d.until("window.windowState!==window.STATE_MINIMIZED")
    for args in [(), ("-os-restarted",), ("-os-autostart",)]:
        checked(launch(host, "-app", config, *args))
    burst = [launch(launcher) for _ in range(4)]
    for p in burst:
        checked(p)
    time.sleep(.7)
    before = d.run(REPORT)
    assert len(before) == 1 and before[0]["tabs"] == count, before
    checked(launch(launcher, "--open", URL))
    d.until("window.gBrowser.currentURI.spec===" + repr(URL), timeout=60)
    links = d.run(REPORT)
    assert len(links) == 1 and links[0]["tabs"] == count+1, links
    d.run("window.gBrowser.removeTab(window.gBrowser.selectedTab,{animate:false})")
    d.until(f"window.gBrowser.tabs.length==={count}")
    # After restoring a minimized window, some X window managers put their
    # own caption over the tab strip. Focus the unobscured address input and
    # verify it actually received the click before sending the shortcut.
    xy = d.run("""const r=window.gURLBar.inputField.getBoundingClientRect();
        return [Math.round(window.mozInnerScreenX+r.x+r.width/2),
                Math.round(window.mozInnerScreenY+r.y+r.height/2)]""")
    subprocess.run(["xdotool", "mousemove", *map(str,xy), "click", "1"],check=True)
    d.until("document.hasFocus() && document.activeElement===window.gURLBar.inputField")
    subprocess.run(["xdotool","key","--clearmodifiers","--delay","100","ctrl+n"],check=True)
    ready = WINDOWS+".filter(w=>w.gBrowserInit?.delayedStartupFinished).length"
    d.until(ready+"===2", timeout=60)
    checked(launch(launcher, "--private"))
    d.until(ready+"===3", timeout=60)
    after = d.run(REPORT)
    assert len(after) == 3 and sum(w["private"] for w in after) == 1, after
    # Close only the two new, empty test windows. Leave existing pages alone.
    d.run("""for (const w of %s) {
      if (w.gBrowser.tabs.length===1 && w!==window &&
          ["about:newtab","about:home","about:privatebrowsing"].includes(w.gBrowser.currentURI.spec))
        w.close();
    }""" % WINDOWS)
    d.until(WINDOWS+".length===1", timeout=30)
    print("PASS  minimized restore, bare shortcut, OS restart, burst, URL, Ctrl+N, private")


if __name__ == "__main__":
    if os.getenv("VESPER_ISOLATED_TEST") != "1" or not os.getenv("WINEPREFIX"):
        raise SystemExit("Use an isolated test profile and display")
    path = Path(sys.argv[1]).resolve(strict=True)
    assert path.is_relative_to(Path(os.environ["WINEPREFIX"]).resolve())
    assert path.name=="Vesper.exe" and (path.parent/"Core/browser/application.ini").is_file()
    with Driver(timeout=65) as d:
        run(d, path)
