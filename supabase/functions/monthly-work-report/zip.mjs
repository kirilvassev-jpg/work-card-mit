// ZIP (stored entries), UTF-8 filenames, CRC32. No remote dependencies at runtime.
const encoder=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,index)=>{let n=index;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];return (crc^0xffffffff)>>>0;}
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}return out;}
function header(size){const bytes=new Uint8Array(size);return {bytes,view:new DataView(bytes.buffer)};}
export function zipFiles(files,createdAt,{allowPaths=false}={}){
  if(files.length>65535)throw Error('Too many files');
  const date=new Date(createdAt),year=Math.min(2107,Math.max(1980,date.getUTCFullYear()));
  const dosDate=((year-1980)<<9)|((date.getUTCMonth()+1)<<5)|date.getUTCDate();
  const dosTime=(date.getUTCHours()<<11)|(date.getUTCMinutes()<<5)|Math.floor(date.getUTCSeconds()/2);
  const local=[],central=[],names=new Set();let offset=0;
  for(const file of files){
    if(!file.name||/\\/.test(file.name)||(!allowPaths&&/\//.test(file.name))||file.name.startsWith('/')||file.name.split('/').some(p=>!p||p==='.'||p==='..')||names.has(file.name))throw Error('Invalid ZIP entry');names.add(file.name);
    const name=encoder.encode(file.name),data=encoder.encode(file.content),crc=crc32(data);
    if(name.length>65535||data.length>0xffffffff)throw Error('ZIP entry too large');
    const h=header(30),v=h.view;v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x0800,true);v.setUint16(10,dosTime,true);v.setUint16(12,dosDate,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);
    local.push(h.bytes,name,data);
    const ch=header(46),cv=ch.view;cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint16(12,dosTime,true);cv.setUint16(14,dosDate,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);
    central.push(ch.bytes,name);offset+=30+name.length+data.length;
  }
  const directory=concat(central),end=header(22);end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,files.length,true);end.view.setUint16(10,files.length,true);end.view.setUint32(12,directory.length,true);end.view.setUint32(16,offset,true);
  return concat([...local,directory,end.bytes]);
}
