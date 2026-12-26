/* These fixtures contain only generated test data. No contents of a real
 * browser profile, network access, native services or signing keys required. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {sessionTabs} from "../app/modules/Session.sys.mjs";
import {previousList} from "../app/modules/PreviousHome.sys.mjs";
import {listing} from "../app/modules/Catalog.sys.mjs";
import {link,saveShortcuts,shortcuts,MAX_SHORTCUTS} from "../app/modules/Links.sys.mjs";

const store=new Map();
globalThis.Services={
  prefs:{
    getStringPref:(key,fallback)=>store.get(key)??fallback,
    setStringPref:(key,value)=>store.set(key,value)
  },
  io:{
    newURI(value) {
      const url=new URL(value);
      return {schemeIs:s=>s+":"===url.protocol,host:url.hostname,displayHost:url.hostname,
        userPass:url.username||url.password,spec:url.toString()};
    }
  }
};

test("shortcuts normalize addresses, refuse unsafe schemes and save atomically",()=>{
  assert.equal(shortcuts().length,5);
  for (const url of ["https://a:b@example.test","about:config","resource://gre/test","javascript:alert(1)",
                     "file:///test", "data:text/html,hi", "https://example\n.test"]) {
    assert.equal(link({url},true),null);
  }
  assert.equal(saveShortcuts([{title:" La\u202Eke ",url:"lake.test"}]),true);
  const old=shortcuts();
  assert.deepEqual(old,[{title:"La ke",url:"https://lake.test/"}]);
  assert.equal(saveShortcuts([{url:"bank.test"},{url:"https://bank.test/"}]),false);
  assert.equal(saveShortcuts([...old,{url:"about:preferences"}]),false);
  assert.equal(saveShortcuts(Array.from({length:MAX_SHORTCUTS+1},(_,i)=>({url:i+".test"}))),false);
  assert.deepEqual(shortcuts(),old);
  assert.equal(saveShortcuts([]),true);
  assert.deepEqual(shortcuts(),[]);
});

// A real LevelDB format snapshot created from synthetic .test links. An older
// table and a newer Snappy-compressed table are followed by a journal update
// and deletion. This exercises the same files a Comet migration may sit beside.
const fixture=JSON.parse(readFileSync(new URL("./fixtures/previous-home.json",import.meta.url)));
const db=()=>Object.fromEntries(Object.entries(fixture).map(([k,v])=>[k,Buffer.from(v,"base64")]));
const read=(key,fs,fn=name=>fs[name])=>previousList(key,Object.keys(fs),fn);
test("Vesper 0.4 Home respects the latest LevelDB record and deletions",async()=>{
  const files=db();
  assert.deepEqual(await read("links",files),[{title:"Version 3",url:"https://example.test/three/"}]);
  assert.deepEqual(await read("savedExtensions",files),[]);
  files["000006.log"]=Buffer.alloc(0);
  const sites=await read("links",files);
  assert.equal(sites.length,10);
  assert.equal(sites[0].title,"Version 2 - 0");
  assert.equal((await read("savedExtensions",files))[0].name,"uBlock Origin");
});
test("migration rejects arbitrary keys, changed or damaged snapshots",async()=>{
  let files=db();
  await assert.rejects(read("introDone",files));
  for (const filename of ["MANIFEST-000002","000006.log","000005.ldb","000007.ldb"]) {
    files=db();
    files[filename][10]^=32;
    await assert.rejects(read("links",files));
  }
  files=db();
  let first=true;
  await assert.rejects(read("links",files,name=>{
    if (name==="CURRENT") {
      if (!first) return Buffer.from("MANIFEST-000009\n");
      first=false;
    }
    return files[name];
  }));
  files.CURRENT=Buffer.from("../MANIFEST-000002");
  const calls=[];
  await assert.rejects(read("links",files,name=>{calls.push(name);return files[name];}));
  assert.deepEqual(calls,["CURRENT"]);
});

function number(n) {
  const b=Buffer.alloc(4);
  b.writeInt32LE(n);
  return b;
}
function record(kind,...data) {
  const body=Buffer.concat([Buffer.from([kind]),...data.map(n=>typeof n==="number"?number(n):n)]);
  const n=Buffer.alloc(2);
  n.writeUInt16LE(body.length);
  return Buffer.concat([n,body]);
}
function nav(tab,index,url,title) {
  const bytes=Buffer.from(url),label=Buffer.from(title,"utf16le");
  const body=Buffer.concat([number(tab),number(index),number(bytes.length),bytes,
     Buffer.alloc((-bytes.length)&3),number(label.length/2),label,Buffer.alloc((-label.length)&3)]);
  return record(6,body.length,body);
}
const decode=(v,...what)=>sessionTabs(Buffer.concat([Buffer.from("SNSS"),number(v),...what]),link);
test("SNSS restores the selected address, order, UTF-16 title and pinned state",()=>{
  for (const v of [1,3]) {
    const sites=decode(v,record(0,15,20),record(0,15,21),record(2,20,2),record(2,21,0),
      nav(20,0,"https://ignored.test","not current"),nav(20,1,"https://next.test","Stad 🌲"),
      nav(21,0,"https://pinned.test","Sjön"),record(12,21,1),record(7,20,1),
      Buffer.from([48,0,6,0])); // incomplete final write
    assert.deepEqual(sites,[{title:"Sjön",url:"https://pinned.test/",pinned:true},
      {title:"Stad 🌲",url:"https://next.test/",pinned:false}]);
  }
});
test("SNSS excludes protected sessions, closed windows and invalid current URLs",()=>{
  assert.throws(()=>decode(0));
  assert.throws(()=>sessionTabs(Buffer.alloc(2),link));
  const ok=tab=>nav(tab,0,"https://old.test","Older");
  assert.deepEqual(decode(3,record(0,19,1),ok(1),record(17,19),ok(2),record(16,2),
    ok(3),nav(3,1,"chrome://settings","Settings"),record(7,3,1),
    nav(4,0,"https://a:b@host.test","secret")),[]);
  assert.deepEqual(decode(3,ok(6),nav(6,1,"https://new.test","Newer"),
    record(7,6,1),record(24,6,0,1)),[{title:"Newer",url:"https://new.test/",pinned:false}]);
});

const addon=()=>({
  type:"extension",status:"public",slug:"example",guid:"example@example.test",
  name:{"en-US":"Example\u202E name"},authors:[{name:"Example developer"}],
  current_version:{version:"2.0",compatibility:{firefox:{}},file:{
    id:7,status:"public",hash:"sha256:"+"a".repeat(64),
    url:"https://addons.mozilla.org/firefox/downloads/file/7/sample_2.0.xpi"}}
});
test("catalog accepts a versioned, public Firefox add-on with a file hash",()=>{
  const item=listing(addon());
  assert.equal(item.name,"Example name");
  assert.equal(item.file,addon().current_version.file.url);
  assert.ok(Object.isFrozen(item));
  assert.equal(listing({...addon(),requires_payment:true}).reviewOnly,true);
});
test("catalog rejects unrelated origins, path changes, absent hashes and private entries",()=>{
  for (const change of [{is_disabled:true},{is_noindexed:true},{slug:".."},
                        {current_version:null},{status:"unlisted"},{authors:[]}]) {
    assert.equal(listing({...addon(),...change}),null);
  }
  const url=addon().current_version.file.url;
  for (const change of [{url:url+"?q"},{url:url.replace("https:","http:")},{url:url.replace(".org/",".org.example.test/")},
                        {url:url.replace("7/","7/../")},{id:17},{hash:null},{status:"unlisted"}]) {
    const raw=addon();
    Object.assign(raw.current_version.file,change);
    assert.equal(listing(raw),null);
  }
});
