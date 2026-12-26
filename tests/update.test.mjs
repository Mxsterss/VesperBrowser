import test from "node:test";
import assert from "node:assert/strict";
import {webcrypto as crypto} from "node:crypto";
import {readFileSync} from "node:fs";
import {parseSigned,toHex,chunkSize} from "../app/modules/UpdateManifest.sys.mjs";

const algorithm={name:"ECDSA",namedCurve:"P-256"};
const pair=await crypto.subtle.generateKey(algorithm,true,["sign","verify"]);
const publicKey=toHex(await crypto.subtle.exportKey("raw",pair.publicKey));
const magic="VESPER-WINDOWS-X64-1";
const paths=["Core/browser/application.ini","Vesper.exe"];
const trust={publicKey,magic,paths};
const notes=s=>Buffer.from(s,"utf8").toString("base64");
const lines=[
  magic,"20261226001000 1.2.3",notes("What’s new\nSmall changes\nOpen Settings"),
  "a".repeat(64)+" 42 - 0 "+paths[0],
  "c".repeat(64)+" 65123 "+"d".repeat(64)+" 1000 "+paths[1]
];
async function signed(rows=lines) {
  const body=Buffer.from(rows.join("\n")+"\n");
  const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,body);
  return new Uint8Array(Buffer.concat([body,Buffer.from(toHex(sig)+"\n")]));
}
test("Windows release parser verifies signed immutable file metadata and UTF-8 notes",async()=>{
  const result=await parseSigned(await signed(),crypto,trust);
  assert.equal(result.heading,"What’s new");
  assert.equal(result.build,"20261226001000");
  assert.equal(result.version,"1.2.3");
  assert.deepEqual(result.changes,["Small changes","Open Settings"]);
  assert.deepEqual(result.files.map(({name,index,transfer})=>[name,index,transfer]),
    [[paths[0],0,0],[paths[1],1,1000]]);
  assert.throws(()=>result.files[1].size=100);
  assert.throws(()=>result.changes.push("no"));
  assert.equal(chunkSize,4194304);
});
test("wrong signer, damaged signature, extra or truncated bytes fail before use",async()=>{
  const data=await signed();
  const other=await crypto.subtle.generateKey(algorithm,true,["sign","verify"]);
  const otherKey=toHex(await crypto.subtle.exportKey("raw",other.publicKey));
  await assert.rejects(parseSigned(data,crypto,{...trust,publicKey:otherKey}));
  for(const i of [0,21,47,89,data.length-129,data.length-2]){
    const damaged=data.slice();
    damaged[i]^=1;
    await assert.rejects(parseSigned(damaged,crypto,trust));
  }
  for(const bytes of [data.slice(0,-1),new Uint8Array([...data,10]),new Uint8Array(33000)])
    await assert.rejects(parseSigned(bytes,crypto,trust));
});
test("even signed content must match the Windows allowlist and size limits",async()=>{
  const invalid=[
    [0,"OTHER-APP"],[1,"20261226001000 0.0.0-alpha"],[1,"short 1.2.3"],
    [2,notes("No changes")],[2,notes("Title\nX\u202efile")],[2,notes("Title\n"+"a".repeat(257))],
    [2,notes("Title\n"+Array(9).fill("Change").join("\n"))],[2,notes("Title\n\nmore")],
    [3,lines[3].replace("42","00042")],[3,lines[3].replace("42","0")],
    [3,lines[3].replace("- 0","- 99")],[3,lines[3].replace("42","268435457")],
    [4,lines[4].replace("1000","0")],[4,lines[4].replace("1000","9999999999")],
    [4,lines[4].replace(paths[1],"../"+paths[1])],[4,lines[4].replace(paths[1],"profiles.ini")],
    [4,lines[4].replace(paths[1],paths[0])],[4,lines[4].replace(paths[1],"C:\\Windows\\file.dll")],
  ];
  for(const [index,line] of invalid){
    const rows=lines.slice();
    rows[index]=line;
    await assert.rejects(parseSigned(await signed(rows),crypto,trust));
  }
  for(const rows of [lines.slice(0,-1),[...lines,lines[4]]])
    await assert.rejects(parseSigned(await signed(rows),crypto,trust));
});
test("a checked-out signed Windows feed matches the exact public key and 75 paths",{skip:
  !process.env.VESPER_TEST_FEED},async()=>{
  const read=name=>readFileSync(new URL("../engine/"+name,import.meta.url),"utf8").trim();
  const paths=read("baseline.sha256").split(/\r?\n/).map(entry=>entry.split("  ")[1]);
  assert.equal(paths.length,75);
  const parsed=await parseSigned(new Uint8Array(readFileSync(process.env.VESPER_TEST_FEED)),crypto,
    {magic,paths,publicKey:read("update-public.hex")});
  assert.equal(parsed.files.length,75);
});
