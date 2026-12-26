"""Controlled Windows build memory workload on Wine. Only use disposable profiles.

Run with VESPER_ISOLATED_TEST=1 TEST_PORT=<Marionette> on a fresh one-tab
browser, no other browser on the same Wine test prefix. Measure whole-group
Linux PSS and Gecko memory reports, without forced GC or memory pressure.
"""
import argparse
import collections
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from driver import Driver

PORT=18660
BODY=b"""<!doctype html><meta charset="utf-8"><title>Reading</title>
<style>body{font:16px sans-serif;margin:60px auto;max-width:860px}
section{padding:12px;border-bottom:1px solid #bbb}h1{font:44px serif}</style>
<h1>Reading list</h1>
<script>
window.sample=new Uint8Array(2*1024*1024).fill(9);
for(let i=1;i<=400;i++){
 const row=document.body.appendChild(document.createElement('section'));
 row.appendChild(document.createElement('b')).textContent='Chapter '+i;
 row.appendChild(document.createElement('p')).textContent='A single local document for repeatable use across browser builds.';
}
document.title="Bench "+location.pathname.slice(1);
</script>"""

class Page(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type","text/html; charset=utf-8")
        self.send_header("Content-Length",str(len(BODY)))
        self.end_headers()
        self.wfile.write(BODY)

def pss():
    total=0
    count=0
    for current in Path("/proc").glob("[0-9]*"):
        try:
            exe=(current/"cmdline").read_bytes().split(b"\0")[0].lower().replace(b"\\",b"/")
            if not exe.endswith((b"/vesper.exe",b"/firefox.exe")):continue
            if b"WINEPREFIX="+os.fsencode(os.environ['WINEPREFIX']) not in (current/"environ").read_bytes().split(b"\0"):continue
            values=(current/"smaps_rollup").read_text().splitlines()
            total+=int(next(line.split()[1] for line in values if line.startswith('Pss:')))
            count+=1
        except (OSError, StopIteration):
            continue
    if not count:raise RuntimeError("No benchmark processes in this prefix")
    return [round(total/1024,2),count]

def sample(d,phase,settle=5):
    time.sleep(settle)
    measurements=[]
    for _ in range(3):
        measurements.append(pss())
        time.sleep(.28)
    result=d.run('''const done=arguments[0];
    const m=Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
    const totals={};
    ChromeUtils.requestProcInfo().then(({children})=>{
      const groups=new Map(children.map(p=>[p.pid,p.type]));
      const counts={};
      for (const info of children) counts[info.type]=(counts[info.type]||0)+1;
      m.getReports((p,path,kind,unit,amount)=>{
        if (unit || !(path==="heap-allocated" || (kind===0 && path.startsWith("explicit/")))) return;
        const category=p ? (groups.get(Number(/pid (\\d+)/.exec(p)?.[1]))||"other") : "parent";
        totals[category]=(totals[category]||0)+amount;
      },null,()=>done({counts,totals,pages:window.gBrowser.tabs.length,
        loaded:Array.from(window.gBrowser.tabs).filter(t=>t.linkedPanel).length,
        isolation:window.gFissionBrowser??Services.appinfo.fissionAutostart}),null,true);
    }).catch(e=>done({error:String(e)}))''',wait=True)
    if 'error' in result:raise RuntimeError(result['error'])
    result['phase']=phase
    result['reportsMiB']=round(sum(result['totals'].values())/2**20,1)
    result['totals']={k:round(v/2**20,1) for k,v in result['totals'].items()}
    result['pssMiB'],result['processes']=sorted(measurements)[1]
    print(json.dumps(result),flush=True)

def workload(d,mode):
    assert d.run("return window.gBrowser.tabs.length===1 && Services.appinfo.OS==='WINNT'")
    d.run("window.maximize()")
    time.sleep(1)
    print(json.dumps(d.run('''return {dimensions:[window.innerWidth,window.innerHeight,window.devicePixelRatio],
      engine:Services.appinfo.version,application:Services.appinfo.name,build:Services.appinfo.appBuildID}''')),flush=True)
    sample(d,"home",6)
    base="http://s1.localhost:18660/1"
    d.run('''window.gBrowser.selectedBrowser.loadURI(Services.io.newURI(arguments[0]),
         {triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({})})''',base)
    d.until('window.gBrowser.selectedTab.label==="Bench 1"',timeout=22)
    n=1
    for amount in [3,16]:
        while n<amount:
            n+=1
            host=1 if mode=="same" else 1+(n-1)%6
            url=f'http://s{host}.localhost:{PORT}/{n}'
            d.run('window.gBrowser.addWebTab(arguments[0],{skipAnimation:true,inBackground:true})',url)
            time.sleep(.13)
        d.until('Array.from(window.gBrowser.tabs).every(t=>t.label.startsWith("Bench ") && !t.hasAttribute("busy"))',timeout=50)
        sample(d,str(amount),6)
    if mode=="sleep":
        slept=d.run('''const done=arguments[0];
              ChromeUtils.importESModule("resource:///modules/vesper/Memory.sys.mjs")
                .sweep(window,Date.now()+2*60*60*1000).then(done,err=>done(String(err)))''',wait=True)
        assert slept==15, slept
        sample(d,'rested',10)
        d.run('window.gBrowser.selectedTab=window.gBrowser.tabs[1]')
        d.until('window.gBrowser.currentURI.spec.endsWith("/2") && window.gBrowser.selectedTab.label==="Bench 2" && !window.gBrowser.selectedTab.hasAttribute("pending")')
        d.run('window.gBrowser.selectedTab=window.gBrowser.tabs[0]')
    d.run('''const b=window.gBrowser;
      for(const tab of Array.from(b.tabs).slice(1))b.removeTab(tab,{animate:false})''')
    sample(d,"after-close",8)

if __name__=="__main__":
    if os.environ.get("VESPER_ISOLATED_TEST")!="1": raise RuntimeError("Disposable test profile only")
    p=argparse.ArgumentParser()
    p.add_argument('mode',choices=['same','mixed','sleep'],default='mixed',nargs='?')
    args=p.parse_args()
    with ThreadingHTTPServer(("127.0.0.1",PORT),Page) as web, Driver(timeout=75) as browser:
        threading.Thread(target=web.serve_forever,daemon=True).start()
        workload(browser,args.mode)
