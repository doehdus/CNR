import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeStudy, studyMetadata } from '../../shared/research/listening-study.js';

class Element {
  constructor(){this.children=[];this.listeners={};this.textContent='';this.value='all';}
  setAttribute(name,value){this[name]=value;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  addEventListener(name,listener){this.listeners[name]=listener;}
}
const assignment=JSON.parse(await readFile(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8')).find(s=>s.study_id==='fixed-groups-20261129-v1');
const cells=row=>row.children.map(cell=>cell.textContent);
const rows=host=>host.children[0].children[1].children.map(cells);
const headers=host=>cells(host.children[0].children[0].children[0]);

test('요청한 두 결과 표의 빈 값·전체 행·음원 평균과 유효 응답 필터가 일치한다',async t=>{
  const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  get('#completed').value='0';get('#playback-policy').value='repeat-allowed-v1';
  const storage=new Map(),data={assignment,participants:[],responses:[],keyword_answers:{}};
  const globals={document:{querySelector:()=>null,createElement:()=>new Element(),createTextNode:text=>({textContent:text})},
    location:{href:'https://test.local/website/listening-study-admin.html',pathname:'/website/listening-study-admin.html'},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}};
  for(const [name,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);
  }
  const requests=[];t.mock.method(globalThis,'fetch',async url=>{requests.push(url);return Response.json(url.includes('/summary?')?{study:studyMetadata(assignment),analysis:analyzeStudy(assignment,data.participants,data.responses,false)}:data);});
  const {createListeningStudyDashboard}=await import('../../.sites-runtime/public/website/js/listening-study-admin.js?summary-test');
  await createListeningStudyDashboard({querySelector:get}).load();
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(headers(get('#groups')),['구분','참여 인원','평가 음원 수','유효 응답 수']);
  assert.deepEqual(rows(get('#groups')),[...['1','2','3','4','5'].map(id=>['Group '+id,'—','10','—']),['전체','—','고유 음원 48개','—']]);
  assert.deepEqual(headers(get('#methods')),['처리 방식','핵심정보 전달률','음성 자연스러움','소음 방해 정도']);
  assert.deepEqual(rows(get('#methods')),['Mixture','BPF01','BPF01 + SS01','BPF01 + Wiener01'].map(name=>[name,'—%','—','—']));

  assert.equal(get('#links').children.length,5);assert.match(get('#links').children[0].children[0].href,/group=1&study=fixed-groups/);
  assert(requests.every(url=>url.includes('/summary?')));
  await get('#open-management').listeners.click();
  assert.equal(get('#private-results').hidden,false);
  data.participants=[{id:'complete',group_id:'1',duplicate_submissions:0},{id:'partial',group_id:'2',duplicate_submissions:0},{id:'joined',group_id:'3',duplicate_submissions:0}];
  function response(trial,person,accuracy,naturalness,noise){return {...trial,participant_id:person,participant_code:person,
    keyword_accuracy:accuracy,naturalness_score:naturalness,noise_score:noise,playback_policy:'repeat-allowed-v1',
    correct_keyword_count:accuracy/25,grading_version:'test',review_history:[],user_answer:'{}',auto_grade:{correct_keyword_count:accuracy/25}};}
  data.responses=[...assignment.groups[0].trials.map(r=>response(r,'complete',75,4,2)),...assignment.groups[1].trials.slice(0,2).map(r=>response(r,'partial',25,2,4))];
  await get('#refresh').listeners.click();
  assert.deepEqual(rows(get('#groups')).slice(0,3),[['Group 1','1','10','10'],['Group 2','1','10','2'],['Group 3','1','10','0']]);
  assert.deepEqual(rows(get('#groups')).at(-1),['전체','3','고유 음원 48개','12']);
  assert.deepEqual(rows(get('#methods'))[0],['Mixture','75.0%','4.00','2.00']);
  assert.deepEqual(rows(get('#methods'))[1],['BPF01','62.5%','3.50','2.50']);
  get('#completed').value='1';get('#completed').listeners.change();
  assert.deepEqual(rows(get('#groups'))[1],['Group 2','1','10','0']);
  assert.equal(rows(get('#groups')).at(-1)[3],'10');
  get('#snr').value='0';get('#snr').listeners.change();
  assert.equal(rows(get('#groups')).at(-1)[3],'4');
  assert.deepEqual(rows(get('#methods'))[1],['BPF01','—%','—','—']);
  for(const r of data.responses){r.keyword_accuracy=0;r.naturalness_score=1;r.noise_score=5;}
  await get('#refresh').listeners.click();
  assert.deepEqual(rows(get('#methods'))[0],['Mixture','0.0%','1.00','5.00']);
});

test('두 요약 표를 관리 도구보다 먼저 표시하고 상세 분포는 보존한다',async()=>{
  const html=await readFile(new URL('../../src/listening-test/listening-study-admin.html',import.meta.url),'utf8');
  assert(html.indexOf('id="groups"')<html.indexOf('id="methods"'));
  assert(html.indexOf('id="methods"')<html.indexOf('id="assignment-order"'));
  assert.match(html,/id="method-distributions"/);
  assert.match(html,/높을수록 자연스럽고 소음 방해가 적습니다/);
});
