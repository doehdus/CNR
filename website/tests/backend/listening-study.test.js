import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sqliteD1 } from '../helpers/sqlite-d1.mjs';
import { listeningStudyRequest } from '../../backend/surveys/listening-study.ts';
import { PREFILTER_QUESTIONS } from '../../backend/surveys/prefilter-questions.ts';
import { prefilterQuestions } from '../../backend/surveys/prefilter.ts';
import { createHash } from 'node:crypto';
const history=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8'));
const assignment=history.find(s=>s.study_id==='fixed-groups-20261129-v1');
const finalAssignment=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/assignment.json',import.meta.url),'utf8'));
const available=async()=>new Map([finalAssignment,assignment,...history].flatMap(a=>a.groups.flatMap(g=>g.trials)).map(r=>[r.audio_path,{sha256:r.sha256,size:r.size}]));
function setup(t,provided=assignment){const store=sqliteD1();t.after(store.close);const assetPaths=[];const assets={async fetch(request){assetPaths.push(new URL(request.url).pathname);return new Response('RIFFtestWAVEaudio');}};
 const call=(path,method='GET',body,token='a'.repeat(64),user)=>listeningStudyRequest(new Request('https://test.local/api/listening-study/'+path,{method,headers:{Authorization:'Bearer '+token,...(user?{'oai-authenticated-user-id':user}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),store.DB,assets,available,provided);
 return {...store,call,assetPaths};}

test('신규 최종 8개 실제 WAV·고정 순서·반복 청취·응답 저장·집계와 이전 회차 보존',async t=>{
 const {DB,call:oldCall}=setup(t,assignment);
 await oldCall('groups/1/join','POST',{token:'b'.repeat(64)},'b'.repeat(64));
 const old=await DB.prepare('SELECT * FROM listening_participants WHERE study_id=?').bind(assignment.study_id).first();
 const assets={async fetch(request){const pathname=new URL(request.url).pathname;assert(pathname.startsWith('/dataset/audio/'));return new Response(readFileSync(new URL('../../public'+pathname,import.meta.url)),{headers:{'Content-Type':'audio/wav'}});}};
 const call=(action,method='GET',body)=>listeningStudyRequest(new Request('https://test.local/api/listening-study/'+action,{method,headers:{Authorization:'Bearer '+'a'.repeat(64),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),DB,assets,available,finalAssignment);
 assert.equal(finalAssignment.study_id,'final-eight-20261203-v1');
 const expected=[['instruction05','complex',0,'D'],['warning01','changing',5,'A'],['instruction02','single',5,'F'],['warning02','changing',0,'O'],['instruction03','complex',0,'A'],['warning04','complex',5,'D'],['instruction04','changing',5,'O'],['warning03','single',0,'F']];
 assert.deepEqual(finalAssignment.groups[0].trials.map(r=>[r.sentence_id,r.noise_type,r.snr,r.processing_id]),expected);
 let state=await(await call('groups/1/join','POST',{token:'a'.repeat(64)})).json();assert.equal(state.total,8);
 const person=await DB.prepare('SELECT * FROM listening_participants WHERE study_id=?').bind(finalAssignment.study_id).first();
 assert.deepEqual(JSON.parse(person.order_json),[0,1,2,3,4,5,6,7]);
 for(let index=0;index<8;index++){
  const response=await call(state.audio_url.replace('/api/listening-study/',''));assert.equal(response.status,200);
  assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),finalAssignment.groups[0].trials[index].sha256);
  for(let play=0;play<2;play++){
   if(play)await call('groups/1/start','POST',{trial_index:index});
   await DB.prepare('UPDATE listening_plays SET started_at=? WHERE participant_id=? AND trial_index=?').bind('2020-01-01T00:00:00.000Z',person.id,index).run();
   state=await(await call('groups/1/finish','POST',{trial_index:index,event_id:String(index)+String(play)+'e'.repeat(30)})).json();
  }
  assert.equal(state.playback_count,2);
  state=await(await call('groups/1/response','POST',{trial_index:index,answers:Object.fromEntries(state.questions.map(q=>[q.id,q.options[0].id])),naturalness_score:4,noise_score:3})).json();
 }
 assert.equal(state.completed,true);assert.equal(state.total,8);
 const summary=await(await call('summary')).json();assert.equal(summary.study.groups.length,1);assert.equal(summary.analysis.participants,1);assert.equal(summary.analysis.completed,1);assert.equal(summary.analysis.included_responses,8);
 assert.deepEqual(summary.analysis.methods.map(m=>m.response_count),[2,2,2,2]);
 assert.deepEqual(await DB.prepare('SELECT * FROM listening_participants WHERE id=?').bind(old.id).first(),old);
 assert.equal((await(await oldCall('summary')).json()).analysis.participants,1);
});

test('홈페이지 공개 현황은 집계만 제공하고 원응답 관리는 인증을 유지한다',async t=>{
 const {call}=setup(t);
 const info=await (await call('info')).json();
 assert.equal(info.study.groups.length,5);assert.equal(info.study.groups[0].trial_count,10);
 assert.match(info.study.groups[0].url,/group=1&study=fixed-groups/);
 await call('groups/1/join','POST',{token:'a'.repeat(64)});
 const response=await call('summary');assert.equal(response.status,200);
 const value=await response.json();assert.equal(value.analysis.participants,1);
 assert.equal(value.study.audio_count,48);assert.equal(value.study.assigned_count,50);
 assert.deepEqual(value.study.methods.map(m=>m.id),['A','B','D','E']);
 assert.equal(value.analysis.groups[0].participants,1);
 const text=JSON.stringify(value);
 for(const key of ['token_hash','order_json','user_answer','participant_id','participant_code','keyword_answers','trials','sha256','audio_path'])assert(!text.includes('"'+key+'"'));
 assert.equal((await call('admin/results')).status,403);
});

test('후속 회차의 그룹 번호와 실제 문항 수로 참여한다',async t=>{
 const next=structuredClone(assignment);next.version=3;next.study_id='variable-groups-fixture';
 next.methods={A:{label:'Mixture',prefilter_id:null,postfilter_id:null,audio_prefix:'data/mixed'}};
 const trial=assignment.groups[0].trials[0];
 next.groups=Array.from({length:6},(_,i)=>({id:String(i+1),trials:[{...trial,group_id:String(i+1),trial_id:'g'+(i+1),position:1}]}));
 next.planned_audio_count=next.actual_audio_count=1;next.planned_assignment_count=next.actual_assignment_count=6;
 const {call}=setup(t,next);const response=await call('groups/6/join','POST',{token:'a'.repeat(64)});
 assert.equal(response.status,200);const state=await response.json();assert.equal(state.group,'6');assert.equal(state.total,1);assert.equal(state.current_index,0);
 const summary=await (await call('summary')).json();assert.equal(summary.study.groups.length,6);assert.equal(summary.analysis.groups[5].participants,1);
 assert.equal((await call('groups/7/state')).status,404);
});
test('기존 클릭형 4문항·4지선다+모르겠음과 확정 숫자 보기를 재사용한다',()=>{
 for(const [sentence,quantity] of [['instruction03','세 개'],['instruction06','다섯 개']]){
  const questions=prefilterQuestions({id:'fixed-participant'},0,sentence);
  assert.equal(questions.length,4);assert(questions.every(q=>q.options.length===5));
  assert(questions[1].options.some(o=>o.label===quantity));assert(questions[1].options.some(o=>o.label==='모르겠음'));
  assert.equal(PREFILTER_QUESTIONS[sentence][1].correct,quantity);
  assert.deepEqual(questions,prefilterQuestions({id:'fixed-participant'},0,sentence));
 }
});

test('모든 그룹의 서로 다른 참가자도 표의 1~10 순서로 재생하고 재접속한다',async t=>{
 const {DB,call}=setup(t);
 for(const group of assignment.groups){
  for(const prefix of ['a','b']){
   const token=prefix.repeat(63)+group.id;
   const response=await call('groups/'+group.id+'/join','POST',{token},token);assert.equal(response.status,200);
   const state=await response.json();assert.equal(state.total,10);assert.equal(state.questions.length,4);assert.equal(state.playback_completed,false);
   const person=await DB.prepare('SELECT * FROM listening_participants WHERE participant_code=? AND group_id=?').bind(state.participant_id,group.id).first();
   assert.deepEqual(JSON.parse(person.order_json),[0,1,2,3,4,5,6,7,8,9]);
   assert.deepEqual(await (await call('groups/'+group.id+'/state','GET',undefined,token)).json(),state);
   await call('groups/'+group.id+'/join','POST',{token},token);
   assert.equal((await DB.prepare('SELECT order_json FROM listening_participants WHERE id=?').bind(person.id).first()).order_json,person.order_json);
  }
 }
});

test('새 회차로 변경해도 이전 참가자의 순서·응답·관리 인증을 보존한다',async t=>{
 const [legacy]=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8'));
 const {DB,call}=setup(t,legacy),token='c'.repeat(64);
 let old=await (await call('groups/1/join','POST',{token},token)).json();
 assert.equal(old.questions,undefined);
 const before=await DB.prepare('SELECT * FROM listening_participants WHERE study_id=?').bind(legacy.study_id).first();
 await call(old.audio_url.replace('/api/listening-study/',''),'GET',undefined,token);
 await DB.prepare('UPDATE listening_plays SET started_at=? WHERE participant_id=? AND trial_index=0').bind('2020-01-01T00:00:00.000Z',before.id).run();
 old=await (await call('groups/1/finish','POST',{trial_index:0,event_id:'e'.repeat(32)},token)).json();
 old=await (await call('groups/1/response','POST',{trial_index:0,answers:Object.fromEntries(old.questions.map(q=>[q.id,q.options[0].id])),naturalness_score:3,noise_score:3},token)).json();
 const saved=await DB.prepare('SELECT * FROM listening_responses WHERE participant_id=?').bind(before.id).first();
 const admin='d'.repeat(64);
 assert.equal((await call('control','POST',{token:admin},admin,'researcher')).status,200);
 const resumed=await listeningStudyRequest(new Request('https://test.local/api/listening-study/groups/1/state?study='+legacy.study_id,{headers:{Authorization:'Bearer '+token}}),DB,undefined,available,assignment);
 assert.equal(resumed.status,200);assert.deepEqual(await resumed.json(),old);
 assert.deepEqual(await DB.prepare('SELECT * FROM listening_participants WHERE id=?').bind(before.id).first(),before);
 assert.deepEqual(await DB.prepare('SELECT * FROM listening_responses WHERE id=?').bind(saved.id).first(),saved);
 const results=await listeningStudyRequest(new Request('https://test.local/api/listening-study/admin/results?study='+legacy.study_id,{headers:{Authorization:'Bearer '+admin,'oai-authenticated-user-id':'researcher'}}),DB,undefined,available,assignment);
 assert.equal(results.status,200);assert.equal((await results.json()).responses.length,1);
 const invalid=await listeningStudyRequest(new Request('https://test.local/api/listening-study/groups/1/state?study=unknown'),DB,undefined,available,assignment);assert.equal(invalid.status,404);
});

test('5그룹의 50칸이 지정 WAV로 연결되고 순서대로 저장된 뒤 10개에서 완료한다',async t=>{
 const {DB,call,assetPaths}=setup(t);
 for(const group of assignment.groups){
  const token='f'.repeat(63)+group.id;
  let state=await (await call('groups/'+group.id+'/join','POST',{token},token)).json();
  const person=await DB.prepare('SELECT * FROM listening_participants WHERE participant_code=? AND group_id=?').bind(state.participant_id,group.id).first();
  for(const [index,trial] of group.trials.entries()){
   assert.equal(state.current_index,index);assert.equal(state.total,10);
   const audio=await call(state.audio_url.replace('/api/listening-study/',''),'GET',undefined,token);assert.equal(audio.status,200);
   assert.equal(assetPaths.at(-1),'/dataset/audio/'+trial.audio_path);
   await DB.prepare('UPDATE listening_plays SET started_at=? WHERE participant_id=? AND trial_index=?').bind('2020-01-01T00:00:00.000Z',person.id,index).run();
   state=await (await call('groups/'+group.id+'/finish','POST',{trial_index:index,event_id:String(index).padStart(32,'0')},token)).json();
   const answers=Object.fromEntries(state.questions.map(q=>[q.id,q.options[0].id]));
   state=await (await call('groups/'+group.id+'/response','POST',{trial_index:index,answers,naturalness_score:3,noise_score:3},token)).json();
   const stored=JSON.parse((await DB.prepare('SELECT payload FROM listening_responses WHERE participant_id=? AND trial_index=?').bind(person.id,index).first()).payload);
   for(const key of ['audio_id','sentence_id','noise_type','snr','processing_id','position'])assert.equal(stored[key],trial[key]);
   assert.equal(stored.playback_order,index+1);
  }
  assert.equal(state.completed,true);assert.equal(state.current_index,10);assert.equal(state.audio_url,null);
 }
 assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM listening_responses').first()).n,50);
});
test('순서·그룹 고정, 반복 재생·완료 중복 방지, 이전 기록·원점수·NULL 보존과 관리자 격리',async t=>{
 const {DB,call}=setup(t),token='a'.repeat(64),admin='b'.repeat(64);
 const joined=await call('groups/1/join','POST',{token});assert.equal(joined.status,200);let state=await joined.json();
 assert.match(state.participant_id,/^P-[A-F0-9]{20}$/);
 assert(!JSON.stringify(state).includes('stoi'));assert(!JSON.stringify(state).includes('sentence'));
 const person=await DB.prepare('SELECT * FROM listening_participants WHERE participant_code=?').bind(state.participant_id).first();const order=person.order_json;
 assert.equal((await call('groups/2/join','POST',{token,participant_id:'P001'})).status,409);
 await call('groups/1/join','POST',{token});assert.equal((await DB.prepare('SELECT order_json FROM listening_participants WHERE id=?').bind(person.id).first()).order_json,order);
 assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM listening_participants').first()).n,1);
 assert.equal((await call('admin/results')).status,403);
 assert.equal((await call('control','POST',{token:admin},admin)).status,401);
 assert.equal((await call('control','POST',{token:admin},admin,'researcher')).status,200);
 for(let index=0;index<10;index++){
  const trial=assignment.groups[0].trials[JSON.parse(order)[index]];
  const questions=prefilterQuestions(person,index,trial.sentence_id);
  const answer={trial_index:index,answers:Object.fromEntries(questions.map((q,i)=>[q.id,q.options.find(o=>o.label===PREFILTER_QUESTIONS[trial.sentence_id][i].correct).id])),naturalness_score:5,noise_score:1};
  assert.equal((await call('groups/1/response','POST',answer)).status,409);
  state=await (await call('groups/1/start','POST',{trial_index:index})).json();assert(!state.audio_url.includes(trial.audio_path));
  assert.deepEqual(state.questions,questions);
  assert.equal((await call('groups/1/start','POST',{trial_index:index})).status,200);
  assert.equal((await call(state.audio_url.replace('/api/listening-study/',''))).status,200);
  assert.equal((await call(state.audio_url.replace('/api/listening-study/',''),'GET',undefined,'')).status,200);
  const playEvent={trial_index:index,event_id:String(index).padStart(32,'0')};
  assert.equal((await call('groups/1/finish','POST',playEvent)).status,409);
  await DB.prepare('UPDATE listening_plays SET started_at=? WHERE participant_id=? AND trial_index=?').bind('2020-01-01T00:00:00.000Z',person.id,index).run();
  assert.equal((await call('groups/1/finish','POST',playEvent)).status,200);
  assert.equal((await (await call('groups/1/finish','POST',playEvent)).json()).playback_count,1);
  if(index===0)await DB.prepare('DELETE FROM listening_completed_plays WHERE participant_id=? AND trial_index=?').bind(person.id,index).run();
  assert.equal((await (await call('groups/1/finish','POST',{trial_index:index,event_id:'e'.repeat(32)})).json()).playback_count,2);
  assert.equal((await call('groups/1/response','POST',answer)).status,200);
  assert.equal((await call('groups/1/response','POST',answer)).status,200);
  assert.equal((await call('groups/1/response','POST',{...answer,noise_score:2})).status,409);
 }
 const finished=await (await call('groups/1/state')).json();assert.equal(finished.completed,true);
 const result=await (await call('admin/results','GET',undefined,admin,'researcher')).json();assert.equal(result.responses.length,10);assert.equal(result.analysis.completed,1);assert(!JSON.stringify(result.participants).includes('token_hash'));
 for(const row of result.responses)if('ABC'.includes(row.processing_id)){assert.equal(row.stoi,null);assert.equal(row.estoi,null);}
 assert(result.responses.every(r=>r.playback_count===2&&r.playback_policy==='repeat-allowed-v1'));
 const row=result.responses[0],before=row.user_answer;
 assert.equal((await call('admin/review','POST',{request_id:'d'.repeat(32),response_id:row.response_id,matches:[true,false,true,false],reason:'원응답 수동 확인'},admin,'researcher')).status,200);
 const reviewed=await (await call('admin/results','GET',undefined,admin,'researcher')).json();assert.equal(reviewed.responses[0].keyword_accuracy,50);assert.equal(reviewed.responses[0].user_answer,before);assert.equal(reviewed.responses[0].auto_grade.keyword_accuracy,100);assert.equal(reviewed.responses[0].review_history.length,1);
 assert.equal((await call('admin/results','GET',undefined,admin,'other')).status,403);
});
