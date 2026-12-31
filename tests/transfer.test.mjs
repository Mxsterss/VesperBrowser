import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

// Use the real transport functions with Gecko-only imports omitted.
// Timers run locally and no network requests leave the process.
const client=readFileSync(new URL("../app/modules/Maintenance.sys.mjs",import.meta.url),"utf8");
const source=client.slice(client.indexOf("async function collect("),client.indexOf("function detail("));
const channel=client.match(/const channel="([^"]+)"/)[1];
const url="https://example.invalid/revision"+channel+"objects/test.0.vup";

function transport(responses,options={}) {
  const controller=new AbortController(),calls=[],delays=[],events=[];
  let timeout;
  const context={
    AbortController,controller,Uint8Array,channel,
    head:"https://example.invalid/commits/main",
    Message:class extends Error {},
    state:{phase:"downloading"},
    publish(phase,next){
      context.state={phase,...next};
      events.push(next.retrying);
    },
    async fetch(target,config) {
      calls.push(target);
      assert.equal(config.credentials,"omit");
      assert.equal(config.redirect,"error");
      assert.equal(config.cache,"no-store");
      assert.equal(config.referrerPolicy,"no-referrer");
      if(!responses.length)throw new Error("unexpected request");
      const item=responses.shift();
      if(item instanceof Error)throw item;
      return new Response(item.bytes||"",{status:item.status,headers:item.headers});
    },
    setTimeout(callback,delay){
      if(delay===45000)return Symbol();
      delays.push(delay);
      timeout=callback;
      queueMicrotask(()=>{
        if(options.cancel)controller.abort();
        if(timeout===callback)callback();
      });
      return callback;
    },
    clearTimeout(id){if(timeout===id)timeout=null;},
  };
  const request=runInNewContext(source+"\nrequest",context);
  return {calls,delays,events,controller,run:(target=url)=>request(target,4,()=>{})};
}

test("a transient 503 only retries the same requested object",async()=>{
  const t=transport([{status:503,headers:{"Retry-After":"2"}},{status:200,bytes:"data"}]);
  assert.deepEqual(t.calls,[]);
  assert.equal(new TextDecoder().decode(await t.run()),"data");
  assert.deepEqual(t.calls,[url,url]);
  assert.deepEqual(t.delays,[2000]);
  assert.deepEqual(t.events,[true,false]);
});
test("short response and network interruption use bounded backoff",async()=>{
  const t=transport([{status:200,bytes:"ok"},new Error("network"),{status:200,bytes:"good"}]);
  assert.equal(new TextDecoder().decode(await t.run()),"good");
  assert.deepEqual(t.delays,[900,1800]);
  const exhausted=transport(Array(6).fill({status:502}));
  await assert.rejects(exhausted.run());
  assert.equal(exhausted.calls.length,5);
  assert.deepEqual(exhausted.delays,[900,1800,3600,7200]);
});
test("cancel during backoff stops all subsequent transfers",async()=>{
  const t=transport([{status:503},{status:200,bytes:"okay"}],{cancel:true});
  await assert.rejects(t.run());
  assert.equal(t.controller.signal.aborted,true);
  assert.deepEqual(t.calls,[url]);
});
test("rate limits, long retry delays, oversize or permanent HTTP failures do not loop",async()=>{
  for(const response of [
    {status:403},{status:404},{status:429},{status:503,headers:{"Retry-After":"60"}},
    {status:200,bytes:"a much larger response"},
  ]){
    const t=transport([response]);
    await assert.rejects(t.run());
    assert.deepEqual(t.calls,[url]);
    assert.deepEqual(t.delays,[]);
  }
});
test("missing v2 manifest reports an unpublished build without retrying",async()=>{
  assert.equal(channel,"/updates/v2/");
  const t=transport([{status:404}]);
  const manifest="https://example.invalid/revision"+channel+"stable.v1";
  await assert.rejects(t.run(manifest),/signed Windows release/);
  assert.deepEqual(t.calls,[manifest]);
  assert.deepEqual(t.delays,[]);
});
