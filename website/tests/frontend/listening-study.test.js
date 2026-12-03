import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
class Element extends EventTarget {
 constructor(tag='div'){super();this.tagName=tag;this.children=[];this.value='';this.disabled=false;this.hidden=false;this.checked=false;this.paused=true;this.classList={toggle(){}};this.resetCalls=0;this.sourceChanges=0;this.focusCalls=[];}
 focus(options){this.focusCalls.push(options);}
 append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}
 set src(value){this._src=value;this.sourceChanges++;}get src(){return this._src;}
 removeAttribute(name){if(name==='src')this._src=undefined;}
 reset(){this.resetCalls++;for(const e of walk(this))e.checked=false;}
 play(){if(this.paused){this.paused=false;this.dispatchEvent(new Event('play'));}}pause(){if(!this.paused){this.paused=true;this.dispatchEvent(new Event('pause'));}}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const tick=()=>new Promise(r=>setImmediate(r));
let serial=0;
async function fixture(t,{index=0,joined=false}={}){
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 get('#answer-form').append(get('#key-questions'),get('#scales'));
 const study='fixed-groups-20261129-v1',storage=new Map([[study+'-participant',JSON.stringify({token:'a'.repeat(64),joined})]]);
 const scrolls=[],frames=[];
 const globals={window:{history:{scrollRestoration:'auto'},scrollY:0,scrollTo:options=>{scrolls.push(options);globals.window.scrollY=options.top;},requestAnimationFrame:callback=>frames.push(callback)},document:{querySelector:get,createElement:tag=>new Element(tag)},location:{href:'https://test.local/website/listening-study.html?group=1'},localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},FormData:class{constructor(form){this.values=new Map(walk(form).filter(n=>n.checked).map(n=>[n.name,n.value]));}get(k){return this.values.get(k)||null;}}};
 for(const [name,value]of Object.entries(globals)){const old=Object.getOwnPropertyDescriptor(globalThis,name);Object.defineProperty(globalThis,name,{configurable:true,value});t.after(()=>old?Object.defineProperty(globalThis,name,old):delete globalThis[name]);}
 const questions=Array.from({length:4},(_,i)=>({id:'q'+i,prompt:'질문'+i,options:[{id:'choice-q'+i,label:'기존 보기'},{id:'unknown',label:'모르겠음'}]}));
 let state={study_id:study,participant_id:'P001',group:'1',current_index:index,total:10,completed:false,playback_count:0,playback_completed:false,audio_url:'/api/listening-study/audio/ticket-'+index,questions};
 let submitted=[],failResponse=false,loseResponse=false,finishGate=null,plays=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const action=new URL(url,'https://test.local').pathname.split('/').at(-1);
  if(action==='finish'){if(finishGate)await finishGate;plays++;state={...state,playback_count:plays,playback_completed:true,questions};}
  if(action==='response'){
   submitted.push(JSON.parse(options.body));if(failResponse){failResponse=false;throw Error('연결 실패');}
   const next=state.current_index+1;state={...state,current_index:next,completed:next===10,playback_count:0,playback_completed:false,audio_url:'/api/listening-study/audio/ticket-'+next,questions:next===10?undefined:questions};
   if(loseResponse){loseResponse=false;throw Error('응답 수신 실패');}
  }
  return Response.json(state);
 });
 await import('../../.sites-runtime/public/website/js/listening-study-participant.js?test='+serial++);await tick();
 const dispatch=async(id,type)=>{get(id).dispatchEvent(new Event(type,{cancelable:true}));await tick();await tick();};
 const choose=()=>{for(const q of questions)walk(get('#key-questions')).find(n=>n.value==='choice-'+q.id).checked=true;for(const [name,value]of [['naturalness_score','5'],['noise_score','1']])walk(get('#scales')).find(n=>n.name===name&&n.value===value).checked=true;};
 return {get,dispatch,choose,submitted,storage,study,questions,scrolls,paint:()=>frames.splice(0).forEach(callback=>callback()),setFail:()=>failResponse=true,setLost:()=>loseResponse=true,setGate:p=>finishGate=p};
}

test('실제 submit 이벤트의 await 뒤 저장·초기화와 재청취 중 보기·답 유지',async t=>{
 const f=await fixture(t),{get}=f;await f.dispatch('#join-form','submit');
 assert.equal(JSON.parse(f.storage.get(f.study+'-participant')).joined,true);assert.match(get('#progress').textContent,/1 \/ 10/);
 await f.dispatch('#audio','ended');f.choose();const cards=[...get('#key-questions').children],changes=get('#audio').sourceChanges;
 get('#audio').play();await f.dispatch('#answer-form','submit');assert.equal(f.submitted.length,0);
 get('#audio').pause();await f.dispatch('#audio','ended');assert.deepEqual(get('#key-questions').children,cards);assert.equal(get('#audio').sourceChanges,changes);assert(walk(get('#key-questions')).some(n=>n.checked));
 await f.dispatch('#answer-form','submit');assert.equal(f.submitted.length,1);
 assert.deepEqual(f.submitted[0],{trial_index:0,answers:{q0:'choice-q0',q1:'choice-q1',q2:'choice-q2',q3:'choice-q3'},naturalness_score:5,noise_score:1});
 assert.equal(get('#message').hidden,true);assert.match(get('#progress').textContent,/2 \/ 10.*1개/);assert.equal(get('#key-questions').children.length,4);assert(!walk(get('#scales')).some(n=>n.checked));
});

test('전송 실패 시 선택 답 보존과 저장 후 통신 단절 복구',async t=>{
 const f=await fixture(t),{get}=f;await f.dispatch('#join-form','submit');await f.dispatch('#audio','ended');f.choose();
 const cards=[...get('#key-questions').children],resets=get('#answer-form').resetCalls;
 f.setFail();await f.dispatch('#answer-form','submit');assert.match(get('#message').textContent,/연결 실패/);assert.equal(get('#answer-form').resetCalls,resets);assert.deepEqual(get('#key-questions').children,cards);assert(walk(get('#scales')).some(n=>n.checked));
 f.setLost();await f.dispatch('#answer-form','submit');assert.match(get('#message').textContent,/응답 수신 실패/);assert.equal(get('#answer-form').resetCalls,resets);
 await f.dispatch('#retry','click');assert.match(get('#progress').textContent,/2 \/ 10.*1개/);assert.equal(f.submitted.length,2);assert.equal(get('#message').hidden,true);
});

test('완료 요청 대기 중 재청취에서 보기 유지와 10번째 응답 완료',async t=>{
 const f=await fixture(t,{index:9,joined:true}),{get}=f;
 await f.dispatch('#audio','ended');f.choose();const cards=[...get('#key-questions').children];
 let release;f.setGate(new Promise(r=>release=r));get('#audio').dispatchEvent(new Event('ended'));await tick();get('#audio').play();assert.equal(get('#submit').disabled,true);
 release();await tick();await tick();assert.deepEqual(get('#key-questions').children,cards);assert(walk(get('#key-questions')).some(n=>n.checked));
 const beforeComplete=f.scrolls.length;get('#audio').pause();await f.dispatch('#answer-form','submit');assert.equal(f.scrolls.length,beforeComplete+1);assert.equal(get('#complete-title').focusCalls.length,1);assert.equal(get('#complete').hidden,false);assert.match(get('#complete-count').textContent,/10개/);assert.equal(get('#audio').src,undefined);assert.equal(get('#message').hidden,true);
});

test('그룹 청취 화면은 홈페이지 현황으로 돌아가며 조건·정답·파일명은 노출하지 않는다',async()=>{
 const html=await readFile(new URL('../../src/listening-test/listening-study.html',import.meta.url),'utf8');
 assert.match(html,/<h2 id="trial-title" tabindex="-1"/);assert(html.indexOf('id="key-questions"')<html.indexOf('id="scales"'));
 assert.match(html,/<html[^>]*class="listening-study-page"/);
 assert.match(html,/name="viewport"/);assert.match(html,/<audio[^>]*\scontrols/);assert.match(html,/href="\/website\/#listening-test"/);
 assert.doesNotMatch(html,/STOI|ESTOI|BPF|SS01|Wiener01|instruction01|warning01/);
 assert.doesNotMatch(html,/<textarea/);assert.match(html,/key-questions/);
 assert.doesNotMatch(html,/participant-code|placeholder="진행자가/);
 assert.match(html,/css\/prefilter-listening.css/);assert.match(html,/participant-shell prefilter-participant/);assert.match(html,/survey-button survey-submit/);
 const home=await readFile(new URL('../../src/collection/index.html',import.meta.url),'utf8');assert.match(home,/id="listening-study-dashboard"/);assert.match(home,/그룹 번호로 청취평가 이동/);assert.match(home,/id="groups"/);assert.match(home,/id="methods"/);
});


test('다음 음원·완료·서버 복구에서 화면 위로 이동하며 재청취·저장 실패는 위치를 유지한다',async t=>{
 const f=await fixture(t),{get}=f;assert.equal(window.history.scrollRestoration,'manual');
 await f.dispatch('#join-form','submit');assert.equal(get('#trial-title').focusCalls.length,1);
 f.paint();assert.equal(window.scrollY,0);
 await f.dispatch('#audio','ended');f.choose();const first=f.scrolls.length;
 get('#audio').play();get('#audio').pause();await f.dispatch('#audio','ended');
 assert.equal(f.scrolls.length,first);
 f.setFail();await f.dispatch('#answer-form','submit');assert.equal(f.scrolls.length,first);
 assert(walk(get('#scales')).some(n=>n.checked));
 await f.dispatch('#answer-form','submit');assert.equal(f.scrolls.length,first+1);
 assert.deepEqual(f.scrolls.at(-1),{top:0,left:0,behavior:'instant'});
 assert.equal(get('#trial-title').focusCalls.length,2);
 window.scrollY=1200;f.paint();assert.equal(window.scrollY,0);assert.equal(f.scrolls.length,first+2);
 await f.dispatch('#audio','ended');f.choose();f.setLost();await f.dispatch('#answer-form','submit');
 assert.equal(f.scrolls.length,first+2);await f.dispatch('#retry','click');
 assert.equal(f.scrolls.length,first+3);window.scrollY=1200;f.paint();assert.equal(window.scrollY,0);
});


test('첫 재생 전부터 내용 질문 다음에 평점을 표시하고 재생 완료·클릭·재청취로 재배치하지 않는다',async t=>{
 const f=await fixture(t),{get}=f;await f.dispatch('#join-form','submit');
 assert.equal(get('#answer-form').hidden,false);assert.equal(get('#answer-fields').disabled,true);
 const content=[...get('#key-questions').children],ratings=[...get('#scales').children];
 assert.equal(content.length,4);assert.equal(ratings.length,2);
 assert.equal(ratings[0].children[0].textContent,'음성 자연스러움');
 assert.deepEqual(get('#answer-form').children,[get('#key-questions'),get('#scales')]);
 await f.dispatch('#audio','ended');assert.equal(get('#answer-fields').disabled,false);f.choose();
 get('#audio').play();get('#audio').pause();await f.dispatch('#audio','ended');
 assert.deepEqual(get('#scales').children,ratings);assert.deepEqual(get('#key-questions').children,content);
 assert(walk(get('#scales')).some(n=>n.checked));
});
