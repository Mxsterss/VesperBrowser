"""Check the real Extensions panel and a user-installed WebExtension.

Requires one normal tab, 100% scale, signed uBlock Origin (unpinned), the
loopback fixture on 18560 and a disposable isolated Wine test desktop.
No add-ons are downloaded or installed by this script.
"""
import json
import os
import time

from driver import Driver
from window_controls import native, key


def run(d):
    assert d.run('''return Services.appinfo.OS==="WINNT" &&
        window.devicePixelRatio===1 && window.gBrowser.tabs.length===1''')
    results={}
    def click(selector, delay=.27):
        xy=d.run('''const e=document.querySelector(arguments[0]),r=e?.getBoundingClientRect();
            return r?.width && r.height ? [Math.round(window.mozInnerScreenX+r.x+r.width/2),
                Math.round(window.mozInnerScreenY+r.y+r.height/2)] : null''',selector)
        assert xy,selector
        native("mousemove",*xy,"click",1)
        time.sleep(delay)

    def panel():
        click("#unified-extensions-button")
        d.until('document.querySelector("#vesper-extension-add")?.getBoundingClientRect().width>0')

    def check_popup():
        d.until('''document.querySelector("#customizationui-widget-panel")?.state==="open" &&
            Array.from(document.querySelectorAll("#customizationui-widget-panel browser"))
            .some(b=>b.currentURI?.schemeIs("moz-extension") &&
                WebExtensionPolicy.getByURI(b.currentURI)?.id==="uBlock0@raymondhill.net")''')
        key("Escape")
        d.until('document.querySelector("#customizationui-widget-panel")?.state!=="open"')

    url="http://127.0.0.1:18560/filter"
    d.run('''window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
        {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})})''',url)
    d.until('window.gBrowser.currentURI.spec==='+json.dumps(url))
    d.until('''document.readyState==="complete" &&
        document.querySelector("#control")?.textContent==="Control script loaded."''',content=True)
    assert d.run('return document.querySelector("#ad").textContent',content=True)=="Ad script blocked."
    results["filtering"]="pass"
    widget="#unified-extensions-area #ublock0_raymondhill_net-browser-action"
    pinned='#vesper-pinned-extensions .vesper-ext-run[label="uBlock Origin"]'
    panel()
    click(widget+" .unified-extensions-item-action-button")
    check_popup()
    panel()
    click(widget+" .unified-extensions-item-menu-button")
    click("#unified-extensions-context-menu .unified-extensions-context-menu-pin-to-toolbar")
    panel()
    click(pinned)
    check_popup()
    panel()
    click(pinned+" + .vesper-ext-unpin")
    panel()
    assert d.run("return !!document.querySelector(arguments[0])",widget)
    results["actions"]="popup, pin, pinned popup, unpin"
    for selector,location in (("#vesper-extension-add","about:preferences#vesper-extensions"),
                              ("#unified-extensions-manage-extensions","about:addons")):
        click(selector)
        d.until('window.gBrowser.currentURI.spec.startsWith('+json.dumps(location)+')')
        d.until("!window.gBrowser.selectedTab.hasAttribute('busy') && " +
                "window.gBrowser.tabContainer.tabAnimationsInProgress===0")
        d.until("document.readyState==='complete'",content=True)
        results[location]="pass"
        click("#tabbrowser-tabs .tabbrowser-tab[selected] .tab-close-button",.36)
        d.until("window.gBrowser.tabs.length===1")
        if selector=="#vesper-extension-add":
            panel()
    return results


if __name__=="__main__":
    if os.getenv("VESPER_ISOLATED_TEST")!="1":
        raise RuntimeError("Run only in an isolated test display and profile")
    with Driver() as browser:
        print(json.dumps(run(browser)))
