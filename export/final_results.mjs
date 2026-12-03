import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, copyFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCSV } from '../website/shared/research/dataset.js';
import { validateStudy } from '../website/shared/research/listening-study.js';

const defaultRoot=fileURLToPath(new URL('../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
const write=async(p,value)=>{await mkdir(path.dirname(p),{recursive:true});await writeFile(p,JSON.stringify(value,null,2)+'\n');};
const expectedKeys=new Set(['single','complex','changing'].flatMap(noise=>[0,5,10,20].flatMap(snr=>['instruction','warning'].flatMap(kind=>[1,2,3,4,5,6].map(n=>`${noise}/${snr}/${kind}${String(n).padStart(2,'0')}`)))));
export function metricRows(rows,method){
 const selected=rows.filter(row=>(!method.filter||Object.entries(method.filter).every(([k,v])=>row[k]===v))&&(!method.candidate_prefix||row.candidate?.startsWith(method.candidate_prefix)));
 const seen=new Set();
 const result=selected.map(row=>{
  const noise=row.noise,snr=Number(row.snr_db),statement=row.statement||row.sentence_id,key=`${noise}/${snr}/${statement}`;
  if(!expectedKeys.has(key)||seen.has(key))throw Error(`${method.id}: 중복·잘못된 평가 조건`);seen.add(key);
  const stoi=Number(row[method.stoi||'stoi']),estoi=Number(row[method.estoi||'estoi']);
  if(![''+row[method.stoi||'stoi'],''+row[method.estoi||'estoi']].every(v=>v.trim()&&v!=='undefined')||![stoi,estoi].every(v=>Number.isFinite(v)&&Math.abs(v)<=1))throw Error(`${method.id}: 유효하지 않은 원점수`);
  return {method:method.id,noise,snr,statement,category:statement.startsWith('instruction')?'instruction':'warning',stoi,estoi};
 });
 if(result.length!==144||seen.size!==144)throw Error(`${method.id}: 전체 144조건 CSV 필요`);
 return result;
}
export async function exportFinalResults(root=defaultRoot){
 root=path.resolve(root);
 const config=await json(path.join(root,'code/config/final_results.json'));
 const plan=await json(path.join(root,'code/config/final_listening_study.json'));
 const history=await Promise.all(config.history.map(id=>json(path.join(root,`experiment/listening/${id}/assignment.json`))));
 history.forEach(validateStudy);
 const imported=await json(path.join(root,'experiment/imports/final-20261203/manifest.json'));
 const sourceRows=[],sources=[];
 for(const method of config.methods){
  const bytes=await readFile(path.join(root,method.source));
  const receipt=method.id==='log01'?imported.methods.Log01:method.id==='fastenhancer01'?imported.methods.FastEnhancer01:null;
  const expected=receipt?receipt.csv_sha256:(await json(path.join(root,path.dirname(method.source),'result.json'))).artifacts[path.basename(method.source)].sha256;
  if(sha(bytes)!==expected)throw Error(`${method.id}: 완료된 평가 CSV 지문이 변경되었습니다.`);
  sourceRows.push(...metricRows(parseCSV(bytes.toString('utf8')),method));
  sources.push({method:method.id,path:method.source,sha256:sha(bytes)});
 }
 const directory=path.join(root,'website/public/dataset'),stage=path.join(root,`.cache/final-export-${randomUUID()}`);
 await mkdir(stage,{recursive:true});
 const oldCatalog=await json(path.join(directory,'audio/catalog.json')).catch(e=>{if(e.code==='ENOENT')return {files:[]};throw e;});
 const known=new Map(oldCatalog.files.map(row=>[row.path,row]));
 const inputRegistry=await json(path.join(root,'data/metadata/inputs.json'));
 const registered=new Map(inputRegistry.files.map(row=>[row.source,row]));
 const files=new Map();
 async function audio(relative,expected){
  if(files.has(relative)){if(expected&&files.get(relative).sha256!==expected.sha256)throw Error('중복 음원 지문 충돌');return files.get(relative);}
  const match=relative.match(/^(data\/mixed|outputs\/([a-z0-9_]+))\/(single|complex|changing)\/snr(\d{2})\/((?:instruction|warning)0[1-6])\.wav$/);
  if(!match)throw Error('선정 음원의 경로를 확인하세요: '+relative);
  const suffix=`${match[3]}/snr${match[4]}/${match[5]}.wav`;
  const kind=match[1]==='data/mixed'?'mixture':match[2].replace(/^bpf01_/,'');
  const source=kind==='mixture'?`data/mixtures/${suffix}`:`${config.sources[kind]}/${suffix}`;
  let bytes;
  try{bytes=await readFile(path.join(root,source));}
  catch(error){
   if(error.code!=='ENOENT')throw error;
   try{bytes=execFileSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,'-C',root,'show',`HEAD:${source}`],{maxBuffer:4*1024*1024,stdio:['ignore','pipe','ignore']});}
   catch{bytes=await readFile(path.join(directory,'audio',relative));}
  }
  const fingerprint=sha(bytes);
  let record=expected||known.get(relative)||(kind==='mixture'?registered.get(source):null);
  if(!record&&kind!=='fastenhancer01'){
   const processing=await json(path.join(root,config.sources[kind],'result.json'));
   const condition=processing.conditions.find(row=>row.output===suffix);
   if(condition)record={sha256:condition.output_sha256,size:condition.size};
  }
  if(kind==='fastenhancer01')record=imported.selected_audio.find(row=>row.source===source);
  if(record&&(record.sha256!==fingerprint||record.size!==bytes.length))throw Error('선정 WAV의 완료 지문이 다릅니다: '+relative);
  if(!record)throw Error('선정 WAV 지문 근거가 없습니다.');
  if(kind==='omlsa_imcra02'){
   const result=await json(path.join(root,config.sources[kind],'result.json'));
   const row=result.conditions.find(r=>r.output===suffix);
   if(row?.output_sha256!==fingerprint)throw Error('OM-LSA 완료 지문과 다릅니다.');
  }
  // Standard PCM16 is required by the existing participant playback path.
  if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw Error('WAV 형식 오류');
  let offset=12,frames=0,rate=0,channels=0,bits=0;
  while(offset+8<=bytes.length){const name=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4),start=offset+8;if(name==='fmt '){channels=bytes.readUInt16LE(start+2);rate=bytes.readUInt32LE(start+4);bits=bytes.readUInt16LE(start+14);}if(name==='data')frames=size/2;offset=start+size+(size%2);}
  if(rate!==16000||channels!==1||bits!==16||frames<=0)throw Error('16kHz mono PCM16 음원이 필요합니다.');
  const row={path:relative,sha256:fingerprint,size:bytes.length,duration_seconds:frames/rate};
  files.set(relative,row);await mkdir(path.dirname(path.join(stage,'audio',relative)),{recursive:true});await writeFile(path.join(stage,'audio',relative),bytes);return row;
 }
 try{
  for(const study of history)for(const group of study.groups)for(const trial of group.trials)await audio(trial.audio_path,trial);
  const trials=[];
  for(const [index,[statement,noise,snr,processing]] of plan.groups[0].trials.entries()){
   const method=plan.methods[processing],relative=`${method.audio_prefix}/${noise}/snr${String(snr).padStart(2,'0')}/${statement}.wav`;
   const file=await audio(relative);
   trials.push({trial_id:`g1-${index+1}-${statement}`,group_id:'1',audio_id:`${processing}-${noise}-${String(snr).padStart(2,'0')}-${statement}`,audio_path:relative,
    sentence_id:statement,noise_type:noise,snr,processing_id:processing,prefilter_id:method.prefilter_id,postfilter_id:method.postfilter_id,
    sha256:file.sha256,size:file.size,duration_seconds:file.duration_seconds,stoi:null,estoi:null,metric_source:null,position:index+1});
  }
  const assignment={version:3,study_id:plan.study_id,title:plan.title,playback_order:plan.playback_order,metrics_policy:'not-linked',methods:plan.methods,
   questionnaire_version:plan.questionnaire_version,scale_version:plan.scale_version,limitations:plan.limitations,groups:[{id:'1',trials}],
   planned_audio_count:8,actual_audio_count:8,planned_assignment_count:8,actual_assignment_count:8};
  validateStudy(assignment);
  // Create a new immutable round, and preserve every prior assignment.
  const frozen=path.join(root,`experiment/listening/${plan.study_id}`);await mkdir(frozen,{recursive:true});
  const previous=await json(path.join(frozen,'assignment.json')).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
  if(previous&&JSON.stringify(previous)!==JSON.stringify(assignment))throw Error('이미 동결한 최종 회차와 다릅니다. 새 회차가 필요합니다.');
  await write(path.join(frozen,'assignment.json'),assignment);
  const fields=Object.keys(trials[0]),cell=value=>'"'+String(value??'').replaceAll('"','""')+'"';
  await writeFile(path.join(frozen,'listening_test_manifest.csv'),'\uFEFF'+[fields.map(cell).join(','),...trials.map(row=>fields.map(key=>cell(row[key])).join(','))].join('\r\n')+'\r\n');
  const detail={version:1,study_id:plan.study_id,methods:config.methods.map(({id,label})=>({id,label})),representatives:config.representatives,
   rows:sourceRows,sources,history:history.map(s=>({id:s.study_id,title:s.title|| (s.version===1?'이전 12개 평가':'기존 그룹별 10개 평가')})),
   notes:['기존 평가 CSV의 원점수를 그대로 집계했습니다. 새 점수를 만들거나 기존 값을 수정하지 않았습니다.',
    'OM-LSA 및 BPF 기준 지표는 끝단 공통 구간을 사용해 일부 조건에서 다른 방식보다 최대 107샘플(6.6875ms) 짧습니다.',
    '후보 설정에 사용한 동일 자료의 대응 결과이며 독립 최종 검증이 아닙니다.'],
   deployment:{new_audio:8,retained_unique_audio:files.size}};
  await write(path.join(stage,'final-results.json'),detail);
  await write(path.join(stage,'manifest.json'),{version:1,samples:[],noise_sources:[]});
  await write(path.join(stage,'results.json'),[]);
  await write(path.join(stage,'audio/catalog.json'),{version:1,files:[...files.values()]});
  await write(path.join(stage,'listening_study/assignment.json'),assignment);
  await write(path.join(stage,'listening_study/history.json'),history);
  await write(path.join(stage,'export.json'),{version:2,mode:'final-results',audio_files:files.size,metric_rows:sourceRows.length,study_id:plan.study_id});
  const backup=directory+'-previous-'+randomUUID();
  try{await rename(directory,backup);}catch(e){if(e.code!=='ENOENT')throw e;}
  try{await rename(stage,directory);}catch(e){try{await rename(backup,directory);}catch{}throw e;}
  // Previous generated snapshots are cached; research sources are untouched.
  try{await rename(backup,path.join(root,'.cache',path.basename(backup)));}catch(e){if(e.code!=='ENOENT')throw e;}
  return {audio:files.size,metric_rows:sourceRows.length,study_id:plan.study_id};
 }finally{if(stage.startsWith(path.join(root,'.cache')+path.sep))await rm(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)console.log(JSON.stringify(await exportFinalResults()));
