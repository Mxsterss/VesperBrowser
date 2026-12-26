// Produce an independently branded, unsigned application shell from the
// pinned upstream launcher. Preserve executable code and every engine DLL.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { NtExecutable, NtExecutableResource, Resource, Data } from "resedit";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const [src, dest] = process.argv.slice(2);
assert(src && dest && resolve(src) !== resolve(dest));
const source = await readFile(src);
const metadata = JSON.parse(await readFile(new URL("../engine/release.json", import.meta.url), "utf8"));
assert.equal(createHash("sha256").update(source).digest("hex"), metadata.shellSha256);
const exe = NtExecutable.from(source, {ignoreCert:true});
const original = new Map(exe.getAllSections().filter(s=>s.info.name!==".rsrc")
  .map(s=>[s.info.name,Buffer.from(new Uint8Array(s.data ?? new ArrayBuffer(0)))]));
const res = NtExecutableResource.from(exe);
const groups = Resource.IconGroupEntry.fromEntries(res.entries);
assert(groups.some(group=>group.id===32512));
assert(groups.some(group=>group.id===1));
// Use a single icon set, referenced by all shell resources including the
// default class icon, document types, private windows and task switcher.
const ico = Data.IconFile.from(await readFile(new URL("../assets/vesper.ico",import.meta.url)));
res.entries = res.entries.filter(e=>![3,14,"LIMITEDACCESSFEATURE"].includes(e.type));
Resource.IconGroupEntry.replaceIconsForResource(res.entries,1,1033,ico.icons.map(i=>i.data));
const first = res.entries.find(e=>e.type===14);
for (const g of groups) {
  if (g.id!==1) res.entries.push({...first,id:g.id,lang:g.lang});
}
const manifest = res.entries.find(e=>e.type===24 && e.id===1);
const xml = Buffer.from(manifest.bin).toString('utf8');
assert(xml.includes('name="Firefox"'));
manifest.bin = Uint8Array.from(Buffer.from(xml.replaceAll("Firefox","Vesper"))).buffer;
const strings = Resource.StringTable.fromEntries(1033,res.entries);
for (const {id,text} of strings.getAllStrings()) {
  strings.setById(id,text.replaceAll("Firefox","Vesper"));
}
strings.replaceStringEntriesForExecutable(res);
const [info] = Resource.VersionInfo.fromEntries(res.entries);
const [lang] = info.getAllLanguagesForStringValues();
const props = info.getStringValues(lang);
assert.equal(props.ProductName,"Firefox");
assert.equal(props.FileVersion,metadata.version);
info.setStringValues(lang,{
  ...props,
  ProductName:"Vesper", FileDescription:"Vesper", CompanyName:"Vesper contributors",
  OriginalFilename:"Vesper.exe", InternalName:"Vesper",
  LegalTrademarks:"", Comments:"Independent browser built with Gecko",
});
info.outputToResourceEntries(res.entries);
res.outputResource(exe);
const result = Buffer.from(exe.generate());
const pe = result.readUInt32LE(60);
assert.equal(result.readBigUInt64LE(pe+24+112+4*8),0n,"Modified launcher must be unsigned");
const check = NtExecutable.from(result);
for (const s of check.getAllSections()) {
  const prior = original.get(s.info.name);
  if (!prior) continue;
  assert(prior.equals(Buffer.from(s.data ?? new ArrayBuffer(0))),"Unexpected change in "+s.info.name);
  original.delete(s.info.name);
}
assert.equal(original.size,0);
const {entries} = NtExecutableResource.from(check);
assert.equal(Resource.VersionInfo.fromEntries(entries)[0].getStringValues(lang).ProductName,"Vesper");
const branded = Resource.IconGroupEntry.fromEntries(entries);
assert.equal(branded.length,groups.length);
for (const g of branded) {
  assert.equal(g.icons.length,ico.icons.length);
  assert.equal(g.getIconItemsFromEntries(entries).length,ico.icons.length);
}
await writeFile(dest,result);
console.log("Verified "+branded.length+" Vesper icon groups and unchanged launcher code");
