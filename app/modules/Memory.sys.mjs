// Keep Vesper's time-based sleep independent of Gecko's low-memory safety net.
import {PrivateBrowsingUtils} from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import {hasEdits} from "resource:///modules/vesper/VesperEditsParent.sys.mjs";

const busy=new WeakSet();
const lazy={};
ChromeUtils.defineESModuleGetters(lazy,{webrtcUI:"resource:///modules/webrtcUI.sys.mjs"});

// Install before the first restored document. Neither actor stores any text.
ChromeUtils.registerWindowActor("VesperEdits",{
  parent:{esModuleURI:"resource:///modules/vesper/VesperEditsParent.sys.mjs"},
  child:{
    esModuleURI:"resource:///modules/vesper/VesperEditsChild.sys.mjs",
    events:{input:{capture:true,mozSystemGroup:true},change:{capture:true,mozSystemGroup:true}},
  },
  allFrames:true,remoteTypes:["web"],messageManagerGroups:["browsers"],
  safeForUntrustedWebProcess:true,
  matches:["http://*/*","https://*/*"],
});

function minutes() {
  return Services.prefs.getIntPref("vesper.sleepMinutes",45);
}

export function eligible(win,tab,now) {
  const age=minutes();
  if (age<=0 || win.closed || !tab?.linkedPanel || tab.ownerDocument!==win.document ||
      tab.selected || tab.closing || tab.multiselected || tab.pinned ||
      tab.undiscardable || tab.pictureinpicture || tab.soundPlaying || tab.splitView ||
      tab.hasAttribute("busy") || tab.hasAttribute("pending") || tab.hasAttribute("sharing") ||
      tab.hasAttribute("activemedia-blocked") || tab.hasAttribute("attention") ||
      !Number.isFinite(tab.lastAccessed) || !Number.isFinite(tab.lastSeenActive) ||
      Math.max(tab.lastAccessed,tab.lastSeenActive,tab.container.startupTime)>now-age*60000) return false;
  const b=tab.linkedBrowser;
  if (!b?.isConnected || !b.isRemoteBrowser || b.webProgress?.isLoadingDocument ||
      !["http","https"].includes(b.currentURI.scheme) ||
      PrivateBrowsingUtils.isBrowserPrivate(b)) return false;
  const global=b.browsingContext?.currentWindowGlobal;
  if (!global || hasEdits(global) || global.hasActivePeerConnections() ||
      b._sharingState?.webRTC?.sharing || b._sharingState?.serial ||
      lazy.webrtcUI.browserHasStreams(b) || b.browsingContext.mediaController?.isPlaying ||
      b.browsingContext.mediaController?.isActive) return false;
  return true;
}

export async function sweep(win,now=Date.now()) {
  if (busy.has(win) || minutes()<=0 || win.closed || PrivateBrowsingUtils.isWindowPrivate(win)) return 0;
  busy.add(win);
  let count=0;
  try {
    const tabs=win.gBrowser;
    for (const tab of Array.from(tabs.tabs)) {
      if (win.closed || count>=16) break;
      try {
        if (!eligible(win,tab,now)) continue;
        const document=tab.linkedBrowser.browsingContext.currentWindowGlobal;
        await tabs.prepareDiscardBrowser(tab);
        // The user can select a tab, change the preference or start a call
        // during the state flush. Never bypass Gecko's own unload vetoes.
        if (!eligible(win,tab,now) || document!==tab.linkedBrowser.browsingContext.currentWindowGlobal) continue;
        if (tabs.discardBrowser(tab,{renderDiscarded:true,skipOnClose:false})) count++;
      } catch (error) {
        if (!win.closed && tab.isConnected && !tab.closing) console.warn("Vesper skipped an inactive tab",error);
      }
    }
  } finally {
    busy.delete(win);
  }
  return count;
}

export function watch(win) {
  if (PrivateBrowsingUtils.isWindowPrivate(win)) return;
  let timer, idle;
  function schedule() {
    win.clearTimeout(timer);
    if (idle) win.cancelIdleCallback(idle);
    if (win.closed || minutes()<=0) return;
    timer=win.setTimeout(()=>{
      idle=win.requestIdleCallback(()=>{
        idle=null;
        sweep(win).catch(console.error).finally(schedule);
      },{timeout:15000});
    },60000);
  }
  Services.prefs.addObserver("vesper.sleepMinutes",schedule);
  win.addEventListener("unload",()=>{
    Services.prefs.removeObserver("vesper.sleepMinutes",schedule);
    win.clearTimeout(timer);
    if (idle) win.cancelIdleCallback(idle);
  },{once:true});
  schedule();
}
