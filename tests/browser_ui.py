"""Release UI regression checks for an isolated 100% scale Windows test profile.
Start fixture.py on 18560. Use one normal tab and a fresh bookmarks toolbar.
"""
import os
from driver import Driver

SITE="http://www.vesper.localhost:18560/typing"
ITEMS='#PlacesToolbarItems > .bookmark-item[scheme]'
PAGE='window.gBrowser.selectedBrowser.contentDocument'


def run(d):
    assert d.run('return window.gBrowser.tabs.length===1 && window.devicePixelRatio===1 && Services.appinfo.OS==="WINNT"')
    d.run('''window.maximize();
      Services.prefs.setStringPref("browser.toolbars.bookmarks.visibility","always");
      Services.prefs.setBoolPref("vesper.bookmarkIcons",true);
      window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
        {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})});''',SITE)
    d.until("window.gBrowser.currentURI.spec==='"+SITE+"' && !window.gBrowser.selectedTab.hasAttribute('busy')")
    ids=d.run('''const [url,done]=arguments;
      const {PlacesUtils:{bookmarks:b}}=ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
      (async()=>{
        let guids=[];
        for (let i=0;i<4;i++) {
          const item=await b.insert({parentGuid:b.toolbarGuid,index:i,url:url+(i?"?tab="+i:""),title:"Bookmark "+i});
          guids.push(item.guid);
        }
        return guids;
      })().then(done,e=>done(String(e)));''',SITE,wait=True)
    assert isinstance(ids,list) and len(ids)==4,ids
    try:
        d.until("document.querySelector('"+ITEMS+"[vesper-current]')?.getBoundingClientRect().width===38")
        data=d.run('''const items=[...document.querySelectorAll(arguments[0])].slice(0,4);
          return items.map(e=>{const r=e.getBoundingClientRect(), icon=e.querySelector(".toolbarbutton-icon").getBoundingClientRect();
            return [r.x,r.width,icon.x,icon.width,e.hasAttribute("vesper-current"),
              e.querySelector(".toolbarbutton-text").getBoundingClientRect().width]})''',ITEMS)
        print("Compact bookmarks",data)
        assert len(data)==4 and 0<=data[0][0]<=14 and data[0][4]
        for index,(x,width,ix,iw,current,title) in enumerate(data):
            assert x==data[0][0]+index*40 and width==38 and not title
            assert not iw or (iw==16 and abs(ix+8-(x+19))<=1)
            assert current==(index==0)
        assert d.run('''return ["taskbar-tabs-button","picture-in-picture-button","split-view-button"]
          .every(id=>!document.getElementById(id)?.getBoundingClientRect().width)''')
        d.run('Services.prefs.setBoolPref("vesper.bookmarkIcons",false)')
        d.until("document.querySelector('"+ITEMS+" .toolbarbutton-text').getBoundingClientRect().width>20")
        d.run('Services.prefs.setBoolPref("vesper.bookmarkIcons",true)')
        d.run("window.BrowserCommands.downloadsUI()")
        d.until("window.gBrowser.currentURI.spec==='about:downloads' && "+PAGE+"?.getElementById('vs-files-info')")
        assert d.run("return window.gBrowser.tabs.length")==2
        d.run("window.gBrowser.selectedTab=window.gBrowser.tabs[0];window.BrowserCommands.downloadsUI()")
        d.until("window.gBrowser.currentURI.spec==='about:downloads'")
        assert d.run("return window.gBrowser.tabs.length")==2
        assert not d.run('return !!Services.wm.getMostRecentWindow("Places:Organizer")')
        assert d.run("return "+PAGE+".getElementById('vs-files-private').hidden")
        themes=d.run('return Object.keys(ChromeUtils.importESModule("resource:///modules/vesper/Themes.sys.mjs").themes)')
        assert len(themes)>=8
        for theme in themes:
            d.run("Services.prefs.setStringPref('vesper.theme',arguments[0])",theme)
            d.until(PAGE+".documentElement.getAttribute('vesper-prefs-theme')==='"+theme+"'")
            assert d.run("return "+PAGE+".documentElement.scrollWidth<="+PAGE+".documentElement.clientWidth")
        d.run("Services.prefs.clearUserPref('vesper.theme')")
        d.run('''const d=window.gBrowser.selectedBrowser.contentDocument;
          const input=d.getElementById("vs-files-query");
          input.value="a-very-rare-download-123456789";
          input.dispatchEvent(new d.defaultView.Event("input",{bubbles:true}));''')
        d.until("!"+PAGE+".getElementById('vs-files-empty').hidden && !"+PAGE+".getElementById('vs-files-reset').hidden")
        d.run(PAGE+".getElementById('vs-files-reset').click()")
        d.until("!"+PAGE+".getElementById('vs-files-query').value")
        print("Downloads tab reuse, filters and themes",themes)
        d.run("window.gBrowser.removeTab(window.gBrowser.selectedTab,{animate:false})")
        d.until("window.gBrowser.tabs.length===1")
        d.run('window.gBrowser.selectedBrowser.loadURI(Services.io.newURI("about:home"), {triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()})')
        d.until("window.gBrowser.currentURI.spec==='about:home'")
    finally:
        d.run('''const [ids,done]=arguments;
          const {PlacesUtils:{bookmarks:b}}=ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
          Promise.all(ids.map(id=>b.remove(id))).then(()=>done(true),()=>done(false))''',ids,wait=True)


if __name__=="__main__":
    if os.environ.get("VESPER_ISOLATED_TEST")!="1":
        raise RuntimeError("Disposable profile only")
    with Driver() as d:
        run(d)
