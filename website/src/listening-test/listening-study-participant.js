import { STUDY_SCALES } from './listening-study.js';
const $ = selector => document.querySelector(selector);
const group = new URL(location.href).searchParams.get('group');
const storageKey = 'five-methods-20261128-v2-participant';
const random = () => [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
let credential, state, busy = false, renderedQuestions = '', trial = -1, playing = false, savingPlays = false;
const pendingPlays = [];
try { credential = JSON.parse(localStorage.getItem(storageKey) || 'null') || {token:random()}; localStorage.setItem(storageKey,JSON.stringify(credential)); }
catch { $('#message').textContent='참여 정보 저장을 사용할 수 없습니다. 브라우저의 사이트 저장을 허용한 뒤 다시 접속해 주세요.'; }
async function api(action, data) {
  const response=await fetch(`/api/listening-study/groups/${group}/${action}`,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+credential.token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const value=await response.json();if(!response.ok)throw Error(value.error);return value;
}
function message(error='') { $('#message').textContent=error instanceof Error?error.message:error;$('#message').hidden=!error;$('#message').classList.toggle('error',error instanceof Error);$('#retry').hidden=!(error instanceof Error); }
function choice(name,prompt,options) {
  const field=document.createElement('fieldset');field.className='survey-question';
  const legend=document.createElement('legend');legend.textContent=prompt;field.append(legend);
  const list=document.createElement('div');list.className='survey-options';
  for(const option of options){const label=document.createElement('label');label.className='survey-option';const radio=document.createElement('input');radio.type='radio';radio.name=name;radio.value=String(option.id);radio.required=true;const text=document.createElement('span');text.textContent=option.label;label.append(radio,text);list.append(label);}
  field.append(list);return field;
}
function render() {
  $('#join').hidden=Boolean(state);$('#trial').hidden=!state||state.completed;$('#complete').hidden=!state?.completed;
  if(!state||state.completed)return;
  if(trial!==state.current_index){trial=state.current_index;$('#audio').src=state.audio_url;playing=false;}
  $('#progress').textContent=`음원 ${state.current_index+1} / 12 · 저장 완료 ${state.current_index}개`;
  $('#trial-title').textContent='음원 '+(state.current_index+1);
  $('#submit').textContent=state.current_index===11?'마지막 응답 저장':'응답 저장 후 다음';
  $('#progress-bar').value=state.current_index;
  $('#answer-fields').disabled=!state.playback_completed||busy;$('#submit').disabled=!state.playback_completed||busy||playing||pendingPlays.length>0;
  const questionKey=state.playback_completed?String(state.current_index):'';
  if(questionKey!==renderedQuestions){$('#key-questions').replaceChildren();renderedQuestions=questionKey;
    for(const question of state.playback_completed ? state.questions||[] : [])$('#key-questions').append(choice(question.id,question.prompt,question.options));}
  $('#play-status').textContent=state.playback_completed?`재생 완료 ${state.playback_count}회 · 필요하면 다시 들을 수 있습니다.`:'한 번 끝까지 재생한 뒤 응답을 제출할 수 있습니다.';
}
async function refresh() {
  if(!credential||!/^[1-5]$/.test(group)){message('그룹 참여 주소를 확인하세요.');return;}
  $('#group-label').textContent='그룹 '+group;
  if(credential.joined||credential.code){state=await api('state');}else state=null;
  render();
}
for(const scale of STUDY_SCALES)$('#scales').append(choice(scale.key,scale.label,scale.levels.map((label,i)=>({id:i+1,label:`${i+1}점 · ${label}`}))));
$('#join-form').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;try{busy=true;state=await api('join',{token:credential.token});credential.joined=true;localStorage.setItem(storageKey,JSON.stringify(credential));message();}catch(error){message(error);}finally{busy=false;render();}});
async function savePlays(){if(savingPlays)return;savingPlays=true;try{while(pendingPlays.length){state=await api('finish',pendingPlays[0]);pendingPlays.shift();render();}message();}catch(error){message(error);}finally{savingPlays=false;render();}}
$('#audio').addEventListener('play',()=>{playing=true;render();});
$('#audio').addEventListener('pause',()=>{playing=false;render();});
$('#audio').addEventListener('ended',async()=>{playing=false;pendingPlays.push({trial_index:state.current_index,event_id:random().slice(0,32)});render();await savePlays();});
$('#audio').addEventListener('error',()=>message(new Error('음원을 재생하지 못했습니다. 연결 다시 확인을 눌러 주세요.')));
$('#answer-form').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;const fields=new FormData(event.currentTarget);busy=true;render();try{
  state=await api('response',{trial_index:state.current_index,answers:Object.fromEntries((state.questions||[]).map(q=>[q.id,fields.get(q.id)])),naturalness_score:Number(fields.get('naturalness_score')),noise_score:Number(fields.get('noise_score'))});
  event.currentTarget.reset();message();
}catch(error){message(error);}finally{busy=false;render();}});
$('#retry').addEventListener('click',async()=>{try{if(pendingPlays.length)await savePlays();else{trial=-1;await refresh();message();}}catch(error){message(error);}});
refresh().catch(message);
