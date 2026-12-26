"""Send synthetic typing and pastes to the loopback test page and URL bar.
Run only against a fresh test profile and separate X server."""
import os,subprocess,sys,time,json
from driver import Driver
if os.getenv("VESPER_ISOLATED_TEST") != "1":
    raise RuntimeError("Run in a dedicated, disposable display")
def keys(*what):
    subprocess.run(["xdotool","key","--delay","0",*what],check=True)
with Driver() as d:
    expected="http://127.0.0.1:18558/typing"
    assert d.run("return window.gBrowser.currentURI.spec")==expected
    d.run("window.focus(); window.gBrowser.selectedBrowser.focus()")
    d.run('Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString("sample");')
    time.sleep(.18)
    failures=[]
    n=int(sys.argv[1]) if len(sys.argv)>1 else 12
    commands=["ctrl+l","alt+d"]
    for i in range(n):
        shortcut=commands[(i//2)%2]
        paste=i%2==1
        d.run("""if(window.gBrowser.currentURI.spec!==arguments[0])throw Error('wrong fixture');
               if(window.gURLBar.view.isOpen) window.gURLBar.view.close();
               window.gURLBar.handleRevert();window.gBrowser.selectedBrowser.focus()""",expected)
        assert d.run("""let input=document.querySelector('#target');input.value="";input.focus();
             document.documentElement.dataset.lasttyped='';
             if(!window.installed){
               window.installed=true;
               input.addEventListener('keydown',e=>{if(e.key.length===1 && !e.ctrlKey && !e.metaKey && !e.altKey) document.documentElement.dataset.lasttyped+=e.key});
               input.addEventListener('paste',()=>document.documentElement.dataset.lasttyped+='paste');
             }
             return document.activeElement===input""",content=True)
        time.sleep(.055)
        keys(shortcut,*(["ctrl+v"] if paste else list("sample")))
        time.sleep(.175)
        url=d.run("return [window.gURLBar.value,document.activeElement?.id]")
        page=d.run("return [document.querySelector('#target').value,document.documentElement.dataset.lasttyped]",content=True)
        if url[0]!="sample" or any(page):
            failures.append([i,shortcut,paste,url,page])
        keys("Escape")
        time.sleep(.06)
    print(json.dumps({"n":n,"failed":len(failures),"first":failures[:6]}))
    sys.exit(1 if failures else 0)
