import { STUDY_SCALES, LISTENING_STUDY_ID } from './listening-study.js';
const $ = selector => document.querySelector(selector);
const group = new URL(location.href).searchParams.get('group');
const studyId = new URL(location.href).searchParams.get('study') || LISTENING_STUDY_ID;
const storageKey = studyId + '-participant';
const random = () => [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
let credential, state, busy = false, renderedQuestions = '', renderedScreen = '', trial = -1, playing = false, savingPlays = false;
const pendingPlays = [];
// A restored answer position must not override the next audio's starting view.
if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
try { credential = JSON.parse(localStorage.getItem(storageKey) || 'null') || {token:random()}; localStorage.setItem(storageKey,JSON.stringify(credential)); }
catch { $('#message').textContent='참여 정보 저장을 사용할 수 없습니다. 브라우저의 사이트 저장을 허용한 뒤 다시 접속해 주세요.'; }
async function api(action, data) {
  const response=await fetch(`/api/listening-study/groups/${group}/${action}?study=${encodeURIComponent(studyId)}`,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+credential.token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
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
  $('#retry').disabled=busy||playing||savingPlays;
  const screen=state?(state.completed?'complete':`trial:${state.current_index}:${state.audio_url}`):'join';
  const changed=screen!==renderedScreen;renderedScreen=screen;
  const startScreen=()=>{if(!changed)return;
    const title=state?$(state.completed?'#complete-title':'#trial-title'):null;
    title?.focus({preventScroll:true});
    const resetScroll=()=>window.scrollTo({top:0,left:0,behavior:'instant'});
    resetScroll();
    // Reapply after the new questions render so the browser cannot retain the old answer position.
    window.requestAnimationFrame(()=>{if(renderedScreen===screen)resetScroll();});
  };
  if(!state){startScreen();return;}
  $('#progress-bar').max=state.total;
  if(state.completed){$('#audio').pause();$('#audio').removeAttribute('src');$('#complete-count').textContent=`${state.total}개 음원의 응답을 모두 저장했습니다. 참여해 주셔서 감사합니다.`;startScreen();return;}
  if(trial!==state.current_index){trial=state.current_index;$('#answer-form').reset();$('#audio').src=state.audio_url;playing=false;}
  $('#progress').textContent=`음원 ${state.current_index+1} / ${state.total} · 저장 완료 ${state.current_index}개`;
  $('#trial-title').textContent='음원 '+(state.current_index+1);
  $('#submit').textContent=state.current_index===state.total-1?'마지막 응답 저장':'응답 저장 후 다음';
  $('#progress-bar').value=state.current_index;
  $('#answer-fields').disabled=!state.playback_completed||busy;$('#submit').disabled=!state.playback_completed||busy||playing||savingPlays||pendingPlays.length>0;
  const questionKey=state.questions?.length?`${studyId}:${state.current_index}:${state.audio_url}`:'';
  if(questionKey!==renderedQuestions){$('#key-questions').replaceChildren();renderedQuestions=questionKey;
    for(const question of state.questions||[])$('#key-questions').append(choice(question.id,question.prompt,question.options));}
  $('#play-status').textContent=state.playback_completed?`재생 완료 ${state.playback_count}회 · 필요하면 다시 들을 수 있습니다.`:'한 번 끝까지 재생한 뒤 응답을 제출할 수 있습니다.';
  startScreen();
}
async function refresh() {
  if(!credential||!/^[1-9][0-9]*$/.test(group)){message('그룹 참여 주소를 확인하세요.');return;}
  $('#group-label').textContent='그룹 '+group;
  if(credential.joined||credential.code){state=await api('state');}else state=null;
  render();
}
for(const scale of STUDY_SCALES)$('#scales').append(choice(scale.key,scale.label,scale.levels.map((label,i)=>({id:i+1,label:`${i+1}점 · ${label}`}))));
$('#join-form').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;try{busy=true;state=await api('join',{token:credential.token});credential.joined=true;localStorage.setItem(storageKey,JSON.stringify(credential));message();}catch(error){message(error);}finally{busy=false;render();}});
async function savePlays() {
  if(savingPlays)return;
  savingPlays=true;
  try {
    while(pendingPlays.length) {
      const pending=pendingPlays[0],next=await api('finish',pending);
      if(next.current_index!==pending.trial_index||state.current_index!==pending.trial_index) {
        pendingPlays.splice(0);
        throw Error('다른 창에서 평가가 진행됐습니다. 재생을 멈추고 연결을 다시 확인해 주세요.');
      }
      state=next;pendingPlays.shift();render();
    }
    message();
  } catch(error) {message(error);}
  finally {savingPlays=false;render();}
}
$('#audio').addEventListener('play',()=>{if(busy){$('#audio').pause();return;}playing=true;render();});
$('#audio').addEventListener('pause',()=>{playing=false;render();});
$('#audio').addEventListener('ended',async()=>{playing=false;pendingPlays.push({trial_index:state.current_index,event_id:random().slice(0,32)});render();await savePlays();});
$('#audio').addEventListener('error',()=>message(new Error('음원을 재생하지 못했습니다. 연결 다시 확인을 눌러 주세요.')));
$('#answer-form').addEventListener('submit',async event=>{event.preventDefault();if(busy||playing||savingPlays||pendingPlays.length||!state?.playback_completed)return;const form=event.currentTarget,fields=new FormData(form);busy=true;$('#audio').pause();render();try{
  state=await api('response',{trial_index:state.current_index,answers:Object.fromEntries((state.questions||[]).map(q=>[q.id,fields.get(q.id)])),naturalness_score:Number(fields.get('naturalness_score')),noise_score:Number(fields.get('noise_score'))});
  form.reset();message();
}catch(error){message(error);}finally{busy=false;render();}});
$('#retry').addEventListener('click',async()=>{if(busy||playing||savingPlays)return;try{if(pendingPlays.length)await savePlays();else{await refresh();message();}}catch(error){message(error);}});
refresh().catch(message);
