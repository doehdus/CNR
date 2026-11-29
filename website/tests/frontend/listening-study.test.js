import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
class Element {
 constructor(tag='div'){this.tagName=tag;this.children=[];this.listeners={};this.value='';this.disabled=false;this.ended=false;this.hidden=false;this.classList={toggle(){}};}
 append(...nodes){this.children.push(...nodes);}addEventListener(name,listener){this.listeners[name]=listener;}
 replaceChildren(...nodes){this.children=nodes;}
 removeAttribute(){}reset(){this.resetCalled=true;}async play(){this.played=(this.played||0)+1;}
}
test('기존 선택 카드와 반복 재생·완료 기록·ID 없는 참여 및 입력 값을 보존한다',async t=>{
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 const storage=new Map([['five-methods-20261128-v2-participant',JSON.stringify({token:'a'.repeat(64)})]]);
 const globals={document:{querySelector:get,createElement:tag=>new Element(tag),createTextNode:text=>text},location:{href:'https://test.local/website/listening-study.html?group=1'},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},FormData:class{get(k){return k==='naturalness_score'?'5':k==='noise_score'?'1':'choice-'+k;}}};
 for(const [name,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{configurable:true,value});t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);}
 let state={participant_id:'P001',group:'1',current_index:0,total:12,completed:false,playback_count:0,playback_completed:false,audio_url:'/api/listening-study/audio/opaque-ticket'};let plays=0,submitted;const eventIds=new Set();
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.endsWith('/join')){assert.deepEqual(JSON.parse(options.body),{token:'a'.repeat(64)});return Response.json(state);}
  if(url.endsWith('/state'))return Response.json(state);
  if(url.endsWith('/start')){plays++;state={...state,playback_count:1,audio_url:'/api/listening-study/audio/opaque-ticket'};return Response.json(state);}
  if(url.includes('/audio/'))return new Response('RIFFtestWAVEaudio');
  if(url.endsWith('/finish')){plays++;const input=JSON.parse(options.body);assert(!eventIds.has(input.event_id));eventIds.add(input.event_id);state={...state,playback_count:plays,playback_completed:true,questions:Array.from({length:4},(_,i)=>({id:'q'+i,prompt:'질문'+i,options:[{id:'choice-q'+i,label:'기존 보기'},{id:'unknown',label:'모르겠음'}]}))};return Response.json(state);}
  if(url.endsWith('/response')){submitted=JSON.parse(options.body);state={...state,current_index:1,playback_count:0,playback_completed:false};return Response.json(state);}
  throw Error('Unexpected URL '+url);
 });
 await import('../../.sites-runtime/public/website/js/listening-study-participant.js?test');await new Promise(r=>setImmediate(r));
 assert.equal(get('#join').hidden,false);await get('#join-form').listeners.submit({preventDefault(){}});assert.equal(JSON.parse(storage.get('five-methods-20261128-v2-participant')).joined,true);
 assert.equal(get('#submit').disabled,true);assert.equal(get('#audio').src,state.audio_url);
 get('#audio').listeners.play();assert.equal(get('#submit').disabled,true);
 get('#audio').ended=true;await get('#audio').listeners.ended();assert.equal(get('#submit').disabled,false);
 get('#audio').listeners.play();assert.equal(get('#submit').disabled,true);await get('#audio').listeners.ended();assert.equal(plays,2);assert.equal(get('#submit').disabled,false);
 await get('#retry').listeners.click();assert.equal(plays,2);assert.match(get('#play-status').textContent,/2회/);
 assert.equal(get('#key-questions').children[0].className,'survey-question');assert.equal(get('#key-questions').children[0].children[1].children[0].className,'survey-option');
 assert.equal(get('#key-questions').children.length,4);await get('#answer-form').listeners.submit({preventDefault(){},currentTarget:get('#answer-form')});
 assert.deepEqual(submitted,{trial_index:0,answers:{q0:'choice-q0',q1:'choice-q1',q2:'choice-q2',q3:'choice-q3'},naturalness_score:5,noise_score:1});assert.equal(get('#submit').disabled,true);assert.equal(get('#answer-form').resetCalled,true);
});
test('새 설문은 조건·정답·파일명과 홈페이지 링크를 노출하지 않고 5개 참여 URL을 제공한다',async()=>{
 const html=await readFile(new URL('../../src/listening-test/listening-study.html',import.meta.url),'utf8');
 assert.match(html,/name="viewport"/);assert.match(html,/<audio[^>]*\scontrols/);assert.doesNotMatch(html,/href="(?:\.\/|#|index\.html|\/website)/);
 assert.doesNotMatch(html,/STOI|ESTOI|BPF|SS01|Wiener01|instruction01|warning01/);
 assert.doesNotMatch(html,/<textarea/);assert.match(html,/key-questions/);
 assert.doesNotMatch(html,/participant-code|placeholder="진행자가/);
 assert.match(html,/css\/prefilter-listening.css/);assert.match(html,/participant-shell prefilter-participant/);assert.match(html,/survey-button survey-submit/);
 const home=await readFile(new URL('../../src/collection/index.html',import.meta.url),'utf8');for(let i=1;i<=5;i++)assert(home.includes(`listening-study.html?group=${i}`));
});
