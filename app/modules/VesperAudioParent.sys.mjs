/* This state belongs to the tab, not the site or window. A permanentKey
 * survives remoteness changes and moving a tab between browser windows. */
const levels=new WeakMap();
let registered=false;
export function getLevel(browser) {
  return levels.get(browser?.permanentKey)??100;
}
export function playing(browser) {
  if (getLevel(browser)<100) notifyFrames(browser,"Playing");
}
export function setLevel(browser,percent) {
  if (!browser?.permanentKey || !Number.isInteger(percent) || percent<1 || percent>100) return;
  if (percent===getLevel(browser)) return;
  if (!registered) {
    // Until the first adjustment, ordinary browsing has no extra listeners
    // or interprocess calls for volume. Media stays in its own content process.
    ChromeUtils.registerWindowActor("VesperAudio",{
      parent:{esModuleURI:"resource:///modules/vesper/VesperAudioParent.sys.mjs"},
      child:{
        esModuleURI:"resource:///modules/vesper/VesperAudioChild.sys.mjs",
        events:{DOMDocElementInserted:{capture:true},pageshow:{},pagehide:{}},
      },
      allFrames:true,
      remoteTypes:["web","file"],
      messageManagerGroups:["browsers"],
      // The child's only request is Read. Ignore its payload. The parent
      // chooses the owning tab and replies with a number, nothing else.
      safeForUntrustedWebProcess:true,
      matches:["http://*/*","https://*/*","file:///*"],
    });
    registered=true;
  }
  if (percent===100) levels.delete(browser.permanentKey);
  else levels.set(browser.permanentKey,percent);
  notifyFrames(browser,"Level",percent);
}
function notifyFrames(browser,name,percent) {
  for (const bc of browser.browsingContext.getAllBrowsingContextsInSubtree()) {
    // An embedded page can go away while we are traversing its neighbours.
    try {
      bc.currentWindowGlobal?.getActor("VesperAudio").sendAsyncMessage(name,percent);
    } catch {}
  }
}
export class VesperAudioParent extends JSWindowActorParent {
  receiveMessage({name}) {
    if (name!=="Read") return 100;
    try {
      const bc=this.browsingContext;
      return this.manager===bc.currentWindowGlobal ? getLevel(bc.top.embedderElement) : 100;
    } catch {return 100;}
  }
}
