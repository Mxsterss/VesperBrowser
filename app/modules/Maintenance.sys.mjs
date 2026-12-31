// The only entry points that request the network are check() and download().
// Neither startup, a settings visit, a timer, nor reading a receipt calls them.
import {publicKey,paths,magic,repository} from "resource:///modules/vesper/UpdateKey.sys.mjs";
import {parseSigned,toHex,chunkSize} from "resource:///modules/vesper/UpdateManifest.sys.mjs";
import {setTimeout,clearTimeout} from "resource://gre/modules/Timer.sys.mjs";
import {PrivateBrowsingUtils} from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

const feed="https://raw.githubusercontent.com/"+repository+"/";
// Vesper 0.6 pins the first publisher key. Leave that signed feed intact.
// The offline upgrade and fresh installs start with this second key.
const channel="/updates/v2/";
const head="https://api.github.com/repos/"+repository+"/commits/main";
const trust={publicKey,paths,magic};
const workPref="vesper.update.work";
const localBuild=Services.appinfo.appBuildID;
const version="@@VERSION@@";
export const repositoryURL="https://github.com/"+repository;
const listeners=new Set();
let state=Object.freeze({phase:"idle",version,localBuild});
let candidate=null, controller=null, stage=null, process=null;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const file=path=>{const item=Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);item.initWithPath(path);return item;};
const appPath=()=>Services.dirsvc.get("GreD",Ci.nsIFile).parent.path;
const current=()=>PathUtils.join(appPath(),"Vesper.exe");

class Message extends Error {}
function publish(phase,info={}) {
  state=Object.freeze({version,localBuild,phase,...info});
  for(const fn of listeners) {
    try{fn(state);}catch{listeners.delete(fn);}
  }
}
function failure(e) {
  if (controller?.signal.aborted)publish("idle");
  else publish("error",{message:e instanceof Message?e.message:
    "Vesper couldn’t verify this update. No installed files have changed."});
}
function stageFile(dir,name){return PathUtils.join(dir.path,name);}
function part(dir,i){return stageFile(dir,"part-"+i+".dat");}
function createWork() {
  const dir=Services.dirsvc.get("TmpD",Ci.nsIFile);
  dir.append("Vesper-Update-"+Services.uuid.generateUUID().toString().slice(1,-1));
  dir.create(Ci.nsIFile.DIRECTORY_TYPE,0o700);
  if(dir.isSymlink())throw new Error("Unsafe staging directory");
  Services.prefs.setStringPref(workPref,dir.leafName);
  return dir;
}
async function clean(dir) {
  if(!dir || !/^Vesper-Update-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(dir.leafName))return;
  try {
    if(dir.exists()){
      if(!dir.isDirectory() || dir.isSymlink())return;
      const files=await IOUtils.getChildren(dir.path);
      for(const path of files) {
        const leaf=PathUtils.filename(path);
        if(!/^(?:part-\d{1,3}\.dat|VesperUpdate\.exe|stable\.v1|cancel|approved|ready)$/.test(leaf))continue;
        const item=file(path);
        if(item.isFile() && !item.isSymlink())item.remove(false);
      }
      dir.remove(false);
    }
    if(Services.prefs.getStringPref(workPref,"")===dir.leafName)Services.prefs.clearUserPref(workPref);
  }catch{/* If the worker is exiting, retry on a subsequent normal launch. */}
}
export async function cleanPreviousWork(){
  const leaf=Services.prefs.getStringPref(workPref,"");
  if(!leaf || stage || !/^Vesper-Update-[a-f0-9-]{36}$/i.test(leaf))return;
  const dir=Services.dirsvc.get("TmpD",Ci.nsIFile);
  dir.append(leaf);
  // A successful helper can still own its image as the browser starts.
  await clean(dir);
}
async function collect(stream,maximum,onData) {
  if(!stream)throw new Error("Missing stream");
  const reader=stream.getReader();
  const output=new Uint8Array(maximum);
  let offset=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(offset+value.byteLength>maximum)throw new Message("The release file exceeded its expected size. No changes were made.");
      output.set(value,offset);
      offset+=value.byteLength;
      onData?.(offset);
    }
    return output.subarray(0,offset);
  }finally{
    try{await reader.cancel();}catch{}
    reader.releaseLock();
  }
}
async function requestOnce(url,maximum,onData,signal) {
  const cancel=new AbortController();
  const stop=()=>cancel.abort();
  if(signal.aborted)stop();
  signal.addEventListener("abort",stop,{once:true});
  const timeout=setTimeout(stop,45000);
  try{
    const response=await fetch(url,{
      headers:{Accept:url===head?"application/vnd.github.sha":"application/octet-stream"},
      credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal:cancel.signal,
    });
    if(!response.ok)try{await response.body?.cancel();}catch{}
    if(response.status===404 && url.endsWith(channel+"stable.v1"))
      throw new Message("This push doesn’t include a signed Windows release yet.");
    if([403,429].includes(response.status))throw new Message("GitHub is limiting requests. Please check again later.");
    if([408,500,502,503,504].includes(response.status)){
      const after=Number(response.headers.get("Retry-After"));
      if(after>15 || !Number.isFinite(after))throw new Message("GitHub is busy. Please try again later.");
      const temporary=new Error("Temporary server error");
      temporary.after=after*1000;
      throw temporary;
    }
    if(!response.ok)throw new Message("GitHub couldn’t provide this release. Check again later.");
    const data=await collect(response.body,maximum,onData);
    if(onData && data.length!==maximum)throw new Error("Interrupted transfer");
    return data;
  }finally{
    clearTimeout(timeout);
    signal.removeEventListener("abort",stop);
  }
}
// Bounded retries belong to the current button press only. Never start a
// fresh check, change commits or repeat signature failures. Only the
// interrupted chunk is fetched again. Cancel also interrupts the backoff.
async function request(url,maximum,onData) {
  const signal=controller.signal;
  for(let attempt=0;!signal.aborted;attempt++){
    try{
      const data=await requestOnce(url,maximum,onData,signal);
      if(state.retrying)publish(state.phase,{...state,retrying:false});
      return data;
    }catch(e){
      if(signal.aborted || e instanceof Message)throw e;
      if(attempt>=4)throw new Message("Couldn’t reach the release on GitHub. Check your connection and try again.");
      publish(state.phase,{...state,retrying:true});
      await new Promise(resolve=>{
        const finish=()=>{
          clearTimeout(timer);
          signal.removeEventListener("abort",finish);
          resolve();
        };
        const timer=setTimeout(finish,Math.max(e.after||0,900*2**attempt));
        signal.addEventListener("abort",finish,{once:true});
        if(signal.aborted)finish();
      });
    }
  }
  throw new Error("Cancelled");
}
function detail() {
  const {manifest,commit,changed,total}=candidate;
  return {target:manifest.version,commit,count:changed.length,total,
          changes:manifest.changes,heading:manifest.heading};
}
export function watch(fn) {
  listeners.add(fn);fn(state);
  return ()=>listeners.delete(fn);
}
export function cancel(){
  if(controller)controller.abort();
}
export async function check(win) {
  if(controller || stage || process)return;
  controller=new AbortController();
  candidate=null;
  publish("checking");
  try{
    const raw=new TextDecoder().decode(await request(head,1024)).trim();
    const commit=/^[0-9a-f]{40}$/.test(raw)?raw:JSON.parse(raw).sha;
    if(!/^[0-9a-f]{40}$/.test(commit))throw new Error("Wrong revision");
    const bytes=await request(feed+commit+channel+"stable.v1",32768);
    const manifest=await parseSigned(bytes,win.crypto,trust);
    if(controller.signal.aborted)throw new Error();
    if(manifest.build<=localBuild) {
      const currentNotes=manifest.build===localBuild && manifest.version===version ?
        {target:manifest.version,heading:manifest.heading,changes:manifest.changes}:{};
      publish("current",{commit,older:manifest.build<localBuild,...currentNotes});
      return;
    }
    publish("comparing",{target:manifest.version,commit});
    const root=appPath();
    const changed=[];
    let total=0;
    for(const entry of manifest.files) {
      if (controller.signal.aborted)throw new Error();
      const path=PathUtils.join(root,...entry.name.split("/"));
      if(!await IOUtils.exists(path))throw new Message("An application file is missing. Vesper can’t safely update this installation.");
      if(await IOUtils.computeHexDigest(path,"sha256")===entry.hash)continue;
      if(!entry.transfer)throw new Message("Your installed files differ from this release’s base. The update stopped before changing anything.");
      changed.push(entry);
      total+=entry.transfer;
    }
    if(controller.signal.aborted || !changed.length)throw new Error("No update requested");
    candidate={bytes,commit,manifest,changed,total};
    publish("available",detail());
  }catch(e){failure(e);}
  finally{controller=null;}
}
async function unpack(win,entry,downloaded) {
  const {commit}=candidate;
  const buffer=new Uint8Array(entry.transfer);
  for(let i=0,offset=0;offset<buffer.length;i++){
    const amount=Math.min(chunkSize,buffer.length-offset);
    const data=await request(feed+commit+channel+"objects/"+entry.object+"."+i+".vup",
      amount,n=>downloaded(offset+n));
    if(data.length!==amount)throw new Error("Short update");
    buffer.set(data,offset);offset+=amount;
  }
  const hash=async data=>toHex(await win.crypto.subtle.digest("SHA-256",data));
  if(await hash(buffer)!==entry.object)throw new Error("Wrong compressed object");
  const stream=new win.Blob([buffer]).stream().pipeThrough(new win.DecompressionStream("gzip"));
  const out=await collect(stream,entry.size);
  if(out.length!==entry.size || await hash(out)!==entry.hash)throw new Error("Wrong program file");
  return out;
}
export async function download(win) {
  if(!candidate || controller || stage || process || state.phase!=="available")return;
  controller=new AbortController();
  let dir=null;
  try{
    const info=detail();
    let completed=0,previous=-1;
    const progress=n=>{
      const ratio=Math.floor((completed+n)*1000/info.total);
      if(ratio<=previous)return;
      previous=ratio;
      publish("downloading",{...info,received:completed+n});
    };
    progress(0);
    dir=createWork();
    await IOUtils.write(stageFile(dir,"stable.v1"),candidate.bytes,{noOverwrite:true});
    for(const entry of candidate.changed){
      const data=await unpack(win,entry,progress);
      if(controller.signal.aborted)throw new Error();
      await IOUtils.write(part(dir,entry.index),data,{noOverwrite:true});
      completed+=entry.transfer;
      if(controller.signal.aborted)throw new Error();
    }
    publish("verifying",info);
    for(const entry of candidate.changed){
      const path=part(dir,entry.index);
      if(controller.signal.aborted || await IOUtils.computeHexDigest(path,"sha256")!==entry.hash)throw new Error();
    }
    if(controller.signal.aborted)throw new Error("Cancelled");
    stage=dir;
    publish("ready",info);
  }catch(e){await clean(dir);failure(e);candidate=null;}
  finally{controller=null;}
}
export async function discard(){
  if(process || controller)return;
  const dir=stage;
  stage=null;candidate=null;
  publish("idle");
  await clean(dir);
}

export async function restart(win) {
  if(!stage || !candidate || process || !["ready","deferred"].includes(state.phase))return;
  const info=detail(),dir=stage;
  publish("closing",info);
  let approved=false;
  const grant=()=>{
    Services.obs.removeObserver(grant,"quit-application-granted");
    file(stageFile(dir,"approved")).create(Ci.nsIFile.NORMAL_FILE_TYPE,0o600);
    // Only this update restart restores the current session. Keep the
    // user's chosen startup mode for every subsequent normal launch.
    Services.prefs.setBoolPref("browser.sessionstore.resume_session_once",true);
    approved=true;
  };
  try{
    if(PrivateBrowsingUtils.isWindowPrivate(win) || Array.from(Services.wm.getEnumerator("navigator:browser")).some(w=>PrivateBrowsingUtils.isWindowPrivate(w)))
      throw new Message("Close private windows first. Private tabs can’t be restored after an update.");
    const {Downloads}=ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
    const all=await (await Downloads.getList(Downloads.ALL)).getAll();
    if(all.some(item=>!item.stopped))throw new Message("Wait for active downloads to finish or pause them before restarting.");
    if(!win.canQuitApplication(undefined,"menuitem"))throw new Message("Restart cancelled. Your update is still ready.");
    const helper=stageFile(dir,"VesperUpdate.exe");
    await IOUtils.copy(current(),helper,{noOverwrite:true});
    process=Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
    process.init(file(helper));
    process.runwAsync(["--apply-update",String(Services.appinfo.processID)],2);
    for(let step=0;step<200;step++){
      if(!process.isRunning)throw new Error("Update helper failed");
      if(await IOUtils.exists(stageFile(dir,"ready")))break;
      await pause(50);
    }
    if(!await IOUtils.exists(stageFile(dir,"ready")))throw new Error("Update helper timed out");
    Services.obs.addObserver(grant,"quit-application-granted");
    Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
    if(!approved) {
      try{Services.obs.removeObserver(grant,"quit-application-granted");}catch{}
      throw new Message("Restart was cancelled. Check your tabs for unsaved work.");
    }
  }catch(e){
    if(approved)return;
    if(!process && e instanceof Message){
      publish("deferred",{...info,message:e.message});return;
    }
    try{Services.obs.removeObserver(grant,"quit-application-granted");}catch{}
    try{await IOUtils.write(stageFile(dir,"cancel"),new Uint8Array([1]),{noOverwrite:true});}catch{}
    for(let i=0;i<20 && process?.isRunning;i++)await pause(100);
    process=null;stage=null;candidate=null;
    await clean(dir);
    failure(e);
  }
}

export async function receipt(win) {
  const path=PathUtils.join(appPath(),"Vesper.notes");
  if(!await IOUtils.exists(path))return null;
  const item=file(path);
  if(!item.isFile() || item.isSymlink() || item.fileSize>32768)return null;
  const raw=await IOUtils.read(path);
  const signed=await parseSigned(raw,win.crypto,trust);
  if(signed.build!==localBuild || signed.version!==version)return null;
  return {heading:signed.heading,changes:signed.changes,version,acknowledge:()=>IOUtils.remove(path)};
}

// Startup performs only local work. A receipt exists exclusively after a
// successful built-in update. In particular WebSetup never creates one.
let startupHandled=false;
export async function showReceipt(win) {
  if(startupHandled || PrivateBrowsingUtils.isWindowPrivate(win) ||
     !win.toolbar.visible || win.document.documentElement.hasAttribute("chromehidden"))return;
  startupHandled=true;
  try{
    await cleanPreviousWork();
    const result=await receipt(win);
    if(!result)return;
    const {SessionStore}=ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
    await SessionStore.promiseAllWindowsRestored;
    if(win.closed || !win.gBrowser) {startupHandled=false;return;}
    const {heading,changes,version}=result;
    const tabs=win.gBrowser;
    const home=tab=>!tab.closing && ["about:home","about:newtab"].includes(tab.linkedBrowser.currentURI?.specIgnoringRef);
    // At delayed startup a restored tab can still be the temporary blank
    // document. Let it resolve before deciding whether Home needs a tab.
    for(let n=0;n<32 && !win.closed && tabs.currentURI?.specIgnoringRef==="about:blank";n++)await pause(80);
    if(win.closed){startupHandled=false;return;}
    const target=home(tabs.selectedTab)?tabs.selectedTab:
      Array.from(tabs.visibleTabs).find(t=>!t.pinned && home(t)) || tabs.addTrustedTab("about:newtab");
    tabs.selectedTab=target;
    const browser=target.linkedBrowser;
    for(let n=0;n<80 && !win.closed && target===tabs.selectedTab;n++) {
      const doc=browser.browsingContext?.currentWindowGlobal;
      if(doc && home(target) && ["about:newtab","about:home"].includes(doc.documentURI?.specIgnoringRef)){
        try{
          const actor=doc.getActor("VesperHome");
          if(await actor.sendQuery("WhatChanged",{heading,changes,version})){
            await result.acknowledge();
            return;
          }
        }catch{/* An initial blank document may still be changing processes. */}
      }
      await pause(125);
    }
    startupHandled=false;
  }catch(e){console.warn("Vesper couldn’t show the local release notes",e);}
}
