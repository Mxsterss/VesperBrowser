/* Read only the URL, title and pin state of the selected navigation of each
 * Chromium tab. Never restore form state, referrers, credentials or bindings. */
export function sessionTabs(bytes, link) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const i32 = offset => view.getInt32(offset, true);
  if (bytes.length < 8 || i32(0)!==0x53534e53 || ![1,3].includes(i32(4))) {
    throw new Error("Unrecognized or protected session");
  }
  const utf8=new TextDecoder(), utf16=new TextDecoder("utf-16le");
  const tabs=new Map();
  function get(id) {
    if (!tabs.has(id)) {
      if (tabs.size>=10000) throw new RangeError("Session too large");
      tabs.set(id,{nav:new Map(),order:tabs.size,pinned:false,window:0});
    }
    return tabs.get(id);
  }
  let records=0;
  for (let offset=8;offset+3<=bytes.length;) {
    const length=view.getUint16(offset,true), type=bytes[offset+2];
    const end=offset+2+length, base=offset+3;
    if (!length || end>bytes.length) break; // tolerate an unfinished last write
    offset=end;
    if (end-base<4) continue;
    const a=i32(base), b=end-base>=8?i32(base+4):0;
    switch(type) {
      case 0:
        if (end-base>=8) get(b).window=a;
        break;
      case 2: get(a).order=b; break;
      case 6: {
        if (end-base<16 || a<12 || a+4>end-base) break;
        if (++records>250000) throw new RangeError("Too many navigation records");
        const index=i32(base+8), len=i32(base+12);
        // Keep a null entry for an invalid current URL. Never fall back to
        // a different page from that tab's previous navigation.
        let item=null;
        if (len>0 && len<=8192 && base+16+len<=end) {
          const url=utf8.decode(bytes.subarray(base+16,base+16+len));
          const after=base+16+((len+3)&~3);
          const chars=after+4<=end?i32(after):0;
          const title=chars>0 && after+4+2*chars<=end
            ? utf16.decode(bytes.subarray(after+4,after+4+2*Math.min(320,chars))) : "";
          item=link({url,title});
        }
        get(b).nav.set(index,item);
        break;
      }
      case 7: get(a).selected=b;break;
      case 12: if (end-base>=5) get(a).pinned=!!bytes[base+4];break;
      case 16: tabs.delete(a);break;
      case 17:
        for (const [id,tab] of tabs) if (tab.window===a) tabs.delete(id);
        break;
      case 5: case 11: case 24: {
        const tab=tabs.get(a);
        if (!tab) break;
        const start=type===11?0:b;
        const count=type===5?Number.MAX_SAFE_INTEGER:type===11?b:end-base>=12?i32(base+8):0;
        if (start<0 || count<=0) break;
        const shift=i=>i<start?i:i>=start+count?i-count:start-1;
        const reduced=new Map();
        for (const [key,item] of tab.nav) {
          if (key<start || key>=start+count) reduced.set(shift(key),item);
        }
        tab.nav=reduced;
        if (tab.selected!==undefined) tab.selected=shift(tab.selected);
        break;
      }
    }
  }
  const sites=[];
  for (const tab of [...tabs.values()].sort((a,b)=>a.window-b.window||a.order-b.order)) {
    const item=tab.selected!==undefined ? tab.nav.get(tab.selected) : [...tab.nav.values()].at(-1);
    if (item) sites.push({...item,pinned:tab.pinned});
  }
  return sites;
}
