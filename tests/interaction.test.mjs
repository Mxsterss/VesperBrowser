import test from "node:test";
import assert from "node:assert/strict";
import {searchTabs,collectTabs} from "../app/modules/TabSearch.sys.mjs";
import {attachProgress,distance} from "../app/modules/Progress.sys.mjs";

function tab(label,lastAccessed=0,props={}) {
  const uri={schemeIs:s=>s==="https",displayHostPort:"www.example.org:8888"};
  return {label,lastAccessed,linkedBrowser:{currentURI:uri},
    getAttribute:name=>props[name],hasAttribute:name=>!!props[name],...props};
}
const win=(tabs,privateWindow=false)=>({toolbar:{visible:true},privateWindow,
  gBrowser:{tabs,selectedTab:tabs[0]}});
const isPrivate=w=>w.privateWindow;
test("tab switcher scopes windows and never looks up an icon or a URL path over the network",()=>{
  const home=tab("Home",45,{image:"https://example.org/track.png"});
  const one=win([home,tab("old",23,{hidden:true}),tab("closing",55,{closing:true})]);
  const two=win([tab("News",54,{image:"data:image/png;base64,AAAA",pending:true})]);
  const priv=win([tab("Private",60)],true);
  const closed={...priv,closed:true};
  const popup={...one,toolbar:{visible:false}};
  const windows=[one,popup,priv,two,closed];
  const items=collectTabs(one,windows,isPrivate);
  assert.equal(items.length,2);
  assert.deepEqual(items.map(i=>i.number),[1,2]);
  assert.equal(items[0].site,"www.example.org:8888");
  assert.equal(items[0].current,true);
  assert.equal(items[0].icon,"");
  assert.equal(items[1].icon,"data:image/png;base64,AAAA");
  assert.equal(items[1].sleeping,true);
  assert.deepEqual(collectTabs(priv,windows,isPrivate).map(i=>i.title),["Private"]);
  const wrapped="moz-remote-image://?url=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CAAAA&colorScheme=light&contentParentId=5&width=16&height=16&stretch=true";
  const examples=win([tab("SVG",1,{image:wrapped}),tab("remote",2,{image:"moz-remote-image://?url=https%3A%2F%2Fexample.org"})]);
  assert.deepEqual(collectTabs(examples,[examples],isPrivate).map(i=>i.icon),[wrapped,""]);
  const unsafe=win([tab("duplicate parameter",1,{image:wrapped+"&url=https%3A%2F%2Fexample.org"})]);
  assert.equal(collectTabs(unsafe,[unsafe],isPrivate)[0].icon,"");
});

test("tab search supports recent order, exact matches, accents, groups, audio and sleeping tabs",()=>{
  const tabs=win([tab("Current",53),tab("Café",11,{group:{label:"Work"},pinned:true}),
    tab("Cafe guide",39,{soundPlaying:true}),tab("More cafes",45,{muted:true,pending:true})]);
  const items=collectTabs(tabs,[tabs],isPrivate);
  const find=(text,filter="all")=>searchTabs(items,text,filter).map(i=>i.title);
  assert.deepEqual(find(""),["More cafes","Cafe guide","Café","Current"]);
  assert.deepEqual(find("CAFÉ"),["Café","Cafe guide","More cafes"]);
  assert.deepEqual(find(" cafe Work "),["Café"]);
  assert.deepEqual(find("example. cafe","audio"),["More cafes","Cafe guide"]);
  assert.deepEqual(find("","pinned"),["Café"]);
  assert.deepEqual(find("","sleeping"),["More cafes"]);
  assert.deepEqual(find("wrong"),[]);
  assert.equal(items[0].title,"Current");
});

function progress() {
  let seq=0, now=0;
  const timers=new Map();
  const next=(fn,delay)=>{timers.set(++seq,{fn,t:now+delay});return seq;};
  const cancel=id=>timers.delete(id);
  const w={document:{documentElement:{hasAttribute:()=>w.animate}},
    animate:true,performance:{now:()=>now},setTimeout:next,clearTimeout:cancel,
    requestAnimationFrame:cb=>next(cb,16),cancelAnimationFrame:cancel};
  const el={style:{},animate(frames,options) {
    const start=now;
    this.active={get currentTime(){return now-start;},frames,options,cancel(){this.cancelled=true;}};
    return this.active;
  }};
  function tick(ms) {
    const end=now+ms;
    for (;;) {
      const first=Array.from(timers).sort((a,b)=>a[1].t-b[1].t)[0];
      if (!first || first[1].t>end) break;
      timers.delete(first[0]); now=first[1].t; first[1].fn();
    }
    now=end;
  }
  return {w,el,timers,tick,bar:attachProgress(w,el)};
}

test("navigation animates without polling, respects real byte counts and reserves the end for completion",()=>{
  assert.equal(distance([[0,.2],[80,.4],[100,.6]],90),.5);
  const {w,el,timers,tick,bar}=progress();
  bar.show();
  assert.equal(timers.size,0);
  const initial=el.active;
  assert.equal(el.className,"moving");
  tick(42);
  bar.bytes(85,100);bar.bytes(60,100);bar.bytes(0,-1);
  assert.equal(timers.size,1);
  tick(16);
  assert.equal(initial.cancelled,true);
  const values=el.active.frames.map(f=>Number(f.transform.slice(7,-1)));
  assert.ok(values[0]>0 && values[2]>=.765 && values.at(-1)<1);
  assert.deepEqual(values,values.toSorted((a,b)=>a-b));
  bar.finish();bar.finish();
  assert.equal(timers.size,1);
  tick(120);
  assert.equal(el.className,"complete");
  assert.equal(el.active.frames.at(-1).transform,"scaleX(1)");
  tick(306);
  assert.equal(el.className,"done");
  assert.equal(timers.size,0);
  assert.equal(w.animate,true);
});

test("progress ignores stale completions and cleans up on switch, reduced motion and unload",()=>{
  const {w,el,timers,tick,bar}=progress();
  bar.show();bar.finish();tick(100);bar.show(true);
  tick(1000);
  assert.equal(el.className,"moving");
  bar.finish(true);
  assert.equal(el.className,"");
  bar.show();
  w.animate=false;
  bar.updateMotion();
  assert.equal(el.active.cancelled,true);
  assert.equal(el.style.transform,"scaleX(1)");
  bar.finish();
  assert.equal(el.className,"");
  w.animate=true;
  bar.show();bar.bytes(1,1);bar.finish();
  bar.destroy();
  assert.equal(timers.size,0);
  assert.equal(el.className,"");
});
