'use strict';
const path=require('node:path'),fs=require('node:fs');
const {check,codec,openStory,rebuild,fromDecoded}=require('./story.cjs');
const storage=require('./storage.cjs');
const commands=['help','discover','inspect','validate','copy','export','import','backup','restore','edit','progress'];
const writes=commands.slice(4);
function usage(msg){const e=Error(msg);e.status=2;throw e;}
function parse(argv){
  const [cmd='help',...rest]=argv;if(!commands.includes(cmd))usage('Unknown command. Use help.');
  const allowed=['help'].includes(cmd)?[]:cmd==='discover'?['root']:['input','image'];
  if(writes.includes(cmd))allowed.push('out','dry-run','expect');
  if(['copy','export','edit','progress','import','restore'].includes(cmd))allowed.push('format');
  if(['edit','progress'].includes(cmd))allowed.push('title','display','slot','saved-at','set');
  if(cmd==='progress')allowed.push('donor','donor-header');
  const o={fields:{}};
  for(let i=0;i<rest.length;i++){
    const k=rest[i].slice(2);if(!rest[i].startsWith('--')||!allowed.includes(k))usage('Unknown option for '+cmd+': '+rest[i]);
    if(Object.hasOwn(o,k))usage('Duplicate option: '+k);
    if(k==='dry-run'){o[k]=true;continue;}
    const v=rest[++i];if(v===undefined||v.startsWith('--'))usage('Missing value for '+k);
    if(k==='set'){
      const m=/^(clockHour|clockMinute|clockSecond|checkpointHour|checkpointMinute|stash|cash|item\.(?:0|[1-9]\d*)\.[a-z][a-z0-9_]*)=(0|[1-9]\d*)$/.exec(v);
      if(!m||Object.hasOwn(o.fields,m[1]))usage('Expected a unique supported field=integer.');o.fields[m[1]]=Number(m[2]);
    }else o[k]=v;
  }
  if(cmd==='discover'&&!o.root)usage('Supply --root.');
  if(!['discover','help'].includes(cmd)&&!o.input)usage('Supply --input.');
  if(cmd==='progress'&&!o.donor)usage('Supply --donor.');
  if(o.expect && !/^[0-9a-f]{64}$/.test(o.expect))usage('Expected a lowercase SHA-256 plan hash.');
  return {cmd,o};
}
function details(s,opened){
  const r={source:s.source,version:s.version??null,...s.meta,display:s.names[1],blobNames:s.names.slice(2),
    checks:{asavHeader:'passed',pairedHeader:s.source==='raw-asav'?'reconstructed':'passed',integrityTrailer:opened.doc?'passed':'unchecked',jsavIndex:opened.doc?'passed':'unchecked',protectedRoundtrip:opened.doc?'passed':'unchecked'}};
  if(opened.doc)Object.assign(r,{schema:{jsavVersion:3,codeBlocks:opened.doc.codes,scriptBlocks:opened.doc.scripts},fields:opened.mapping.fields,story:opened.mapping.states});
  return r;
}
function run(argv){
  const {cmd,o}=parse(argv);
  if(cmd==='help')return {commands,fields:['clockHour','clockMinute','clockSecond','checkpointHour','checkpointMinute','stash','cash'],inventoryFieldPattern:'item.<inventory>.<item>',inventoryFieldDiscovery:'inspect',manual:'README.md'};
  if(cmd==='discover')return storage.discover(o.root);
  const s=storage.load(o.input),image=o.image||process.env.STORYSAVE_IMAGE;
  if(['edit','progress','validate'].includes(cmd)&&!image)usage('Select the Xbox title image with --image or STORYSAVE_IMAGE.');
  const c=image?codec(image):null,opened=openStory(s.data,c);
  if(cmd==='inspect'||cmd==='validate')return details(s,opened);
  if(cmd==='restore'&&s.source!=='archive')usage('Restore requires a .viss backup.');
  const format=o.format??(['restore','import'].includes(cmd)?'victory':'archive');
  if(!['archive','asav','victory','xcl','jsav'].includes(format))usage('Unsupported output format.');
  if(format==='jsav' && (cmd!=='export'||!c))usage('Decoded JSAV export requires export and a supported title image.');
  if(['import','restore'].includes(cmd)&&!['victory','xcl'].includes(format))usage('Import or restore requires victory or xcl.');
  let source=s,state=opened,changes=[];
  if(cmd==='progress'){
    if(o['donor-header']){
      const raw=storage.file(o.donor,16*1024*1024),header=storage.file(o['donor-header'],368);
      const converted=fromDecoded(s.data,opened,raw,header,c);
      source=storage.update(s,converted.data);state=converted.opened;
      changes.push({field:'decodedDonor',before:null,after:storage.sha(raw),headerSha256:storage.sha(header),completionPercent:converted.completionPercent});
    }else{source=storage.load(o.donor);state=openStory(source.data,c);}
    check(opened.doc.entries.length===state.doc.entries.length&&opened.doc.entries.every((e,i)=>opened.plain.readUInt32LE(e.at)===state.plain.readUInt32LE(state.doc.entries[i].at)),'Donor block schema differs.');
    changes.push({field:'wholeStorySnapshot',before:s.meta.sha256,after:source.meta.sha256,beforeTitle:s.meta.title,afterTitle:source.meta.title,beforeStory:opened.mapping.states,afterStory:state.mapping.states});
    o.slot??=s.meta.slot;o.display??=s.names[1];
  }
  if(cmd==='edit'&&!['title','display','slot','saved-at'].some(k=>o[k]!==undefined)&&!Object.keys(o.fields).length)usage('Supply a metadata or field change.');
  check(!o.slot||((o.slot==='SARC0015')===(source.meta.slot==='SARC0015')),'Autosave and manual save classes cannot be interchanged.');
  let output=source;
  if(['edit','progress'].includes(cmd)){
    const result=rebuild(source.data,c,state,o);changes.push(...result.changes);
    output=storage.update(source,result.data,o.display);
    if(output.names[1]!==source.names[1])changes.push({field:'providerDisplay',before:source.names[1],after:output.names[1]});
  }
  if(format==='asav'&&o.display!==undefined)usage('A raw ASAV has no provider display name.');
  if(['victory','xcl'].includes(format)&&!o.out)usage('Supply --out with an existing provider or staging folder.');
  const ext=format==='asav'?'.asav':format==='jsav'?'.jsav':'.viss',out=o.out||path.join(process.cwd(),output.names[0]+'.'+cmd+ext);
  const target=storage.destination(out,format,output);
  const fingerprint=storage.sha(storage.encode(output));
  const plan=storage.sha(Buffer.from(JSON.stringify([cmd,target,format,storage.sha(storage.encode(s)),fingerprint,changes])));
  if(o.expect)check(o.expect===plan,'Source, destination or requested changes differ from the preview.');
  if(!o['dry-run'])storage.write(output,target,format,opened.plain);
  return {dryRun:!!o['dry-run'],output:target,format,slot:output.names[0],title:output.meta.title,changes,planSha256:plan,
    dataSha256:output.meta.sha256,snapshotSha256:fingerprint,decodedSha256:format==='jsav'?storage.sha(opened.plain):undefined,integrityTrailer:c?'passed':'unchecked'};
}
function main(){
  let payload;
  try{payload={apiVersion:1,ok:true,result:run(process.argv.slice(2))};}
  catch(err){const status=err.status??(typeof err.code==='string'&&/^(?:EACCES|EPERM|ENOENT|EIO|ENOSPC|EEXIST|ENOTDIR|EMFILE|EBUSY|EXDEV|EROFS)/.test(err.code)?4:3);process.exitCode=status;
    payload={apiVersion:1,ok:false,error:{code:['','','usage','validation','io'][status],message:err.message}};}
  process.stdout.write(JSON.stringify(payload)+'\n');
}
if(require.main===module)main();
module.exports={run};

