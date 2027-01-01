"""One release rehearsal on a disposable, freshly provisioned GitHub Windows VM.

No personal profile, hosted secrets, machine reboot or Windows login entry.
Install the published 0.6.0 package. Exercise the released 0.7.0 ZIP, without
rebuilding either program. Read Windows' actual restart registration.
"""
import ctypes as c
from ctypes import wintypes as w
from contextlib import ExitStack
import hashlib
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
import zipfile

from driver import Driver
from fixture import Site, ThreadingHTTPServer
from restore_windows import ready, WINDOWS, TEST
from verify_installation import verify

REPO = "Mxsterss/VesperBrowser"
COMMIT = "724dc753c5a4dbb59a918bc2b42e03f8a94e063b"
BASE = f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/"
OLD, NEW = "20261226233803", "20261231225703"
NORMAL = "Vesper.Browser.Desktop.NormalWindow"
PIN = TEST + "1"
URL = TEST + "0"


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def package(name, digest):
    target = tmp / name
    target.parent.mkdir(exist_ok=True)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(BASE + name, timeout=100) as response, target.open("wb") as file:
                shutil.copyfileobj(response, file)
            break
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2)
    assert sha(target) == digest, name
    print("PASS  published bytes", name, digest)
    return target


def check_exe(exe, expected=0):
    exit_code = subprocess.run([exe, "/S"], timeout=190).returncode
    assert exit_code == expected, (exe.name, exit_code, expected)


def metadata(path):
    stat = path.stat()
    return sha(path), stat.st_ino, stat.st_mtime_ns, stat.st_size


def profiles():
    return {p: metadata(p) for root in [roaming, local, download] for p in root.rglob("*") if p.is_file()}


def programs():
    return {p: metadata(p) for p in install.rglob("*") if p.is_file()}


def process(d):
    pid = d.run("return Services.appinfo.processID")
    handle = kernel.OpenProcess(0x00100410, False, pid)  # SYNCHRONIZE, query and VM read
    if not handle:
        raise c.WinError(c.get_last_error())
    return pid, handle


def registration(d):
    pid, handle = process(d)
    try:
        text = c.create_unicode_buffer(2048)
        size = w.DWORD(len(text))
        flags = w.DWORD()
        status = kernel.GetApplicationRestartSettings(handle, text, c.byref(size), c.byref(flags))
        assert status == 0, "Win32 GetApplicationRestartSettings: %08x" % (status & 0xFFFFFFFF)
        command = text.value
        print("Restart Manager command", command, "flags", flags.value)
        assert command.lower() == f'-app "{config}" -os-restarted'.lower(), command
        assert flags.value == 3   # exclude crashes and hangs, allow OS restarts
        return command
    finally:
        kernel.CloseHandle(handle)


def windows(d, expected):
    pid = d.run("return Services.appinfo.processID")
    seen = []

    @enum_proc
    def visit(hwnd, data):
        owner = w.DWORD()
        user.GetWindowThreadProcessId(hwnd, c.byref(owner))
        if user.IsWindowVisible(hwnd) and user.GetPropW(hwnd, NORMAL):
            seen.append(owner.value)
        return True

    assert user.EnumWindows(visit, 0)
    assert len(seen) == expected, ("Win32 visible regular windows", len(seen), expected)
    assert set(seen) == {pid}, "Another process opened a Vesper window"


def quit_browser(d):
    pid, handle = process(d)
    try:
        d.command("Marionette:Quit", {"flags": ["eAttemptQuit"]})
        d.stream.close()
        d.socket.close()
        assert kernel.WaitForSingleObject(handle, 90000) == 0, "Vesper did not fully close"
    finally:
        kernel.CloseHandle(handle)


def start(version=NEW, restart=None, burst=0, collision=None):
    if collision:
        first, delay = collision
        commands = {
            "restart": f'"{host}" {restart}',
            "launcher": [launcher],
            "login": [host, "-app", config, "-os-autostart"],
        }
        order = [first, "restart" if first != "restart" else "login", "launcher"]
        print("Timing test", order, delay, "ms between first and second command")
        for i, stage in enumerate(order):
            subprocess.Popen(commands[stage], executable=str(launcher if stage == "launcher" else host))
            if i == 0:
                time.sleep(delay / 1000)
    elif restart:
        # Use the exact registration read from Windows, after matching it to
        # this VM's installed configuration. Never start cmd.exe.
        subprocess.Popen(f'"{host}" {restart}', executable=str(host))
    else:
        os.startfile(str(shortcut))
    extra = [subprocess.Popen([launcher]) for _ in range(burst)]
    deadline = time.monotonic() + 100
    while True:
        try:
            d = Driver(timeout=85)
            break
        except ConnectionRefusedError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(.25)
    for p in extra:
        assert p.wait(timeout=55) == 0
    d.until("window.gBrowserInit?.delayedStartupFinished", timeout=70)
    assert d.run("return Services.appinfo.OS === 'WINNT' && Services.appinfo.appBuildID === arguments[0]", version)
    os_started = d.run("return Services.appinfo.restartedByOS")
    if not collision and not burst:
        assert os_started is bool(restart)
    print("Vesper build", version, "restartedByOS", os_started, "extra launchers", burst)
    return d


def close_for_restart(d):
    cmd = registration(d)
    d.run("""Services.prefs.setBoolPref('browser.sessionstore.resuming_after_os_restart', true);
             Services.prefs.setBoolPref('browser.sessionstore.resume_session_once', true)""")
    quit_browser(d)
    return cmd


def two_sites(d, count):
    actual = ready(d, count)
    assert sorted(t for window in actual for t in window["tabs"]) == [[URL, False], [PIN, True]], actual
    if count == 1:
        assert actual[0]["tabs"][0][1]
    print("Observed", count, "browser window(s), both pages and pin intact")
    return actual


def history(d, label):
    states = d.run("""return %s.flatMap(w => w.gBrowser.tabs.map(t => {
        const b=t.linkedBrowser, sh=b.browsingContext?.sessionHistory;
        return {pinned:t.pinned, pending:t.hasAttribute("pending"), busy:t.hasAttribute("busy"),
            index:sh?.index, entries:sh?.count, back:b.canGoBack, previous:b.canGoBackIgnoringUserInteraction};
    }))""" % WINDOWS)
    print(label, states)
    return states


def seed():
    d = start(OLD)
    d.until("document.getElementById('welcome')?.open", timeout=35)
    d.run("document.querySelector('#welcome .setup-skip').click()")
    d.until("Services.prefs.getBoolPref('vesper.welcome.complete', false) && !window.fullScreen")
    ready(d, 1)
    assert d.run("""const [url,done]=arguments;
        const {PlacesUtils:{bookmarks:b}}=ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
        b.insert({parentGuid:b.toolbarGuid,url,title:"Native QA bookmark"}).then(() => done(true), () => done(false))
    """, URL, wait=True)
    d.run("""Services.prefs.setIntPref('browser.startup.page', 3);
             document.getElementById('cmd_newNavigator').doCommand()""")
    ready(d, 2)
    d.run("""for (const w of %s) {
        w.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]+"previous"),
            {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
    }""" % WINDOWS, TEST)
    d.until(WINDOWS + ".every(w=>!w.gBrowser.selectedTab.hasAttribute('busy') && " +
            "w.gBrowser.currentURI.spec==='" + TEST + "previous')", timeout=60)
    # Gecko's toolbar skips entries without user interaction. Send a real
    # WebDriver click to each fixture before navigating away from that page.
    d.command("Marionette:SetContext", {"value":"content"})
    handles = d.command("WebDriver:GetWindowHandles")
    assert len(handles) == 2
    for handle in handles:
        d.command("WebDriver:SwitchToWindow", {"handle":handle, "focus":True})
        element = d.command("WebDriver:FindElement", {"using":"css selector", "value":"input#target"})
        ref = element.get("value", element)
        d.command("WebDriver:ElementClick", {"id":ref["element-6066-11e4-a52e-4f735466cecf"]})
        d.until("navigator.userActivation.hasBeenActive", content=True)
    d.run("""for (const [i, w] of %s.entries()) {
        const b = w.gBrowser;
        b.selectedBrowser.loadURI(Services.io.newURI(arguments[0]+i),
            {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
        if (i===1) b.pinTab(b.selectedTab);
    }""" % WINDOWS, TEST)
    # Wait for the second URI in each window. The previous URI shares the
    # same prefix, and it may still be current when loadURI returns.
    d.until(WINDOWS + ".every(w=>!w.gBrowser.selectedTab.hasAttribute('busy') && " +
            "w.gBrowser.currentURI.spec==='" + TEST + "'+(w.gBrowser.selectedTab.pinned?'1':'0'))", timeout=60)
    two_sites(d, 2)
    assert all(t["index"] >= 1 for t in history(d, "Before closing 0.6.0"))
    quit_browser(d)
    d = start(OLD)
    two_sites(d, 2)
    assert all(t["index"] >= 1 for t in history(d, "After restoring with 0.6.0"))
    print("PASS  0.6.0 reproduces two regular windows from one Start shortcut")
    check_exe(upgrade, 11)
    print("PASS  update refused while Vesper was still running")
    quit_browser(d)


def patch():
    download.mkdir()
    (download / "test-note.txt").write_text("Local release fixture")
    # Keep the mock second profile unregistered. Never open it in a browser.
    for name in ["logins.json", "key4.db", "extensions.json", "extensions/sample.invalid.xpi",
                 "formhistory.sqlite", "places.sqlite", "storage/default/fixture.invalid/test"]:
        sample = roaming / "Gecko/Profiles/qa-unregistered" / name
        sample.parent.mkdir(exist_ok=True, parents=True)
        sample.write_text("Test placeholder for " + name)
    initial = profiles()
    assert len(initial) > 40 and any(x.name == "sessionstore.jsonlz4" for x in initial)
    old = programs()
    check_exe(upgrade)
    updated = programs()
    assert profiles() == initial, "Profile, cache or download file touched by updater"
    assert old.keys() == updated.keys()
    different = [p for p in old if old[p][0] != updated[p][0]]
    assert len(different) == 8
    assert all(updated[p] == old[p] for p in old if p not in different)
    print("PASS  eight program files updated,", len(initial), "data files unchanged including IDs and timestamps")
    verify(install, manifest)
    check_exe(upgrade, 17)
    assert profiles() == initial and programs() == updated
    print("PASS  replay of the offline update refused")


def browser_mib(d):
    # Same Gecko accounting as tests/memory.py. Include every process.
    return d.run("""const done=arguments[0];
        const m=Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
        let bytes=0;
        m.getReports((p,path,kind,unit,amount)=>{
            if (!unit && (path==='heap-allocated' || (kind===0 && path.startsWith('explicit/'))))
                bytes+=amount;
        },null,()=>done(Math.round(bytes/2**20)),null,true)""",wait=True)


def large_session(d):
    from memory import Page, PORT
    requested = []

    class Reading(Page):
        def end_headers(self):
            # A disk-cache hit is a valid restore but cannot demonstrate
            # which page was requested. Keep this fixture uncached.
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def do_GET(self):
            if self.path[1:].isdigit():
                requested.append(self.path)
            super().do_GET()

    base = f"http://127.0.0.1:{PORT}/"
    paths = {f"/{n}" for n in range(24)}
    with ExitStack() as stack:
        fixture=stack.enter_context(ThreadingHTTPServer(("127.0.0.1", PORT), Reading))
        threading.Thread(target=fixture.serve_forever, daemon=True).start()
        stack.callback(fixture.shutdown)
        for count in (2, 3):
            d.run("document.getElementById('cmd_newNavigator').doCommand()")
            ready(d, count)
        d.run("""for(const [i,w] of %s.entries()){
            const b=w.gBrowser;
            b.selectedBrowser.loadURI(Services.io.newURI(arguments[0]+(8*i)),
                {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});
            b.pinTab(b.selectedTab);
            for(let j=1;j<8;j++){
                b.addWebTab(arguments[0]+(8*i+j),{inBackground:true,skipAnimation:true});
            }
            b.selectedTab=b.tabs[3];
        }""" % WINDOWS, base)
        d.until(WINDOWS + ".every(w=>w.gBrowser.tabs.length===8 && Array.from(w.gBrowser.tabs).every(" +
                "t=>t.label.startsWith('Bench ') && !t.hasAttribute('busy')))", timeout=90)
        ready(d, 3)
        assert set(requested)==paths
        before=browser_mib(d)
        cmd=close_for_restart(d)
        requested.clear()
        d=start(restart=cmd)
        restored=ready(d,1)[0]
        windows(d,1)
        tabs=restored["tabs"]
        assert len(tabs)==24 and set((base + str(i), i % 8 == 0) for i in range(24)) == set(map(tuple,tabs))
        assert all(t[1] for t in tabs[:3])
        assert restored["selected"] in [base+str(i) for i in [3,11,19]]
        d.until("window.gBrowser.selectedTab.label.startsWith('Bench ')")
        d.until("window.sample?.length===2097152 && document.querySelectorAll('section').length===400",content=True)
        after=browser_mib(d)
        print("Gecko MiB, 24 loaded across three windows then one restored window",before,after)
        print("Unique documents requested on restore",sorted(set(requested)))
        assert d.run("return window.VesperSwitcher.open()")
        d.until("document.getElementById('vs-tab-count').textContent==='24 tabs'")
        d.run("""document.querySelector('#vs-tab-filters button[data-filter="sleeping"]').click()""")
        time.sleep(.6)
        count=d.run("return document.getElementById('vs-tab-count').textContent")
        print("Sleeping filter reported",count)
        assert count=="23 tabs"
        assert set(requested)=={"/"+restored["selected"].split("/")[-1]}
        d.run("document.querySelector('#vs-tab-results .vs-tab-item').click()")
        d.until("!document.getElementById('vesper-switcher').open && !window.gBrowser.selectedTab.hasAttribute('busy')" +
                " && window.gBrowser.currentURI.spec!=='"+restored["selected"]+"'")
        print("Unique documents requested after choosing a sleeping page",sorted(set(requested)))
        assert len(set(requested))==2
        assert d.run("return window.gBrowser.tabs.filter(t=>t.hasAttribute('pending')).length") == 22
    print("PASS  three windows with 24 pages and three pins restored as one. Tab search woke only the selected site")
    return d


def repeat_recovery(d):
    # Recreate an extra real saved Home window on each pass. Vary timing
    # and order as login startup and Start menu launches compete with OS
    # restore. No registry login entry or task is created.
    cases = [("restart", 0), ("launcher", 0), ("login", 0), ("restart", 40),
             ("launcher", 125), ("login", 180), ("restart", 350), ("launcher", 600),
             ("login", 850), ("restart", 1600)]
    for i, case in enumerate(cases, 1):
        d.run("document.getElementById('cmd_newNavigator').doCommand()")
        ready(d, 2)
        d = start(restart=close_for_restart(d), collision=case)
        two_sites(d, 1)
        windows(d, 1)
        print("PASS  timing test", i, "of", len(cases))
    return d


def check_launches():
    d = start()
    two_sites(d, 1)
    windows(d, 1)
    assert d.run("""const [url,done]=arguments;
        const {PlacesUtils:{bookmarks:b}}=ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
        b.fetch({url}).then(item=>done(item?.title === "Native QA bookmark"), () => done(false))
    """, URL, wait=True)
    for requested in [PIN, URL]:
        d.run("window.gBrowser.selectedTab = window.gBrowser.tabs.find(t=>t.linkedBrowser.currentURI.spec===arguments[0])",
              requested)
        d.until("!window.gBrowser.selectedTab.hasAttribute('pending') && !window.gBrowser.selectedTab.hasAttribute('busy')",timeout=35)
        history(d, "After selecting a restored tab in 0.7.0")
        d.until("window.gBrowser.selectedBrowser.canGoBack", timeout=20)
        d.run("window.gBrowser.selectedBrowser.goBack()")
        d.until("window.gBrowser.currentURI.spec==='" + TEST + "previous' && !window.gBrowser.selectedTab.hasAttribute('busy')")
        d.run("window.gBrowser.selectedBrowser.goForward()")
        d.until("window.gBrowser.currentURI.spec==='" + requested + "' && !window.gBrowser.selectedTab.hasAttribute('busy')")
    print("PASS  real bookmark, both Back histories and forward navigation after upgrade")
    print("PASS  upgrading the two-window fixture brings both tabs back together")
    d.run("window.minimize()")
    d.until("window.windowState===window.STATE_MINIMIZED")
    subprocess.run([launcher], check=True, timeout=60)
    d.until("window.windowState!==window.STATE_MINIMIZED")
    for args in [(), ("-os-restarted",), ("-os-autostart",)]:
        subprocess.run([host, "-app", config, *args], check=True, timeout=60)
    two_sites(d, 1)
    windows(d, 1)
    print("PASS  minimized restore, direct handoff, restart handoff and startup handoff")
    external = TEST + "external"
    subprocess.run([launcher, "--open", external], check=True, timeout=60)
    d.until("window.gBrowser.currentURI.spec===" + repr(external), timeout=55)
    assert len(ready(d, 1)[0]["tabs"]) == 3
    d.run("window.gBrowser.removeTab(window.gBrowser.selectedTab,{animate:false})")
    two_sites(d, 1)
    d.run("""Services.prefs.setBoolPref('vesper.keepWindowLayout', true);
             document.getElementById('cmd_newNavigator').doCommand()""")
    ready(d, 2)
    windows(d, 2)
    quit_browser(d)
    d = start()
    restored = ready(d, 2)
    assert sorted(len(item["tabs"]) for item in restored) == [1, 2], restored
    windows(d, 2)
    print("PASS  link handoff, new window command and opt-in separate window layout")
    d.run("Services.prefs.clearUserPref('vesper.keepWindowLayout')")
    d = start(restart=close_for_restart(d), burst=3)
    two_sites(d, 1)
    windows(d, 1)
    print("PASS  Windows registered restart plus three shortcut launches produced one visible window")
    d = repeat_recovery(d)
    d.run("""Services.prefs.setIntPref('browser.startup.page',1);
             Services.prefs.setStringPref('browser.startup.homepage','about:home')""")
    d = start(restart=close_for_restart(d))
    assert ready(d, 1)[0]["tabs"] == [["about:home", False]]
    d.until("!!document.querySelector('input#search')", timeout=60, content=True)
    windows(d, 1)
    print("PASS  Home setting after Windows restart, one working Home search box")
    d.run("""Services.prefs.setIntPref('browser.startup.page',3);
             document.getElementById('cmd_newNavigator').doCommand()""")
    ready(d, 2)
    quit_browser(d)
    d = start(burst=3)
    result = ready(d, 1)
    assert len(result[0]["tabs"]) == 1 and result[0]["selected"] in ("about:newtab","about:home")
    windows(d, 1)
    print("PASS  two saved empty windows and four simultaneous launches restored just one Home")
    d = large_session(d)
    subprocess.run([launcher, "--private"], check=True, timeout=60)
    d.until(WINDOWS + ".filter(w=>w.gBrowserInit?.delayedStartupFinished).length===2", timeout=60)
    assert d.run("return " + WINDOWS + ".filter(w=>w.PrivateBrowsingUtils.isWindowPrivate(w)).length===1")
    windows(d, 1)
    quit_browser(d)
    print("PASS  an explicit private session is a separate window")


if __name__ == "__main__":
    if not (__debug__ and os.name == "nt" and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
            and os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("GITHUB_REPOSITORY") == REPO):
        raise SystemExit("Only run this test on a fresh GitHub-hosted Windows VM")
    print(platform.platform(), platform.python_version())
    tmp = Path(os.environ["RUNNER_TEMP"]) / "VesperArtifacts"
    tmp.mkdir()
    roaming = Path(os.environ["APPDATA"]) / "Vesper"
    local = Path(os.environ["LOCALAPPDATA"]) / "Vesper"
    install = local.parent / "Programs/Vesper Browser"
    shortcut = roaming.parent / "Microsoft/Windows/Start Menu/Programs/Vesper Browser.lnk"
    download = Path.home() / "Downloads/VesperReleaseTest"
    download.parent.mkdir(exist_ok=True)
    launcher = install / "Vesper.exe"
    host = install / "Core/Vesper.exe"
    config = install / "Core/browser/application.ini"
    for path in [roaming, local, install, shortcut, download]:
        assert not path.exists(), "Fresh installation and test profile required"
    with socket.socket() as test:
        test.bind(("127.0.0.1", 2828))

    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
    kernel.OpenProcess.restype = w.HANDLE
    kernel.GetApplicationRestartSettings.argtypes = [w.HANDLE, w.LPWSTR, w.LPDWORD, w.LPDWORD]
    kernel.GetApplicationRestartSettings.restype = c.c_long
    kernel.WaitForSingleObject.argtypes = [w.HANDLE, w.DWORD]
    kernel.WaitForSingleObject.restype = w.DWORD
    kernel.CloseHandle.argtypes = [w.HANDLE]
    user = c.WinDLL("user32", use_last_error=True)
    enum_proc = c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    user.EnumWindows.argtypes = [enum_proc, w.LPARAM]
    user.GetWindowThreadProcessId.argtypes = [w.HWND, w.LPDWORD]
    user.IsWindowVisible.argtypes = [w.HWND]
    user.GetPropW.argtypes = [w.HWND, w.LPCWSTR]
    user.GetPropW.restype = w.HANDLE
    setup = package("0.6.0/Vesper-0.6.0-Setup-x64.exe",
                    "e86254a7bac5f9791c35e36d1782b75d53156bd694718dd8327d49fd3e3e4fa4")
    archive = package("0.7.0/Vesper-0.7.0-Update-x64.zip",
                      "50d2dcef98564e39b34623b1b24e0f4bb57ac999d3e0771ec4b867857ade941a")
    manifest = package("0.7.0/Application-SHA256.txt",
                       "8598af4a93834db9ca7e48cc6f0bf3a5fa6752406f81ceddeb6c1eaee3a1d34a")
    upgrade = tmp / "Vesper-0.7.0-Update-x64.exe"
    with zipfile.ZipFile(archive) as z:
        upgrade.write_bytes(z.read(upgrade.name))
    assert sha(upgrade) == "3bca3c71187d3cb7943b5459554f4e8c430d0a9a035465be5c3effdfd99ddaa3"
    check_exe(setup)
    assert launcher.is_file() and shortcut.is_file()
    os.environ.update(TEST_PORT="2828", MOZ_MARIONETTE="1", MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1")
    with ThreadingHTTPServer(("127.0.0.1", 18560), Site) as fixture:
        threading.Thread(target=fixture.serve_forever, daemon=True).start()
        try:
            seed()
            patch()
            check_launches()
        finally:
            fixture.shutdown()
