import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateStudy, analyzeStudy } from '../../shared/research/listening-study.js';
const assignment=JSON.parse(readFileSync(new URL('../../public/dataset/listening_study/assignment.json',import.meta.url),'utf8'));
test('60개 배정의 36 NULL·24 기존 측정값과 분포·지문을 검증한다',()=>{
 validateStudy(assignment);const rows=assignment.groups.flatMap(g=>g.trials);
 assert.equal(rows.filter(r=>r.stoi===null&&r.estoi===null).length,36);
 assert.equal(rows.filter(r=>Number.isFinite(r.stoi)&&Number.isFinite(r.estoi)).length,24);
 const altered=structuredClone(assignment);altered.groups[0].trials[0].stoi=0;assert.throws(()=>validateStudy(altered));
 const swapped=structuredClone(assignment);swapped.groups[0].trials[0].audio_path=swapped.groups[0].trials[1].audio_path;assert.throws(()=>validateStudy(swapped));
});
test('상관은 후처리 24음원 평균만 사용하고 참가자를 반복 표본으로 세지 않는다',()=>{
 const people=[],responses=[];
 for(let i=0;i<3;i++)for(const group of assignment.groups){const id=group.id+'-'+i;people.push({id,group_id:group.id});group.trials.forEach((r,index)=>responses.push({...r,participant_id:id,keyword_accuracy:index*7,naturalness_score:1+index%5,noise_score:1+index%5}));}
 const result=analyzeStudy(assignment,people,responses);
 assert.equal(result.responses,180);assert.equal(result.completed,15);
 assert.equal(result.correlations.find(r=>r.x==='stoi').n,24);
 assert.equal(result.correlations.find(r=>r.x==='keyword_accuracy').n,60);
 for(const method of result.methods.filter(r=>'ABC'.includes(r.id))){assert.equal(method.stoi,null);assert.equal(method.estoi,null);}
 assert.equal(result.deltas.find(r=>r.base==='A'&&r.method==='D').stoi.delta,null);
 const filtered=analyzeStudy(assignment,people,responses,true,{snr:'0'});assert.equal(filtered.audio.length,15);assert(filtered.correlations.find(r=>r.x==='stoi').n<=6);
 const empty=analyzeStudy(assignment,[],[]);assert.equal(empty.methods[0].keyword_accuracy,null);assert.equal(empty.correlations[0].rho,null);
});
