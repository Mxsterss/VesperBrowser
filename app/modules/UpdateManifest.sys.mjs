// Signed bytes are identical in Web Crypto, CNG and the offline publisher.
const digest=/^[0-9a-f]{64}$/;
const limit=256*1024*1024;
export const chunkSize=4*1024*1024;

function requireValid(test) {
  if (!test) throw new Error("Invalid Vesper update");
}
function bytes(hex){
  requireValid(typeof hex==="string" && /^[a-f0-9]+$/.test(hex) && hex.length%2===0);
  return Uint8Array.from(hex.match(/../g),n=>parseInt(n,16));
}
export function toHex(data){
  return Array.from(new Uint8Array(data),x=>x.toString(16).padStart(2,"0")).join("");
}
function sizeOf(value) {
  requireValid(/^(0|[1-9][0-9]{0,8})$/.test(value) && Number(value)<=limit);
  return Number(value);
}
export async function parseSigned(data,crypto,{magic,publicKey,paths}) {
  requireValid(data?.length>180 && data.length<=32768 && data.at(-1)===10);
  const decode=new TextDecoder("utf-8",{fatal:true});
  const body=data.slice(0,-129);
  const sig=decode.decode(data.slice(-129,-1));
  requireValid(body.at(-1)===10 && /^[a-f0-9]{128}$/.test(sig));
  const algo={name:"ECDSA",namedCurve:"P-256"};
  const key=await crypto.subtle.importKey("raw",bytes(publicKey),algo,false,["verify"]);
  requireValid(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,bytes(sig),body));
  const [kind,release,notes,...lines]=decode.decode(body.slice(0,-1)).split("\n");
  requireValid(kind===magic && lines.length===paths.length && /^\d{14} \d{1,4}\.\d{1,4}\.\d{1,4}$/.test(release));
  const [build,version]=release.split(" ");
  requireValid(notes.length<=12288 && /^[a-z0-9+/]+=*$/i.test(notes));
  const [heading,...changes]=decode.decode(Uint8Array.from(atob(notes),c=>c.charCodeAt(0))).split("\n");
  requireValid(heading.length<=85 && changes.length>=1 && changes.length<=8);
  for(const line of [heading,...changes]){
    requireValid(line.trim().length && line.length<=256 && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(line));
  }
  let total=0;
  const files=lines.map((row,index)=>{
    const parts=row.split(" ");
    const [hash,raw,object,packed,name]=parts;
    const size=sizeOf(raw),transfer=sizeOf(packed);
    requireValid(parts.length===5 && name===paths[index] && size>0 && digest.test(hash));
    requireValid(transfer ? digest.test(object) : object==="-");
    total+=transfer;
    return Object.freeze({index,name,hash,size,object,transfer});
  });
  requireValid(total<=1024**3);
  return Object.freeze({build,version,heading,changes:Object.freeze(changes),files:Object.freeze(files)});
}
