import { analyzeStudy, studyMetadata } from './listening-study.js';
import qrcode from '../vendor/qrcode.mjs';
export function createListeningStudyDashboard(root){
const $=s=>root.querySelector(s), el=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const random=n=>[...crypto.getRandomValues(new Uint8Array(n))].map(x=>x.toString(16).padStart(2,'0')).join('');
let studyId=new URL(location.href).searchParams.get('study')||'',token='',data=null,analysis=null,metadata=null,loading=null,reloadRequested=false;
function configure(study){
 const changed=studyId!==study.study_id||!metadata;
 studyId=study.study_id;metadata=study;
 const key=studyId+'-control';token=localStorage.getItem(key);if(!token){token=random(32);localStorage.setItem(key,token);}
 const login=$('a[href^="/signin-with-chatgpt"]');if(login)login.href='/signin-with-chatgpt?return_to='+encodeURIComponent(location.pathname+'?'+new URLSearchParams({...(studyId?{study:studyId}:{}),...filters()})+location.hash);
 $('#study-description').textContent=`${study.groups.length}그룹 · 총 ${study.assigned_count}개 배정 · 고유 음원 ${study.audio_count}개. ${study.playback_order==='group-fixed-v1'?'그룹별 순서는 고정됩니다.':'기존 참가자별 저장 순서를 보존합니다.'}`;
 if(changed)renderLinks();
}
const fmt=(n,d=3)=>Number.isFinite(n)?n.toFixed(d):'—';
let methodNames={};
async function api(path,body){const r=await fetch('/api/listening-study/'+path+'?'+new URLSearchParams({...(studyId?{study:studyId}:{}),...filters()}),{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const value=await r.json();if(!r.ok)throw Error(value.error);return value;}
function table(host,headers,rows){const t=el('table');t.className='result-table';const head=el('thead'),tr=el('tr');headers.forEach(x=>tr.append(el('th',x)));head.append(tr);t.append(head);const body=el('tbody');rows.forEach(values=>{const row=el('tr');values.forEach(v=>row.append(el('td',String(v??'—'))));body.append(row);});t.append(body);host.replaceChildren(t);}
function filters(){return {completed:$('#completed').value,noise:$('#noise').value,snr:$('#snr').value,category:$('#category').value,playback_policy:$('#playback-policy').value};}
async function load(){
 if(loading){reloadRequested=true;return loading;}
 loading=(async()=>{try{
  const value=await api('summary');configure(value.study);renderSummary(value.analysis);
  if(data){data=await api('admin/results');render();}
  $('#status').textContent='저장된 청취평가 현황을 확인했습니다.';
 }catch(error){$('#status').textContent=error.message;}finally{loading=null;if(reloadRequested){reloadRequested=false;queueMicrotask(load);}}})();
 return loading;
}
async function loadPrivate(){try{if(!metadata){await load();if(!metadata)return;}data=await api('admin/results');$('#private-results').hidden=false;render();$('#status').textContent='연구자 관리 기능을 열었습니다.';}catch(error){$('#status').textContent=error.message;}}
function renderSummary(result){
 const groupRows=metadata.groups.map(g=>{const row=result.groups.find(r=>r.id===g.id);return [g.label,row?.participants||'—',g.trial_count,row?.participants?row.included_responses:'—'];});
 groupRows.push(['전체',result.participants||'—',`고유 음원 ${metadata.audio_count}개`,result.participants?result.included_responses:'—']);
 table($('#groups'),['구분','참여 인원','평가 음원 수','유효 응답 수'],groupRows);
 table($('#methods'),['처리 방식','핵심정보 전달률','음성 자연스러움','소음 방해 정도'],metadata.methods.map(m=>{const row=result.methods.find(r=>r.id===m.id);return [m.label,fmt(row?.keyword_accuracy,1)+'%',fmt(row?.naturalness_score,2),fmt(row?.noise_score,2)];}));
 $('#counts').textContent=`참여 ${result.participants}명 · 완료 ${result.completed}명 · 저장 ${result.responses}응답 · 유효 ${result.included_responses}응답`;
}
function renderLinks(){
 methodNames=Object.fromEntries(metadata.methods.map(m=>[m.id,m.label]));$('#links').replaceChildren();
 for(const group of metadata.groups){const card=el('article'),url=new URL(group.url,location.href),link=el('a','그룹 '+group.id);link.href=url.href;link.className='button primary';
 const address=el('input');address.readOnly=true;address.value=url.href;address.setAttribute('aria-label',group.label+' 참여 URL');
 const details=el('details'),summary=el('summary','URL · QR 보기'),image=el('div');const qr=qrcode(0,'M');qr.addData(url.href);qr.make();image.innerHTML=qr.createSvgTag({scalable:true,cellSize:4,margin:4});details.append(summary,address,image);card.append(link,el('p',group.trial_count+'개 음원'),details);$('#links').append(card);}
}
function filtered(r){return ($('#noise').value==='all'||r.noise_type===$('#noise').value)&&($('#snr').value==='all'||r.snr===Number($('#snr').value))&&($('#category').value==='all'||r.sentence_id.startsWith($('#category').value));}
function render(){if(!data)return;const completed=$('#completed').value==='1';
 const assignment={...data.assignment};
 // Keep the fixed full assignment for validation; restrict submitted observations
 // for the selected condition, then hide unrelated empty audio from display.
 analysis=analyzeStudy(assignment,data.participants,data.responses,completed,{noise:$('#noise').value,snr:$('#snr').value,category:$('#category').value,playback_policy:$('#playback-policy').value});
 configure(studyMetadata(assignment));renderSummary(analysis);
 const fixed=assignment.playback_order==='group-fixed-v1';
 table($('#assignment-order'),['그룹','순서','문장','SNR','소음','처리 방식'],assignment.groups.flatMap(g=>g.trials.map((r,i)=>[g.id,i+1,r.sentence_id,r.snr+' dB',({single:'단일',complex:'복합',changing:'변화'})[r.noise_type],methodNames[r.processing_id]])));
 const selectedAudio=analysis.audio.filter(filtered);
 const metricHeader=['분류','대응 응답','주요단어 %','자연스러움','소음 정도',...(!fixed?['STOI','ESTOI']:[]),'자연스러움 1~5 분포','소음 정도 1~5 분포'];
 const values=r=>[methodNames[r.id]||r.id,r.response_count,fmt(r.keyword_accuracy,1),fmt(r.naturalness_score,2),fmt(r.noise_score,2),...(!fixed?[fmt(r.stoi),fmt(r.estoi)]:[]),r.naturalness_distribution.join(' / '),r.noise_distribution.join(' / ')];
 table($('#method-distributions'),metricHeader,analysis.methods.map(values));
 table($('#breakdowns'),metricHeader,[...analysis.noises,...analysis.snrs,...analysis.categories].map(values));
 table($('#correlations'),['지표 1','지표 2','Spearman ρ','대응 음원 수','상태'],analysis.correlations.map(r=>[r.x,r.y,fmt(r.rho),r.n,r.reason||'계산 완료']));
 table($('#deltas'),['비교','주요단어 Δ %p','자연스러움 Δ','소음 정도 Δ',...(!fixed?['STOI Δ','ESTOI Δ']:[]),'주요단어 대응 음원 수'],analysis.deltas.map(r=>[`${methodNames[r.method]} − ${methodNames[r.base]}`,fmt(r.keyword_accuracy.delta),fmt(r.naturalness_score.delta),fmt(r.noise_score.delta),...(!fixed?[fmt(r.stoi.delta),fmt(r.estoi.delta)]:[]),r.keyword_accuracy.paired_audio_count]));
 table($('#audio-results'),['음원','소음','SNR','처리','응답 수','주요단어 %','자연스러움','소음 정도',...(!fixed?['STOI','ESTOI']:[])],selectedAudio.map(r=>[r.sentence_id,r.noise_type,r.snr,r.processing_id,r.response_count,fmt(r.keyword_accuracy,1),fmt(r.naturalness_score),fmt(r.noise_score),...(!fixed?[fmt(r.stoi),fmt(r.estoi)]:[])]));
 $('#limitations').replaceChildren(...data.assignment.limitations.map(x=>el('li',x)));
 renderReviews();
}
function renderReviews(){const host=$('#review');host.replaceChildren();for(const row of data.responses.filter(filtered)){
 const details=el('details'),summary=el('summary',`${row.participant_code} · ${row.sentence_id} · ${row.correct_keyword_count}/4 · ${row.review_required?'검토 필요':row.grading_version}`),raw=el('p',row.user_answer),form=el('form');
 details.append(summary,raw,el('p',`자동채점 원점수: ${row.auto_grade.correct_keyword_count}/4 · 수동 검토 이력 ${row.review_history.length}건`));
 const checks=[];(data.keyword_answers[row.sentence_id]||[]).forEach((word,i)=>{const label=el('label'),box=el('input');box.type='checkbox';box.checked=Boolean(row.matched_keywords[i]);checks.push(box);label.append(box,document.createTextNode(word));form.append(label);});
 const reason=el('input');reason.required=true;reason.maxLength=500;reason.placeholder='검토 사유';const button=el('button','원응답을 보존하고 검토 저장');button.type='submit';button.className='button secondary';form.append(reason,button);
 form.addEventListener('submit',async event=>{event.preventDefault();button.disabled=true;try{await api('admin/review',{request_id:random(16),response_id:row.response_id,matches:checks.map(c=>c.checked),reason:reason.value});await load();}catch(error){$('#status').textContent=error.message;button.disabled=false;}});details.append(form);host.append(details);
}}
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function csv(name,rows){if(!rows.length){$('#status').textContent='내보낼 응답이 없습니다.';return;}const fields=[...new Set(rows.flatMap(Object.keys))];const cell=v=>{let s=v==null?'':typeof v==='object'?JSON.stringify(v):String(v);if(/^[=+@\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};download(name,'\uFEFF'+[fields.map(cell).join(','),...rows.map(r=>fields.map(k=>cell(r[k])).join(','))].join('\r\n'),'text/csv;charset=utf-8');}
$('#initialize').addEventListener('click',async()=>{try{if(!metadata){await load();if(!metadata)return;}await api('control',{token});await loadPrivate();}catch(error){$('#status').textContent=error.message;}});
$('#open-management').addEventListener('click',loadPrivate);
$('#refresh').addEventListener('click',load);for(const id of ['completed','noise','snr','category','playback-policy'])$('#'+id).addEventListener('change',()=>data?render():load());
$('#manifest-csv').addEventListener('click',()=>data&&csv('listening_test_manifest.csv',data.assignment.groups.flatMap(g=>g.trials)));
$('#raw-csv').addEventListener('click',()=>data&&csv('listening_raw_responses.csv',data.responses.map(r=>({...r.auto_grade,response_id:r.response_id,review_history:r.review_history}))));
$('#analysis-csv').addEventListener('click',()=>analysis&&csv('listening_analysis.csv',[
 ...analysis.audio.filter(filtered).map(r=>({type:'audio',...r})),...analysis.methods.map(r=>({type:'method',...r})),...analysis.noises.map(r=>({type:'noise',...r})),...analysis.snrs.map(r=>({type:'snr',...r})),...analysis.categories.map(r=>({type:'category',...r})),...analysis.correlations.map(r=>({type:'correlation',...r})),...analysis.deltas.map(r=>({type:'delta',...r}))]));
$('#backup').addEventListener('click',()=>data&&download('listening-study-backup.json',JSON.stringify(data,null,2),'application/json'));
return {load};
}
const standalone=document.querySelector('[data-listening-study-admin]');
if(standalone)createListeningStudyDashboard(standalone).load();
if(new URL(location.href).searchParams.get('embedded')==='1'){
 document.body.classList.add('embedded-study');
 for(const link of document.querySelectorAll('a'))link.target='_top';
 for(const details of document.querySelectorAll('details'))if(details.querySelector('summary')?.textContent==='연구자 관리')details.hidden=true;
 const notify=()=>{if(window.parent!==window)window.parent.postMessage({type:'cnr-study-height',height:document.documentElement.scrollHeight},location.origin);};
 if(typeof ResizeObserver!=='undefined')new ResizeObserver(notify).observe(document.body);
 notify();
}
