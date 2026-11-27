'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {TextDecoder}=require('node:util');
const {check,sha,metadata,sideHeader,slotOK}=require('./story.cjs');
const DATA='Save Game Data',HEADER='Save Game Header',LIMIT=32*1024*1024, utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const MAGIC=Buffer.from('VISTOR01');
function file(p,limit=LIMIT){
  const fd=fs.openSync(p,'r');
  try{const s=fs.fstatSync(fd);check(s.isFile()&&s.size<=limit,'File exceeds the supported size or is not a file.');
    const b=Buffer.alloc(s.size);let off=0;
    while(off<b.length){const n=fs.readSync(fd,b,off,b.length-off,null);check(n,'File changed during read.');off+=n;}
    check(fs.fstatSync(fd).size===s.size,'File changed during read.');return b;
  }finally{fs.closeSync(fd);}
}
function manifest(names){return Buffer.concat(names.flatMap(s=>{const b=Buffer.from(s),n=Buffer.alloc(4);n.writeUInt32LE(b.length);return [n,b];}));}
function parseManifest(b){
  let i=0;const names=[];
  while(i<b.length){check(i+4<=b.length && names.length<258,'Malformed provider manifest.');
    const n=b.readUInt32LE(i);i+=4;check(n<=65536 && i+n<=b.length,'Invalid manifest string length.');
    names.push(utf8.decode(b.subarray(i,i+n)));i+=n;}
  check(names.length>=2,'Missing provider container or display name.');
  return names;
}
function victoryName(s){let h=0xcbf29ce484222325n;for(const c of Buffer.from(s))h=BigInt.asUintN(64,(h^BigInt(c))*0x100000001b3n);return s+'~'+h.toString(16).padStart(16,'0');}
function validate(names,blobs){
  check(blobs.length===names.length-2 && names.includes(DATA,2)&&names.includes(HEADER,2) && new Set(names.slice(2)).size===blobs.length,'Missing or duplicate paired story blobs.');
  check(blobs.reduce((s,b)=>s+b.length,0)<=LIMIT,'Container exceeds size limit.');
  const data=blobs[names.indexOf(DATA,2)-2],head=blobs[names.indexOf(HEADER,2)-2],meta=metadata(data);
  check(meta.slot===names[0],'Provider slot disagrees with ASAV slot.');
  check(sideHeader(data,head).equals(head),'Save Game Header checksum or metadata mismatch.');
  return {names,blobs,data,head,meta};
}
function encode(s){
  const m=manifest(s.names),length=Buffer.alloc(4);length.writeUInt32LE(m.length);
  const chunks=[MAGIC,length,m];
  for(const b of s.blobs){const n=Buffer.alloc(4);n.writeUInt32LE(b.length);chunks.push(n,b);}
  const body=Buffer.concat(chunks);return Buffer.concat([body,crypto.createHash('sha256').update(body).digest()]);
}
function decode(buf){
  check(buf.length>=48 && buf.subarray(0,8).equals(MAGIC),'Unsupported archive format.');
  const body=buf.subarray(0,-32);check(crypto.createHash('sha256').update(body).digest().equals(buf.subarray(-32)),'Backup checksum mismatch.');
  const n=body.readUInt32LE(8);check(n<=1024*1024 && n+12<=body.length,'Invalid archive manifest.');
  const names=parseManifest(body.subarray(12,12+n)),blobs=[];let i=12+n;
  for(let k=2;k<names.length;k++){check(i+4<=body.length,'Missing backup member.');const l=body.readUInt32LE(i);i+=4;check(i+l<=body.length,'Truncated backup member.');blobs.push(body.subarray(i,i+l));i+=l;}
  check(i===body.length,'Unexpected backup bytes.');return validate(names,blobs);
}
function readVictory(dir){
  const names=parseManifest(file(path.join(dir,'manifest'),1024*1024));
  check(path.basename(path.dirname(dir))===victoryName(names[0]),'Provider directory disagrees with manifest.');
  let remaining=LIMIT;
  const blobs=names.slice(2).map((_,i)=>{const b=file(path.join(dir,String(i)),remaining);remaining-=b.length;return b;});
  return validate(names,blobs);
}
function versions(dir){return fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^v[1-9]\d{0,19}$/.test(e.name)&&BigInt(e.name.slice(1))<=0xffffffffffffffffn).map(e=>e.name).sort((a,b)=>a.length!==b.length?b.length-a.length:b.localeCompare(a,'en'));}
function latest(dir){
  for(const v of versions(dir)){
    const d=path.join(dir,v);let readable=false;
    try{parseManifest(file(path.join(d,'manifest'),1024*1024));readable=true;}
    catch(e){if(e.code && e.code!=='ENOENT' && e.code!=='ERR_ENCODING_INVALID_ENCODED_DATA')throw e;}
    if(readable)return d;
  }
  throw Error('No committed readable story version.');
}
function xclName(s){
  let name=Array.from(Buffer.from(s),b=>/[a-z0-9._ -]/i.test(String.fromCharCode(b))?String.fromCharCode(b):'%'+b.toString(16).padStart(2,'0').toUpperCase()).join('');
  if (/^(?:CON|PRN|NUL|AUX|COM[0-9]|LPT[0-9])\s*(?:\.|$)/i.test(s)||/^\.+$/.test(s))name='%'+name.charCodeAt(0).toString(16).toUpperCase()+name.slice(1);
  return name.replace(/[. ]$/,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
}
function readXcl(dir){
  const slot=path.basename(dir),display=path.join(dir,'display'),root=path.join(dir,'b');
  const leaves=fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>Buffer.compare(Buffer.from(a.name),Buffer.from(b.name)));
  check(leaves.length<=256 && leaves.every(e=>e.isFile()),'Unsupported XCL blob directory.');
  const labels=leaves.map(e=>decodeURIComponent(e.name));check(labels.every((s,i)=>xclName(s)===leaves[i].name),'Unexpected XCL blob filename.');
  let remaining=LIMIT;
  const blobs=leaves.map(e=>{const b=file(path.join(root,e.name),remaining);remaining-=b.length;return b;});
  return validate([slot,fs.existsSync(display)?utf8.decode(file(display,65536)):slot,...labels],blobs);
}
function load(input){
  let p=path.resolve(input);const stat=fs.statSync(p);
  if(stat.isFile()){
    if(path.basename(p)==='manifest'||(/^\d+$/.test(path.basename(p))&&fs.existsSync(path.join(path.dirname(p),'manifest'))))p=path.dirname(p);
    else if(path.basename(path.dirname(p))==='b' && [DATA,HEADER].includes(path.basename(p)))p=path.dirname(path.dirname(p));
    else{
      const b=file(p,LIMIT+2*1024*1024);if(b.subarray(0,8).equals(MAGIC))return {...decode(b),source:'archive'};
      const m=metadata(b);return {...validate([m.slot,m.slot,DATA,HEADER],[b,sideHeader(b)]),source:'raw-asav'};
    }
  }
  if(slotOK(path.basename(p)) && fs.existsSync(path.join(p,'b')))return {...readXcl(p),source:'xcl'};
  if(!/^v[1-9]\d*$/.test(path.basename(p)))p=latest(p);
  return {...readVictory(p),source:'victory',version:path.basename(p)};
}
function update(s,data,display){
  const names=[...s.names],blobs=[...s.blobs],old=names[0];names[0]=metadata(data).slot;
  if(display!==undefined){check(display.length<=255 && display.isWellFormed()&&!display.includes('\0'),'Invalid provider display name.');names[1]=display;}
  else if(names[1]===old)names[1]=names[0];
  blobs[names.indexOf(DATA,2)-2]=data;blobs[names.indexOf(HEADER,2)-2]=sideHeader(data,s.head);
  return validate(names,blobs);
}
function discover(root){
  const pending=[path.resolve(root)],items=[],issues=[];let count=0;
  check(fs.statSync(pending[0]).isDirectory(),'Discovery needs a folder.');
  while(pending.length){
    const p=pending.pop(),name=path.basename(p);check(++count<=100000,'Discovery exceeded 100,000 folders. Select a narrower root.');
    try{
      if(/^SARC\d{4}(?:~[0-9a-f]{16})?$/.test(name) || (/^v[1-9]\d*$/.test(name)&&/^SARC\d{4}~/.test(path.basename(path.dirname(p))))){
        const s=load(p);items.push({path:p,source:s.source,version:s.version??null,...s.meta});continue;
      }
      for(const e of fs.readdirSync(p,{withFileTypes:true})){
        if(e.isDirectory()&&!e.name.endsWith('.new'))pending.push(path.join(p,e.name));
        else if(e.isFile()&&/\.(?:viss|asav)$/i.test(e.name)){
          const f=path.join(p,e.name);try{const s=load(f);items.push({path:f,source:s.source,version:null,...s.meta});}catch(err){issues.push({path:f,message:err.message});}
        }
      }
    }catch(e){issues.push({path:p,message:e.message});}
  }
  const order=(a,b)=>a.path<b.path?-1:a.path>b.path?1:0;
  return {items:items.sort(order),issues:issues.sort(order)};
}
function destination(output,format,s){
  const out=path.resolve(output),folder=['victory','xcl'].includes(format);
  if(folder)check(fs.statSync(out).isDirectory(),'Choose an existing output provider folder.');
  const target=folder?path.join(out,format==='victory'?victoryName(s.names[0]):s.names[0]):out;
  check(!fs.existsSync(target),'Output already exists. Select a new destination.');
  check(fs.statSync(path.dirname(target)).isDirectory(),'Output parent folder is missing.');return target;
}
function write(s,target,format,decoded){
  const dir=path.dirname(target),tmp=fs.mkdtempSync(path.join(dir,'.storysave-'));
  try{
    if(format==='victory'||format==='xcl'){
      const container=path.join(tmp,path.basename(target));fs.mkdirSync(container);
      if(format==='victory'){
        const v=path.join(container,'v1');fs.mkdirSync(v);fs.writeFileSync(path.join(v,'manifest'),manifest(s.names),{flush:true});
        s.blobs.forEach((b,i)=>fs.writeFileSync(path.join(v,String(i)),b,{flush:true}));
      }else{
        const v=path.join(container,'b');fs.mkdirSync(v);fs.writeFileSync(path.join(container,'display'),s.names[1],{flush:true});
        s.blobs.forEach((b,i)=>fs.writeFileSync(path.join(v,xclName(s.names[i+2])),b,{flag:'wx',flush:true}));
      }
      const copy=load(container);check(s.names.slice(2).every((n,i)=>copy.blobs[copy.names.indexOf(n,2)-2]?.equals(s.blobs[i]))&&copy.names[1]===s.names[1],'Staged slot verification failed.');
      fs.renameSync(container,target);
    }else{
      const f=path.join(tmp,'payload'),bytes=format==='asav'?s.data:format==='jsav'?decoded:encode(s);fs.writeFileSync(f,bytes,{flush:true,flag:'wx'});
      const copy=file(f,LIMIT+2*1024*1024);check(copy.equals(bytes),'Staged file verification failed.');if(format==='archive')decode(copy);
      // On Windows rename is atomic and does not replace an existing destination via link.
      fs.linkSync(f,target);
    }
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
module.exports={sha,file,load,update,discover,destination,write,encode,decode};

