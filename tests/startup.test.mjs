import test from "node:test";
import assert from "node:assert/strict";
import {desktopActivation,startupWindows} from "../app/modules/Startup.sys.mjs";

function command(args=[],preventDefault=false) {
  return {
    args:[...args],
    preventDefault,
    get length(){return this.args.length;},
    findFlag(flag){return this.args.indexOf("-"+flag);},
    handleFlag(flag){
      const i=this.findFlag(flag);
      if (i<0) return false;
      this.args.splice(i,1);
      return true;
    }
  };
}
const tracker=(ready=null,pending=null)=>({
  getTopWindow(options) {
    assert.equal(options.private,false);
    assert.equal(options.allowFromInactiveWorkspace,true);
    return ready;
  },
  getPendingWindow(options){assert.equal(options.private,false);return pending;}
});
const noBlank=()=>null;
const activation=()=>command(["-vesper-activate"]);

test("only plain desktop requests coalesce, even without the shortcut marker",()=>{
  const gate=desktopActivation();
  const first=activation();
  assert.equal(gate.handle(first,true,tracker(),noBlank),false);
  assert.equal(first.length,0);
  const calls=[];
  const win={windowState:2,STATE_MINIMIZED:2,restore(){calls.push("restore");},focus(){calls.push("focus");}};
  for (const cmd of [command(),activation(),command(["-os-restarted"])]) {
    assert.equal(gate.handle(cmd,false,tracker(win),noBlank),true);
    assert.equal(cmd.preventDefault,true);
  }
  for(const cmd of [command(["-url","https://example.net"]),command(["-private-window"]),
    command(["-new-window","about:home"]),command(["-osint","-url","https://example.org"]),
    command([],true),command(["-url-background","https://example.org"])]) {
    assert.equal(gate.handle(cmd,false,tracker(win),noBlank),false);
  }
  assert.deepEqual(calls,Array(3).fill(["restore","focus"]).flat());
});

test("reentrancy, a pending or blank window and a later normal launch after private startup",async()=>{
  const gate=desktopActivation();
  assert.equal(gate.handle(command(),false,tracker(),noBlank),true);
  gate.handle(activation(),true,tracker(),noBlank);
  assert.throws(()=>gate.open(()=>{
    assert.equal(gate.handle(activation(),false,tracker(),noBlank),true);
    throw Error("cancelled");
  }));
  assert.equal(gate.handle(activation(),false,tracker(),()=>({})),true);
  let focuses=0;
  let wake;
  const pending=new Promise(resolve=>{wake=resolve;});
  assert.equal(gate.handle(command(),false,tracker(null,pending),noBlank),true);
  wake({windowState:1,STATE_MINIMIZED:2,focus(){focuses++;}});
  await pending;
  assert.equal(focuses,1);
  assert.equal(gate.handle(command(),false,tracker(),noBlank),false);
});

const home=(extra={})=>({entries:[{url:"about:home"}],attributes:{},...extra});
const win=(tabs,extra={})=>({tabs,selected:1,...extra});
test("duplicate saved Home windows become exactly one Home, including after repeated startup",()=>{
  const a=win([home()],{screenX:10});
  const b=win([home()],{screenX:20});
  const s={windows:[a,b],selectedWindow:2};
  const u=startupWindows(s);
  assert.equal(u.windows.length,1);
  assert.equal(u.windows[0].screenX,20);
  assert.equal(u.windows[0].tabs.length,1);
  assert.equal(u.selectedWindow,1);
  assert.equal(startupWindows(u),u);
  assert.equal(s.windows.length,2);
  assert.equal(startupWindows(s,true),s);
});
test("the combined session preserves history, pin order, selected tab, groups and closed tabs",()=>{
  const a={entries:[{url:"https://example.org"},{url:"https://example.net"}],index:2,formdata:{a:1},groupId:2};
  const b=home({pinned:true}),c=home({userContextId:6,splitViewId:41});
  const w1=win([a],{_closedTabs:[{closedAt:4}],groups:[{id:2}],extData:{first:"one"},sizemode:"minimized"});
  const w2=win([b,c],{_closedTabs:[{closedAt:8}],splitViews:[{id:41}],extData:{second:"two"}});
  const s={windows:[w1,w2,win([home()])],selectedWindow:1,cookies:[1],_closedWindows:[2]};
  const u=startupWindows(s);
  assert.equal(u.windows.length,1);
  const x=u.windows[0];
  assert.deepEqual(x.tabs,[b,a,c]);
  assert.equal(x.tabs[x.selected-1],a);
  assert.equal(x.sizemode,"normal");
  assert.deepEqual(x.groups,w1.groups);
  assert.deepEqual(x.splitViews,w2.splitViews);
  assert.equal(x.extData.second,"two");
  assert.deepEqual(x._closedTabs.map(t=>t.closedAt),[8,4]);
  assert.equal(u.cookies,s.cookies);
  assert.equal(u._closedWindows,s._closedWindows);
  assert.deepEqual(w1.tabs,[a]);
});
test("never drop a typed Home, Back history, saved draft, container, hidden, named or multi-tab window",()=>{
  const tabs=[{userTypedValue:"writing"},{formdata:{a:1}},{attributes:{custom:"title"}},
    {hidden:true},{extData:{b:"a"}},{userContextId:1},{entries:[{url:"https://example.net"},{url:"about:newtab"}]}].map(home);
  const s={windows:[...tabs.map(t=>win([t])),win([home(),home()]),win([home()])]};
  const x=startupWindows(s);
  assert.equal(x.windows.length,1);
  assert.deepEqual(x.windows[0].tabs,[...tabs,home(),home()]);
});
test("special windows never merge into a normal window",()=>{
  for (const flag of ["isPrivate","isPopup","isTaskbarTab","isMiniWindow","isAIWindow"]) {
    const special=win([home({userTypedValue:"protected"})],{[flag]:true});
    const s={windows:[win([home()]),special,win([home()])]};
    const x=startupWindows(s);
    assert.equal(x.windows.length,2);
    assert.equal(x.windows[1],special);
    assert.equal(x.windows[0].tabs.length,1);
    const specialFirst=startupWindows({windows:[special,...s.windows.filter(w=>w!==special)],selectedWindow:1});
    assert.equal(specialFirst.windows.length,2);
    assert.equal(specialFirst.windows[1],special);
    assert.equal(specialFirst.selectedWindow,2);
  }
});
