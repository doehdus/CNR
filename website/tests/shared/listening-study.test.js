import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateStudy, analyzeStudy, studyMetadata } from '../../shared/research/listening-study.js';
const assignment=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8')).find(s=>s.study_id==='fixed-groups-20261129-v1');
const [legacy]=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8'));

test('후속 회차의 추가 처리 방식과 그룹·문항 수를 설정에서 읽는다',()=>{
 const next=structuredClone(assignment);next.version=3;next.study_id='future-fixture';
 next.methods={F:{label:'BPF01 + Log-MMSE',prefilter_id:'bpf01',postfilter_id:'logmmse01',audio_prefix:'outputs/bpf01_logmmse01'}};
 // Synthetic metadata fixture only; no algorithm or completed audio is produced.
 next.groups=Array.from({length:6},(_,i)=>({id:String(i+1),trials:Array.from({length:i%2+1},(_,j)=>({...assignment.groups[0].trials[0],
  group_id:String(i+1),position:j+1,trial_id:`g${i+1}-${j+1}`,processing_id:'F',prefilter_id:'bpf01',postfilter_id:'logmmse01',
  audio_id:'F-complex-10-warning06',audio_path:'outputs/bpf01_logmmse01/complex/snr10/warning06.wav'}))}));
 next.planned_audio_count=next.actual_audio_count=1;next.planned_assignment_count=next.actual_assignment_count=9;
 validateStudy(next);const meta=studyMetadata(next);assert.equal(meta.groups.length,6);
 assert.equal(meta.groups[5].trial_count,2);assert.match(meta.groups[5].url,/group=6&study=future-fixture/);
 assert.deepEqual(meta.methods,[{id:'F',label:'BPF01 + Log-MMSE'}]);
 const result=analyzeStudy(next,[],[]);assert.deepEqual(result.methods.map(m=>m.id),['F']);
 assert.equal(result.methods[0].keyword_accuracy,null);
 const invalid=structuredClone(next);invalid.methods.F.audio_prefix='../outside';assert.throws(()=>validateStudy(invalid));
 assert.equal(assignment.version,2);assert.equal(assignment.actual_audio_count,48);
});

test('fixed assignment structure',()=>{
 validateStudy(assignment);const rows=assignment.groups.flatMap(g=>g.trials);
 assert.equal(rows.length,50);assert.equal(new Set(rows.map(r=>r.audio_id)).size,48);
 assert(rows.every(r=>r.stoi===null&&r.estoi===null&&r.metric_source===null&&r.prefilter_id!=='bpf02'));
 const altered=structuredClone(assignment);altered.groups[0].trials[0].stoi=0;assert.throws(()=>validateStudy(altered));
 const swapped=structuredClone(assignment);[swapped.groups[0].trials[0],swapped.groups[0].trials[1]]=[swapped.groups[0].trials[1],swapped.groups[0].trials[0]];assert.throws(()=>validateStudy(swapped));
 validateStudy(legacy);assert.equal(legacy.groups.flatMap(g=>g.trials).length,60);
});

test('unique audio aggregation and completion',()=>{
 const people=[],responses=[];
 for(let i=0;i<3;i++)for(const group of assignment.groups){const id=group.id+'-'+i;people.push({id,group_id:group.id});group.trials.forEach((r,index)=>responses.push({...r,participant_id:id,keyword_accuracy:index*7,naturalness_score:1+index%5,noise_score:1+index%5}));}
 const result=analyzeStudy(assignment,people,responses);
 assert.equal(result.responses,150);assert.equal(result.completed,15);assert.equal(result.audio.length,48);
 assert.equal(result.objective_audio_count,0);assert(result.correlations.every(r=>r.x==='keyword_accuracy'));
 assert.equal(result.correlations[0].n,48);
 const shared=result.audio.find(r=>r.audio_id==='B-single-20-warning03');assert.equal(shared.response_count,6);
 assert.equal(shared.keyword_accuracy,(6*7+5*7)/2);
 const partial=responses.filter(r=>!(r.participant_id==='1-0'&&r.position===10));
 const complete=analyzeStudy(assignment,people,partial,true);assert.equal(complete.completed,14);assert.equal(complete.included_responses,140);
 assert.equal(complete.groups.find(g=>g.id==='1').included_responses,20);
 const filtered=analyzeStudy(assignment,people,partial,true,{snr:'0'});
 assert.equal(filtered.included_responses,filtered.audio.reduce((sum,r)=>sum+r.response_count,0));
 assert.equal(filtered.included_responses,filtered.groups.reduce((sum,g)=>sum+g.included_responses,0));
 assert.equal(filtered.included_responses,56);
 const empty=analyzeStudy(assignment,[],[]);assert.equal(empty.methods[0].keyword_accuracy,null);assert.equal(empty.correlations[0].rho,null);
});
