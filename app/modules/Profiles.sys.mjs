/* Privileged, local migration. No extension, content page or native messaging
 * endpoint can request a path. Only fixed roots and an explicit file picker
 * feed the catalogue. Do not copy credentials, cookies or extension code. */
import {AppConstants} from "resource://gre/modules/AppConstants.sys.mjs";
import {Sqlite} from "resource://gre/modules/Sqlite.sys.mjs";
import {sessionTabs} from "resource:///modules/vesper/Session.sys.mjs";
import {homeId,previousList} from "resource:///modules/vesper/PreviousHome.sys.mjs";
import {cleanTitle,link} from "resource:///modules/vesper/Links.sys.mjs";

const MiB=1024*1024;
const MAX={bookmarks:100000,shortcuts:500,history:100000,tabs:500,extensions:500};
const localRoots=[
  ["Vesper 0.4","Vesper/User Data"],
  ["Comet","Perplexity/Comet/User Data"],["Comet","Perplexity AI/Comet/User Data"],
  ["Comet","Comet/User Data"],["Comet","Perplexity/User Data"],["Comet","Comet/Comet/User Data"],
  ["Google Chrome","Google/Chrome/User Data"],["Google Chrome Beta","Google/Chrome Beta/User Data"],
  ["Chrome Canary","Google/Chrome SxS/User Data"],["Microsoft Edge","Microsoft/Edge/User Data"],
  ["Brave","BraveSoftware/Brave-Browser/User Data"],["Vivaldi","Vivaldi/User Data"],
  ["Chromium","Chromium/User Data"],["Arc","Arc/User Data"],
  ["Arc","Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data"],
  ["Thorium","Thorium/User Data"],["Yandex","Yandex/YandexBrowser/User Data"],
  ["Sidekick","Sidekick/User Data"],["Helium","imput/Helium/User Data"],
];
const roamingRoots=[["Opera","Opera Software/Opera Stable"],["Opera GX","Opera Software/Opera GX Stable"]];
const linuxRoots=[["Google Chrome","google-chrome"],["Chromium","chromium"],["Microsoft Edge","microsoft-edge"],
  ["Brave","BraveSoftware/Brave-Browser"],["Vivaldi","vivaldi"],["Opera","opera"]];
const nameOrder=(a,b)=>a.localeCompare(b,"en",{numeric:true});
const join=(...items)=>PathUtils.join(...items);
function isLocal(path) {
  // Avoid network shares, including administrative shares and device paths.
  return AppConstants.platform!=="win" || /^[a-z]:\\/i.test(path);
}
async function inspect(path,type="regular",limit=Infinity) {
  try {
    if (!isLocal(path)) return null;
    const stat=await IOUtils.stat(path);
    if (stat.type!==type || stat.size>limit) return null;
    const file=Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(path);
    if (file.isSymlink() || (type==="regular" && !file.isFile())) return null;
    return stat;
  } catch {return null;}
}
const dir=path=>inspect(path,"directory");
async function children(base,pattern,max=512) {
  if (!await dir(base)) return [];
  return (await IOUtils.getChildren(base)).map(path=>PathUtils.filename(path))
    .filter(name=>pattern.test(name)).sort(nameOrder).slice(0,max);
}
async function readFile(file,max) {
  const size=max*MiB;
  if (!await inspect(file,"regular",size)) throw new Error("Missing or oversized file");
  const bytes=await IOUtils.read(file,{maxBytes:size+1});
  if (bytes.length>size) throw new RangeError("Profile data size");
  return bytes;
}
async function json(file,max=1) {
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readFile(file,max)));
}

async function homeFolder(path) {
  const stores=join(path,"Local Extension Settings");
  if (!await dir(stores)) return null;
  const home=join(stores,homeId);
  return await dir(home) && await inspect(join(home,"CURRENT"),"regular",128)?home:null;
}
async function previousHome(profile,key) {
  if (!profile.vesperHome) return [];
  const folder=await homeFolder(profile.path);
  if (!folder) throw new Error("Missing Vesper 0.4 Home folder");
  const names=await children(folder,/^\d{6,12}\.(?:log|ldb|sst)$/,257);
  if (names.length>256) throw new RangeError("Too many Home data files");
  let left=32*MiB;
  return previousList(key,names,async name=>{
    if (!/^(?:CURRENT|MANIFEST-\d{6,12}|\d{6,12}\.(?:log|ldb|sst))$/.test(name)) {
      throw new Error("Unexpected Home data file");
    }
    const data=await readFile(join(folder,name),Math.min(16,left/MiB));
    left-=data.length;
    return data;
  });
}
export async function inspectProfile(path,browser="Chromium folder",label=PathUtils.filename(path)) {
  if (!await dir(path)) return null;
  const has=name=>inspect(join(path,name));
  const parts=[];
  if (await has("Bookmarks") || await has("AccountBookmarks")) parts.push("bookmarks");
  const vesperHome=(browser==="Vesper 0.4" || browser==="Chromium folder") && !!await homeFolder(path);
  if (vesperHome || await has("Preferences")) parts.push("shortcuts");
  if (await has("History")) parts.push("history");
  if (await dir(join(path,"Sessions")) || await has("Last Session") || await has("Current Session")) parts.push("tabs");
  if (vesperHome || await dir(join(path,"Extensions"))) parts.push("extensions");
  return parts.length?{browser,label:cleanTitle(label),path,parts,vesperHome}:null;
}
export async function profilesIn(folder,browser="Chromium folder") {
  const profiles=[];
  const names=await children(folder,/^(Default|Profile \d+|Person \d+)$/);
  for (const name of ["",...names]) {
    const item=await inspectProfile(name?join(folder,name):folder,browser,name||"Main profile");
    if (item) profiles.push(item);
  }
  return profiles;
}
export async function profiles() {
  const all=[];
  const path=key=>Services.dirsvc.get(key,Ci.nsIFile).path;
  async function find(base,roots) {
    for (const [browser,folder] of roots) {
      if (all.length>=512) break;
      try {
        let root=base,ok=true;
        for (const part of folder.split("/")) {
          root=join(root,part);
          if (!await dir(root)) {ok=false;break;}
        }
        if (ok) all.push(...await profilesIn(root,browser));
      } catch { /* An inaccessible profile should not hide others. */ }
    }
  }
  if (AppConstants.platform==="win") {
    await find(path("LocalAppData"),localRoots);
    await find(path("AppData"),roamingRoots);
    const earlier=join(path("AppData"),"Vesper");
    if (await dir(earlier) && await inspect(join(earlier,"Library.sqlite"))) {
      all.push({browser:"Vesper",label:"Desktop preview",path:earlier,legacy:true,parts:Object.keys(MAX)});
    }
  } else if (AppConstants.platform==="linux") await find(join(path("Home"),".config"),linuxRoots);
  return all.slice(0,512);
}

async function database(source,run,icons=false) {
  const file=join(source.path,source.legacy?"Library.sqlite":icons?"Favicons":"History");
  if (!await inspect(file)) throw new Error("Unavailable history");
  // Use the engine's read-only SQLite connection. Never issue writes or
  // open a profile DB as a Places connection. Require existing sidecars
  // when a source browser is still committing changes.
  for (const suffix of ["-wal","-shm","-journal"]) {
    if (await IOUtils.exists(file+suffix) && !await inspect(file+suffix)) throw new Error("Invalid journal");
  }
  const wal=await inspect(file+"-wal");
  if (wal?.size && !await inspect(file+"-shm")) throw new Error("Busy source");
  const db=await Sqlite.openConnection({path:file,readOnly:true,sharedMemoryCache:false});
  try {
    await db.execute("PRAGMA query_only=ON");
    await db.execute("PRAGMA trusted_schema=OFF");
    await db.execute("PRAGMA temp_store=MEMORY");
    return await run(db);
  } finally { await db.close(); }
}

function tree(data) {
  const result=[];
  let count=0;
  function collect(node,folders) {
    if (!node || folders.length>48 || ++count>180000) throw new RangeError("Invalid tree");
    if (node.type==="url") {
      const entry=link({title:node.name,url:node.url});
      if (entry) result.push({...entry,folders});
    } else if (Array.isArray(node.children)) {
      const name=cleanTitle(node.name);
      const next=name?[...folders,name]:folders;
      for (const item of node.children) collect(item,next);
    }
  }
  if (!data?.roots || typeof data.roots!=="object") throw new Error("Missing bookmark roots");
  for (const root of Object.values(data.roots)) if (root) collect(root,[]);
  return result;
}
async function bookmarks(profile) {
  if (!profile.legacy) {
    const records=[];
    for (const name of ["Bookmarks","AccountBookmarks"]) {
      const path=join(profile.path,name);
      if (!await inspect(path)) continue;
      for (const entry of tree(await json(path,64))) records.push(entry);
    }
    return records;
  }
  return database(profile,async db=>{
    const rows=await db.execute("SELECT url,substr(title,1,320),substr(folder,1,512) FROM bookmarks WHERE length(url) BETWEEN 8 AND 8192 ORDER BY rowid LIMIT 100001");
    return rows.flatMap(r=>{
      const item=link({url:r.getResultByIndex(0),title:r.getResultByIndex(1)});
      const folders=String(r.getResultByIndex(2)||"").split(/\s*[/›]\s*/).map(cleanTitle).filter(Boolean).slice(0,48);
      return item?[{...item,folders}]:[];
    });
  });
}
async function history(profile) {
  return database(profile,async db=>{
    const query=profile.legacy
      ? "SELECT url,substr(title,1,320),visited FROM history WHERE length(url) BETWEEN 8 AND 8192 ORDER BY visited DESC,rowid DESC"
      : "SELECT url,substr(title,1,320),CAST(last_visit_time / 1000 AS INTEGER) - 11644473600000 FROM urls WHERE hidden=0 AND length(url) BETWEEN 8 AND 8192 AND (url GLOB 'http://*' OR url GLOB 'https://*') ORDER BY last_visit_time DESC,rowid DESC";
    const results=[];
    await db.execute(query+" LIMIT 100001",null,r=>{
      const item=link({url:r.getResultByIndex(0),title:r.getResultByIndex(1)});
      const time=r.getResultByIndex(2);
      if (item && Number.isSafeInteger(time) && time>0 && time<=Date.now()+86400000) {
        results.push({...item,time:Math.min(time,Date.now())});
      }
    });
    return results;
  });
}
async function legacyArray(profile,key) {
  return database(profile,async db=>{
    const [r]=await db.execute("SELECT value FROM meta WHERE key=:key AND length(value)<25165824 LIMIT 1",{key});
    if (!r) return [];
    const result=JSON.parse(r.getResultByIndex(0));
    if (!Array.isArray(result)) throw new Error("Invalid library");
    return result;
  });
}
async function tabs(profile) {
  if (profile.legacy) {
    const windows=await legacyArray(profile,"windows");
    return windows.flatMap(win=>Array.isArray(win?.tabs)?win.tabs.flatMap(tab=>{
      const entry=link(tab);
      return entry?[{...entry,pinned:tab.pinned===true}]:[];
    }):[]);
  }
  const base=join(profile.path,"Sessions");
  const sessions=await children(base,/^Session_\d+$/);
  const file=sessions.length?join(base,sessions.at(-1)):await inspect(join(profile.path,"Current Session"))
    ?join(profile.path,"Current Session"):join(profile.path,"Last Session");
  return sessionTabs(await readFile(file,80),link);
}
async function shortcuts(profile) {
  if (profile.legacy) return (await legacyArray(profile,"shortcuts")).map(value=>link(value)).filter(Boolean);
  if (profile.vesperHome) {
    const links=(await previousHome(profile,"links")).map(value=>link(value)).filter(Boolean);
    if (links.length || !await inspect(join(profile.path,"Preferences"))) return links;
  }
  const prefs=await json(join(profile.path,"Preferences"),32);
  const list=prefs?.custom_links?.list || prefs?.ntp?.custom_links || prefs?.["custom_links.list"];
  return Array.isArray(list)?list.map(raw=>link({url:raw?.url,title:raw?.title||raw?.name})).filter(Boolean):[];
}
const known={
  cjpalhdlnbpafiamejdnhcphjbkeiagm:"uBlock Origin",
  ddkjiahejlhfcafbddmgiahcphecmpfh:"uBlock Origin Lite",
  eimadpbcbfnmbkopoojfekhnkhdbieeh:"Dark Reader",
};
async function extensions(profile) {
  const names=new Set();
  if (profile.legacy) {
    for (const key of ["extensions","wantExtensions"]) {
      for (const ext of await legacyArray(profile,key)) {
        if (ext?.source!=="folder" && /^[a-p]{32}$/.test(ext?.id)) names.add(known[ext.id]||cleanTitle(ext.name));
      }
    }
  } else {
    if (profile.vesperHome) {
      // The old extension shelf may also contain suggestions imported from
      // another browser. Only migrate names and require new user consent.
      for (const ext of await previousHome(profile,"savedExtensions").catch(()=>[])) {
        if (/^[a-p]{32}$/.test(ext?.id) && ext.id!==homeId) names.add(known[ext.id]||cleanTitle(ext.name));
      }
    }
    const root=join(profile.path,"Extensions");
    for (const id of await children(root,/^[a-p]{32}$/)) {
      if (id===homeId) continue;
      const folder=join(root,id);
      for (const version of (await children(folder,/^[0-9][0-9._]*$/)).reverse()) {
        try {
          const base=join(folder,version);
          if (!await dir(base)) continue;
          const item=await json(join(base,"manifest.json"),2);
          if (!item.name || !item.version || item.theme || item.app) continue;
          let name=known[id]||cleanTitle(item.name);
          const token=/^__MSG_([a-z0-9_]+)__$/i.exec(name);
          if (token) {
            const locale=/^[a-zA-Z0-9_-]+$/.test(item.default_locale)?item.default_locale:"en";
            const locales=join(base,"_locales");
            if (!await dir(locales) || !await dir(join(locales,locale))) continue;
            const messages=await json(join(locales,locale,"messages.json"),4);
            name=cleanTitle((messages[token[1]]||messages[token[1].toLowerCase()])?.message);
          }
          if (name) names.add(name);
          break;
        } catch { /* No code, resources or trust decisions are loaded. */ }
      }
    }
  }
  return [...names].filter(Boolean).sort(nameOrder);
}
export async function readPart(source,key) {
  if (!Object.hasOwn(MAX,key) || !source.parts.includes(key) || !await dir(source.path)) throw new Error("Unavailable category");
  const data=await ({bookmarks,shortcuts,history,tabs,extensions})[key](source);
  return {items:data.slice(0,MAX[key]),truncated:data.length>MAX[key]};
}

// Only read icons for the selected URLs, with bounded batches and dimensions.
// The cache is optional. Do not fetch an icon from the network during import.
export async function readIcons(source,sites,accept) {
  if (source.legacy || !sites.size || !await inspect(join(source.path,"Favicons"))) return;
  const urls=[...sites].slice(0,MAX.bookmarks);
  let total=0;
  await database(source,async db=>{
    for (let i=0;i<urls.length;i+=75) {
      const subset=urls.slice(i,i+75);
      const rows=await db.execute(
        "SELECT m.page_url,b.image_data FROM icon_mapping m JOIN favicon_bitmaps b ON m.icon_id=b.icon_id "+
        "WHERE m.page_url IN ("+subset.map(()=>"?").join(",")+") "+
        "AND length(b.image_data) BETWEEN 33 AND 131072 AND b.width BETWEEN 1 AND 512 AND b.height BETWEEN 1 AND 512 "+
        "ORDER BY abs(b.width-48),b.last_updated DESC LIMIT 225",subset);
      const seen=new Set();
      for (const row of rows) {
        const url=row.getResultByIndex(0);
        if (seen.has(url) || !sites.has(url)) continue;
        const bytes=new Uint8Array(row.getResultByIndex(1));
        if (bytes.length<33) continue;
        const png=new DataView(bytes.buffer);
        if (png.getUint32(0)!==0x89504e47 || png.getUint32(4)!==0x0d0a1a0a ||
            png.getUint32(12)!==0x49484452 || !png.getUint32(16) || !png.getUint32(20) ||
            png.getUint32(16)>512 || png.getUint32(20)>512) continue;
        total+=bytes.length;
        if (total>64*MiB) return;
        seen.add(url);
        await accept(url,bytes);
      }
    }
  },true);
}
