/* Address formatting tests. Live Gecko integration is in window_controls.py. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {displayDomain} from "../app/modules/Address.sys.mjs";
import {iconFor} from "../app/modules/Links.sys.mjs";

function uri(spec) {
  const u=new URL(spec);
  return {schemeIs:name=>u.protocol===name+":",host:u.hostname,displayHost:u.hostname,
          displayHostPort:u.host, userPass:u.username || u.password,spec:u.href};
}
function label(spec,base) {
  return displayDomain(uri(spec),{getBaseDomain() {
    if (!base) throw new RangeError();
    return base;
  }});
}
test("only elide a single www above the registrable domain",()=>{
  assert.equal(label("https://www.youtube.com/watch?v=1#video","youtube.com"),"youtube.com");
  assert.equal(label("https://www.example.co.uk:9443/a?b=c","example.co.uk"),"example.co.uk:9443");
  assert.equal(label("https://accounts.example.org/session","example.org"),"accounts.example.org");
  assert.equal(label("https://www.github.io/","www.github.io"),"www.github.io");
  assert.equal(label("https://www.co.uk/","www.co.uk"),"www.co.uk");
  assert.equal(label("https://www.payments.example.org/","example.org"),"www.payments.example.org");
  assert.equal(label("https://www.example.org.evil.test/","evil.test"),"www.example.org.evil.test");
  assert.equal(label("https://www.localhost/"),"www.localhost");
});
test("use the engine's safe display spelling and port",()=>{
  assert.equal(label("http://[::1]:8000/p"),"[::1]:8000");
  assert.equal(label("http://127.0.0.1:8080/p"),"127.0.0.1:8080");
  assert.equal(label("https://www.xn--80ak6aa92e.com/","xn--80ak6aa92e.com"),"xn--80ak6aa92e.com");
  const u=uri("https://www.xn--mnich-kva.de/");
  u.displayHostPort="www.münich.de";
  assert.equal(displayDomain(u,{getBaseDomain:()=>"xn--mnich-kva.de"}),"münich.de");
});
test("leave non-web and credentialed addresses to the native field",()=>{
  for (const spec of ["https://example.org@bad.test/","http://u:p@site.test",
                      "file:///C:/test.html","about:home","about:config",
                      "view-source:https://www.example.com/","moz-extension://addon/index.html"]) {
    assert.equal(label(spec),"");
  }
  assert.equal(displayDomain(null,{}),"");
});
test("a one-pixel imported icon falls back locally, an actual cached icon survives",async()=>{
  globalThis.Services={io:{newURI:uri}};
  const png="data:image/png;base64,QUJD";
  let width=1;
  globalThis.ChromeUtils={importESModule:()=>({PlacesUtils:{favicons:{
    getFaviconForPage:async()=>({width,dataURI:{spec:png}})
  }}})};
  assert.equal(await iconFor("https://example.test/guide"),"");
  width=32;
  assert.equal(await iconFor("https://example.test/guide"),png);
});
