import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sqliteD1 } from '../helpers/sqlite-d1.mjs';
import { listeningStudyRequest } from '../../backend/surveys/listening-study.ts';
import { PREFILTER_QUESTIONS } from '../../backend/surveys/prefilter-questions.ts';
import { prefilterQuestions } from '../../backend/surveys/prefilter.ts';
const assignment=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/assignment.json',import.meta.url),'utf8'));
const available=async()=>new Map(assignment.groups.flatMap(g=>g.trials).map(r=>[r.audio_path,{sha256:r.sha256,size:r.size}]));
function setup(t){const store=sqliteD1();t.after(store.close);const assets={async fetch(){return new Response('RIFFtestWAVEaudio');}};
 const call=(path,method='GET',body,token='a'.repeat(64),user)=>listeningStudyRequest(new Request('https://test.local/api/listening-study/'+path,{method,headers:{Authorization:'Bearer '+token,...(user?{'oai-authenticated-user-id':user}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),store.DB,assets,available,assignment);
 return {...store,call};}
test('기존 클릭형 4문항·4지선다+모르겠음과 확정 숫자 보기를 재사용한다',()=>{
 for(const [sentence,quantity] of [['instruction03','세 개'],['instruction06','다섯 개']]){
  const questions=prefilterQuestions({id:'fixed-participant'},0,sentence);
  assert.equal(questions.length,4);assert(questions.every(q=>q.options.length===5));
  assert(questions[1].options.some(o=>o.label===quantity));assert(questions[1].options.some(o=>o.label==='모르겠음'));
  assert.equal(PREFILTER_QUESTIONS[sentence][1].correct,quantity);
  assert.deepEqual(questions,prefilterQuestions({id:'fixed-participant'},0,sentence));
 }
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
 for(let index=0;index<12;index++){
  const trial=assignment.groups[0].trials[JSON.parse(order)[index]];
  const questions=prefilterQuestions(person,index,trial.sentence_id);
  const answer={trial_index:index,answers:Object.fromEntries(questions.map((q,i)=>[q.id,q.options.find(o=>o.label===PREFILTER_QUESTIONS[trial.sentence_id][i].correct).id])),naturalness_score:5,noise_score:1};
  assert.equal((await call('groups/1/response','POST',answer)).status,409);
  state=await (await call('groups/1/start','POST',{trial_index:index})).json();assert(!state.audio_url.includes(trial.audio_path));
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
 const result=await (await call('admin/results','GET',undefined,admin,'researcher')).json();assert.equal(result.responses.length,12);assert.equal(result.analysis.completed,1);assert(!JSON.stringify(result.participants).includes('token_hash'));
 for(const row of result.responses)if('ABC'.includes(row.processing_id)){assert.equal(row.stoi,null);assert.equal(row.estoi,null);}
 assert(result.responses.every(r=>r.playback_count===2&&r.playback_policy==='repeat-allowed-v1'));
 const row=result.responses[0],before=row.user_answer;
 assert.equal((await call('admin/review','POST',{request_id:'d'.repeat(32),response_id:row.response_id,matches:[true,false,true,false],reason:'원응답 수동 확인'},admin,'researcher')).status,200);
 const reviewed=await (await call('admin/results','GET',undefined,admin,'researcher')).json();assert.equal(reviewed.responses[0].keyword_accuracy,50);assert.equal(reviewed.responses[0].user_answer,before);assert.equal(reviewed.responses[0].auto_grade.keyword_accuracy,100);assert.equal(reviewed.responses[0].review_history.length,1);
 assert.equal((await call('admin/results','GET',undefined,admin,'other')).status,403);
});
