import { shortcuts, saveShortcuts, iconFor, link, webURI, MAX_SHORTCUTS } from "resource:///modules/vesper/Links.sys.mjs";
import { themeName } from "resource:///modules/vesper/Themes.sys.mjs";
import { SearchService } from "moz-src:///toolkit/components/search/SearchService.sys.mjs";
import { PlacesUtils } from "resource://gre/modules/PlacesUtils.sys.mjs";
import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

const prefs = Services.prefs;
const eligible = uri => uri?.specIgnoringRef === "about:home" || uri?.specIgnoringRef === "about:newtab";

async function state() {
  const visible = prefs.getBoolPref("vesper.showShortcuts",true);
  const [engine,items] = await Promise.all([
    SearchService.getDefault().catch(()=>null),
    visible ? Promise.all(shortcuts().map(async item=>({...item,icon:await iconFor(item.url)}))) : shortcuts(),
  ]);
  return {theme:themeName(),clock:prefs.getBoolPref("vesper.clock",false),shortcuts:visible,
    reduce:prefs.getBoolPref("vesper.reduceMotion",false),engine:engine?.name || "DuckDuckGo",items,capacity:MAX_SHORTCUTS};
}

function tabs(browser) {
  const win=browser.ownerDocument.defaultView;
  return Array.from(win.gBrowser.visibleTabs).filter(tab=>tab.linkedBrowser!==browser && !tab.closing);
}
async function suggest(query,mode,browser,privateMode) {
  if ((!query && mode==="search") || query.length>180 || privateMode) return [];
  if (mode==="tabs") {
    const filter=query.toLowerCase();
    const entries=tabs(browser).map(tab=>link({url:tab.linkedBrowser.currentURI?.spec,title:tab.label}))
      .filter(e=>e && (e.title+" "+e.url).toLowerCase().includes(filter)).slice(0,6);
    return Promise.all(entries.map(async e=>({...e,icon:await iconFor(e.url)})));
  }
  const bookmarks=mode==="bookmarks" || (mode==="search" && prefs.getBoolPref("browser.urlbar.suggest.bookmark",true));
  const history=mode==="history" || (mode==="search" && prefs.getBoolPref("browser.urlbar.suggest.history",true));
  if (!bookmarks && !history) return [];
  const db = await PlacesUtils.promiseDBConnection();
  const contains = "%"+query.replace(/[\\_%]/g, "\\$&")+"%";
  const rows = await db.executeCached(
    "SELECT p.url, COALESCE((SELECT title FROM moz_bookmarks b WHERE b.fk = p.id AND b.type = 1 LIMIT 1),p.title) AS label "+
    "FROM moz_places p WHERE ((:history AND p.visit_count > 0 AND p.hidden = 0) OR "+
    "(:bookmarks AND EXISTS(SELECT 1 FROM moz_bookmarks b WHERE b.fk = p.id AND b.type = 1))) "+
    "AND (p.url LIKE :https OR p.url LIKE :http) "+
    "AND (p.url LIKE :contains ESCAPE '\\' OR p.title LIKE :contains ESCAPE '\\' OR label LIKE :contains ESCAPE '\\') "+
    "ORDER BY p.frecency DESC, p.last_visit_date DESC LIMIT 6",
    {contains,https:"https://%",http:"http://%",history:Number(history),bookmarks:Number(bookmarks)});
  const entries = rows.map(r=>link({url:r.getResultByName("url"),title:r.getResultByName("label")})).filter(Boolean);
  return Promise.all(entries.map(async e=>({...e,icon:await iconFor(e.url)})));
}

async function resolve(input, forceSearch) {
  if (!input || input.length>8192) return null;
  const search = async () => {
    const engine = await SearchService.getDefault();
    let submission=engine?.getSubmission(input,null,"newtab");
    if (submission && webURI(submission.uri?.spec)) {
      return {url:submission.uri.spec,postData:submission.postData};
    }
    return {url:"https://duckduckgo.com/?q="+encodeURIComponent(input)};
  };
  if (forceSearch) return search();
  if (/^[a-z][a-z0-9+.-]*:/i.test(input) &&
     !/^https?:\/\//i.test(input) && !/^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(input)) return null;
  try {
    const fix = Services.uriFixup.getFixupURIInfo(input,
      Ci.nsIURIFixup.FIXUP_FLAG_ALLOW_KEYWORD_LOOKUP | Ci.nsIURIFixup.FIXUP_FLAG_FIX_SCHEME_TYPOS);
    if (!fix.preferredURI) return null;
    if (!fix.fixedURI || !fix.preferredURI.equals(fix.fixedURI)) return search();
    const uri = webURI(fix.preferredURI.spec);
    return uri ? {url:uri.spec}:null;
  } catch { return search(); }
}

export class VesperHomeParent extends JSWindowActorParent {
  actorCreated() {
    this.notify=(subject,topic,which)=>this.observe(subject,topic,which);
    prefs.addObserver("vesper.",this.notify);
    Services.obs.addObserver(this.notify,"browser-search-engine-modified");
  }
  didDestroy() {
    if (!this.notify) return;
    prefs.removeObserver("vesper.",this.notify);
    Services.obs.removeObserver(this.notify,"browser-search-engine-modified");
    this.notify=null;
  }
  observe(_subject,topic,which) {
    if (topic==="nsPref:changed" && !["vesper.theme","vesper.clock","vesper.shortcuts","vesper.showShortcuts","vesper.reduceMotion"].includes(which)) return;
    if (this.source()) this.sendAsyncMessage("Refresh");
  }
  source() {
    try {
      const bc=this.browsingContext;
      if (bc !== bc.top || this.manager!==bc.currentWindowGlobal || !eligible(this.manager.documentURI)) return null;
      const browser=bc.embedderElement;
      return browser?.ownerDocument?.defaultView?.gBrowser && eligible(browser.currentURI) ? browser : null;
    } catch { return null; }
  }
  async receiveMessage({name,data}) {
    const browser=this.source();
    if (!browser) return null;
    const win=browser.ownerDocument.defaultView;
    const front = () => this.source()===browser && win.gBrowser.selectedBrowser===browser;
    if (name==="State") return state();
    if (!front()) return null;
    const privateMode=PrivateBrowsingUtils.isBrowserPrivate(browser);
    if (name==="Suggest") {
      if (typeof data?.query!=="string" || !["tabs","search","history","bookmarks"].includes(data.mode)) return [];
      return suggest(data.query.trim(),data.mode,browser,privateMode).catch(()=>[]);
    }
    if (name==="SelectTab") {
      if (privateMode || !webURI(data)) return false;
      const tab=tabs(browser).find(item=>item.linkedBrowser.currentURI?.spec===data);
      if (!tab) return false;
      win.gBrowser.selectedTab=tab;
      return true;
    }
    if (name==="Save") {
      if (privateMode) return "Shortcuts can only be edited in a regular window.";
      return saveShortcuts(data) ? "" : "Use a different web address starting with http or https.";
    }
    if (name!=="Go" || typeof data?.value!=="string") return null;
    const target=data.direct ? link({url:data.value}):await resolve(data.value.trim(),data.forceSearch===true);
    if (!target || !front()) return false;
    win.openWebLinkIn(target.url,data.newTab===true?"tab":"current",{
      triggeringPrincipal: Services.scriptSecurityManager.createNullPrincipal(browser.contentPrincipal.originAttributes),
      allowInheritPrincipal:false, postData:target.postData || null,
    });
    return true;
  }
}
