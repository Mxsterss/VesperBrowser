/* Vesper 0.4 kept Home in its own chrome.storage.local database. Read a
 * bounded snapshot of that one store without opening it for writing or
 * loading the old extension. Respect the live file set, journal and deletions.
 * Only two public Vesper preference keys are eligible for JSON decoding. */
export const homeId="gldihkhnalaoafabjddagaopjdilihck";
const MiB=1024*1024;
const decoder=new TextDecoder("utf-8",{fatal:true});
function valid(ok) {
  if (!ok) throw new Error("Unrecognized Vesper 0.4 Home data");
}
class Read {
  constructor(bytes) {
    this.data=bytes;
    this.pos=0;
    this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  }
  get remaining() {return this.data.length-this.pos;}
  take(n) {
    valid(n>=0 && n<=this.remaining);
    this.pos+=n;
    return this.data.subarray(this.pos-n,this.pos);
  }
  byte() {valid(this.remaining>0);return this.data[this.pos++];}
  u32() {
    this.pos+=4;
    return this.view.getUint32(this.pos-4,true);
  }
  number() {
    let n=0;
    for (let scale=1;scale<Number.MAX_SAFE_INTEGER;scale*=128) {
      const v=this.byte();
      n+=(v&127)*scale;
      valid(Number.isSafeInteger(n));
      if (v<128) return n;
    }
    throw new RangeError("Invalid varint");
  }
  slice() {return this.take(this.number());}
}

const checkTable=Uint32Array.from({length:256},(_,c)=>{
  for (let j=0;j<8;j++) c=(c>>>1)^((c&1)?0x82f63b78:0);
  return c;
});
function check(bytes,stored) {
  let c=0xffffffff;
  for (const byte of bytes) c=(c>>>8)^checkTable[(c^byte)&255];
  c=~c;
  valid((((c>>>15)|(c<<17))+0xa282ead8)>>>0 === stored);
}
function* records(bytes) {
  let parts=[],total=0;
  for (let block=0;block<bytes.length;block+=32768) {
    const r=new Read(bytes.subarray(block,block+32768));
    while (r.remaining>=7) {
      const checksum=r.u32(), n=r.byte()+256*r.byte(), type=r.byte();
      if (!checksum && !type && !n) break;
      valid(n<=r.remaining && type>=1 && type<=4);
      check(r.data.subarray(r.pos-1,r.pos+n),checksum);
      valid((type<=2)===!parts.length);
      parts.push(r.take(n)); total+=n;
      valid(total<=16*MiB);
      if (type===1 || type===4) {
        const value=new Uint8Array(total);
        let at=0;
        for (const part of parts) {value.set(part,at); at+=part.length;}
        yield new Read(value);
        parts=[]; total=0;
      }
    }
  }
  valid(!parts.length);
}

function activeFiles(bytes) {
  let log=0,previous=0;
  const tables=new Map();
  for (const edit of records(bytes)) {
    while (edit.remaining) {
      switch (edit.number()) {
        case 1: valid(decoder.decode(edit.slice())==="leveldb.BytewiseComparator");break;
        case 2: log=edit.number();break;
        case 3: case 4: edit.number();break;
        case 5: edit.number();edit.slice();break;
        case 6: edit.number();tables.delete(edit.number());break;
        case 7: {
          edit.number();
          const id=edit.number(), size=edit.number();
          tables.set(id,size); edit.slice();edit.slice();break;
        }
        case 9: previous=edit.number();break;
        default: throw new Error("Unknown Vesper Home manifest record");
      }
    }
  }
  valid(log>0 && tables.size<=128);
  return {log,previous,tables};
}

// Snappy block format. The decompressed size is capped globally as well.
function unpack(bytes,budget) {
  const r=new Read(bytes);
  const size=r.number();
  valid(size<=16*MiB && (budget.left-=size)>=0);
  const data=new Uint8Array(size);
  let p=0;
  while (r.remaining) {
    const command=r.byte(), type=command&3, v=command>>>2;
    if (!type) {
      let n=v;
      if (v>=60) {
        n=0;
        for (let i=0;i<v-59;i++) n+=r.byte()*256**i;
      }
      valid(n+1<=size-p);
      data.set(r.take(n+1),p);
      p+=n+1;
    } else {
      const length=type===1?(v&7)+4:v+1;
      const back=type===1?(v>>>3)*256+r.byte():type===2?r.byte()+256*r.byte():r.u32();
      valid(back>0 && back<=p && length<=size-p);
      for (let i=0;i<length;i++,p++) data[p]=data[p-back];
    }
  }
  valid(p===size);
  return data;
}

function* entries(bytes,budget) {
  const contents=new Read(bytes);
  const restarts=contents.view.getUint32(bytes.length-4,true);
  const end=bytes.length-4*(restarts+1);
  valid(restarts && end>=0);
  let key=new Uint8Array(0);
  while (contents.pos<end) {
    valid(--budget.entries>=0);
    const shared=contents.number(), delta=contents.number(), length=contents.number();
    valid(shared<=key.length && shared+delta<=4096);
    const full=new Uint8Array(shared+delta);
    full.set(key.subarray(0,shared));full.set(contents.take(delta),shared);
    key=full;
    const value=contents.take(length);
    valid(contents.pos<=end);
    yield [key,value];
  }
}

function readTable(bytes,offer,budget) {
  const footer=new Read(bytes.subarray(-48));
  valid(footer.view.getBigUint64(40,true)===0xdb4775248b80fb57n);
  function block(handle) {
    const start=handle.number(),size=handle.number();
    valid(size>0 && start+size+5<=bytes.length-48);
    const data=bytes.subarray(start,start+size);
    const type=bytes[start+size];
    check(bytes.subarray(start,start+size+1),new DataView(bytes.buffer,bytes.byteOffset+start+size+1,4).getUint32(0,true));
    valid(type===0 || type===1);
    if (type===1) return unpack(data,budget);
    valid((budget.left-=size)>=0);
    return data;
  }
  footer.number();footer.number(); // meta-index
  for (const [,index] of entries(block(footer),budget)) {
    for (const [k,v] of entries(block(new Read(index)),budget)) {
      valid(k.length>=8);
      const n=k.length-8;
      const tag=new DataView(k.buffer,k.byteOffset+n,8).getBigUint64(0,true);
      offer(k.subarray(0,n),v,tag>>8n,Number(tag&255n));
    }
  }
}

export async function previousList(key,names,read) {
  valid(key==="links" || key==="savedExtensions");
  let best=-1n, last=null;
  const budget={left:32*MiB,entries:100000};
  function offer(k,v,seq,type) {
    valid(type===0 || type===1);
    if (k.length===key.length && seq>=best && decoder.decode(k)===key) {
      valid(v.length<=2*MiB);
      best=seq; last=type?v.slice():null;
    }
  }
  const pointer=async()=>decoder.decode(await read("CURRENT")).trim();
  const name=await pointer();
  valid(/^MANIFEST-[0-9]{6,12}$/.test(name));
  const manifest=await read(name);
  const {log,previous,tables}=activeFiles(manifest);
  for (const [id,size] of tables) {
    const stem=String(id).padStart(6,"0");
    const filename=names.includes(stem+".ldb")?stem+".ldb":stem+".sst";
    valid(names.includes(filename));
    const data=await read(filename);
    valid(data.length===size);
    readTable(data,offer,budget);
  }
  const logs=names.filter(s=>/^[0-9]{6,12}\.log$/.test(s) &&
    (parseInt(s,10)>=log || parseInt(s,10)===previous));
  valid(logs.length>0 && logs.length<=32);
  for (const file of logs) {
    for (const record of records(await read(file))) {
      let seq=record.view.getBigUint64(0,true);
      record.pos=8;
      const count=record.u32();
      valid((budget.entries-=count)>=0);
      for (let i=0;i<count;i++,seq++) {
        const op=record.byte(), k=record.slice();
        offer(k,op?record.slice():new Uint8Array(),seq,op);
      }
      valid(!record.remaining);
    }
  }
  // An old browser reopening during the scan can compact or rotate its files.
  valid((await pointer())===name && (await read(name)).length===manifest.length);
  if (!last) return [];
  const items=JSON.parse(decoder.decode(last));
  valid(Array.isArray(items));
  return items.slice(0,501);
}
