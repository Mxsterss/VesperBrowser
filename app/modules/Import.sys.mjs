/* Write through Places and the tabbrowser, never by editing a target profile.
 * One writer across all windows, with duplicate detection on repeat imports. */
import {PlacesUtils} from "resource://gre/modules/PlacesUtils.sys.mjs";
import {PrivateBrowsingUtils} from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";
import {readPart,readIcons} from "resource:///modules/vesper/Profiles.sys.mjs";
import {MAX_SHORTCUTS,saveShortcuts,shortcuts} from "resource:///modules/vesper/Links.sys.mjs";

const bm=PlacesUtils.bookmarks;
const TYPE=bm.TYPE_FOLDER;
const label=source=>"From "+source.browser+" · "+source.label;
let importing=false;
export function isAvailable(win) {
  return win && !win.closed && !PrivateBrowsingUtils.isWindowPrivate(win);
}

async function bookmarks(items,source) {
  if (!items.length) return 0;
  const title=label(source);
  const db=await PlacesUtils.promiseDBConnection();
  const found=await db.execute(
    "SELECT guid FROM moz_bookmarks WHERE parent=(SELECT id FROM moz_bookmarks WHERE guid=:parent) AND type=:folder AND title=:title ORDER BY id LIMIT 1",
    {parent:bm.toolbarGuid,folder:TYPE,title});
  const previous=found.length?await PlacesUtils.promiseBookmarksTree(found[0].getResultByIndex(0)):null;
  // Existing branches are insertion points. New branches share one batch
  // with their descendants so a large folder is imported in one transaction.
  const batches=new Map();
  function branch(old,children) {
    if (old) batches.set(old.guid,children);
    const folders=new Map(),urls=new Set();
    for (const child of old?.children || []) {
      if (child.typeCode===TYPE) folders.set(child.title,child);
      else if (child.uri) urls.add(child.uri);
    }
    const made=new Map();
    return {
      folders,urls,children,
      folder(name) {
        if (made.has(name)) return made.get(name);
        const child=folders.get(name);
        const list=[];
        if (!child) children.push({type:TYPE,title:name,children:list});
        const next=branch(child,list);
        made.set(name,next);
        return next;
      }
    };
  }
  const root=branch(previous,[]);
  if (!previous) batches.set(bm.toolbarGuid,[{type:TYPE,title,children:root.children}]);
  for (const {folders,url,title} of items) {
    let parent=root;
    for (const folder of folders) parent=parent.folder(folder);
    if (!parent.urls.has(url)) {
      parent.children.push({url,title});
      parent.urls.add(url);
    }
  }
  let count=0;
  for (const [guid,children] of batches) {
    if (!children.length) continue;
    const created=await bm.insertTree({guid,children,source:bm.SOURCES.IMPORT},{fixupOrSkipInvalidEntries:true});
    count+=created.filter(item=>item.type===bm.TYPE_BOOKMARK).length;
  }
  return count;
}
async function home(items,source) {
  // Preserve the user's arrangement on a fresh install. As soon as this
  // profile has a custom layout, imports can only fill its empty places.
  const fresh=(source.legacy || source.vesperHome) && !Services.prefs.prefHasUserValue("vesper.shortcuts");
  const links=fresh ? [] : shortcuts(), extra=[];
  const existing=new Set(links.map(entry=>entry.url));
  let added=0;
  for (const item of items) {
    if (existing.has(item.url)) continue;
    existing.add(item.url);
    if (links.length<MAX_SHORTCUTS) {links.push(item);added++;}
    else extra.push({...item,folders:["Shortcuts"]});
  }
  if (added && !saveShortcuts(links)) throw new Error("Cannot save shortcuts");
  return {count:added,overflow:await bookmarks(extra,source)};
}
async function visits(items) {
  if (!Services.prefs.getBoolPref("places.history.enabled",true)) throw new Error("History disabled");
  const db=await PlacesUtils.promiseDBConnection();
  let count=0;
  for (let i=0;i<items.length;i+=200) {
    const group=items.slice(i,i+200);
    const args=group.map(item=>item.url);
    const rows=await db.execute(
      "SELECT url,last_visit_date FROM moz_places WHERE url IN ("+args.map(()=>"?").join(",")+")",args);
    const seen=new Map(rows.map(r=>[r.getResultByIndex(0),r.getResultByIndex(1)||0]));
    const pages=[];
    for (const {url,title,time} of group) {
      // Preserve more recent visits already in Vesper, including their titles.
      if ((seen.get(url)||0)>=time*1000) continue;
      pages.push({url,title,visits:[{date:new Date(time)}]});
      seen.set(url,time*1000);
    }
    if (!pages.length) continue;
    await PlacesUtils.history.insertMany(pages,()=>count++);
  }
  return count;
}
function extensions(items) {
  const key="vesper.import.extensions";
  let saved=[];
  try {saved=JSON.parse(Services.prefs.getStringPref(key,"[]"));} catch {}
  const names=new Set(Array.isArray(saved)?saved.filter(item=>typeof item==="string"):[]);
  const before=names.size;
  for (const item of items) if (names.size<1000) names.add(item);
  Services.prefs.setStringPref(key,JSON.stringify([...names]));
  return names.size-before;
}
async function restore(items,win) {
  const browser=win.gBrowser;
  const seen=new Set([...browser.tabs].map(t=>t.linkedBrowser.currentURI?.spec));
  let count=0;
  for (const {url,title,pinned} of items) {
    if (seen.has(url)) continue;
    if (!isAvailable(win)) break;
    const tab=browser.addTab(url,{
      triggeringPrincipal:Services.scriptSecurityManager.createNullPrincipal({}),
      createLazyBrowser:true,lazyTabTitle:title,skipAnimation:true,
      allowInheritPrincipal:false,relatedToCurrent:false,inBackground:true,
    });
    // SessionStore installs a fresh state on lazy tabs, which discards
    // initial pinning. Apply it afterwards without loading the site.
    if (pinned && !tab.pinned) browser.pinTab(tab);
    seen.add(url);
    if (++count%12===0) await new Promise(resolve=>Services.tm.dispatchToMainThread(resolve));
  }
  return count;
}

export async function importData(source,selected,win,progress=()=>{}) {
  if (!isAvailable(win)) throw new Error("Use a regular window");
  if (importing) throw new Error("An import is already running");
  importing=true;
  const result={};
  const icons=new Set();
  try {
    for (const key of ["bookmarks","shortcuts","history","tabs","extensions"]) {
      if (!selected.includes(key) || !source.parts.includes(key)) continue;
      if (!isAvailable(win)) break;
      progress(key);
      try {
        const {items,truncated}=await readPart(source,key);
        let count=0,overflow=0;
        switch(key) {
          case "bookmarks":count=await bookmarks(items,source);break;
          case "shortcuts":({count,overflow}=await home(items,source));break;
          case "history":count=await visits(items);break;
          case "tabs":count=await restore(items,win);break;
          case "extensions":count=extensions(items);break;
        }
        if (key==="bookmarks" || key==="shortcuts" || key==="tabs") {
          for (const item of items) icons.add(item.url);
        }
        result[key]={count,truncated,overflow,available:items.length};
      } catch(error) {
        // Do not write profile paths or browsing records to the console.
        result[key]={error:true};
        console.warn("Vesper could not import "+key+" ("+error.name+")");
      }
    }
    try {
      await readIcons(source,icons,async(url,bytes)=>{
        try {
          const uri=Services.io.newURI(url);
          if (await PlacesUtils.favicons.getFaviconForPage(uri,48)) return;
          const image=Services.io.newURI("data:image/png;base64,"+bytes.toBase64());
          await PlacesUtils.favicons.setFaviconForPage(uri,Services.io.newURI("fake-favicon-uri:"+url),image);
        } catch { /* Missing images do not affect a saved bookmark. */ }
      });
    } catch { /* Old or locked icon caches may be unavailable. */ }
    return result;
  } finally { importing=false; }
}
