import { analyzeStudy } from './listening-study.js';
import qrcode from '../vendor/qrcode.mjs';
const $=s=>document.querySelector(s), el=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n;};
const random=n=>[...crypto.getRandomValues(new Uint8Array(n))].map(x=>x.toString(16).padStart(2,'0')).join('');
const key='five-methods-20261128-v2-control';
let token=localStorage.getItem(key);if(!token){token=random(32);localStorage.setItem(key,token);}
let data=null,analysis=null;
const fmt=(n,d=3)=>Number.isFinite(n)?n.toFixed(d):'—';
const methodNames={A:'A · Mixture',B:'B · BPF01',C:'C · BPF02',D:'D · BPF01+SS01',E:'E · BPF01+Wiener01'};
async function api(path,body){const r=await fetch('/api/listening-study/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const value=await r.json();if(!r.ok)throw Error(value.error);return value;}
function table(host,headers,rows){const t=el('table');t.className='result-table';const head=el('thead'),tr=el('tr');headers.forEach(x=>tr.append(el('th',x)));head.append(tr);t.append(head);const body=el('tbody');rows.forEach(values=>{const row=el('tr');values.forEach(v=>row.append(el('td',String(v??'—'))));body.append(row);});t.append(body);host.replaceChildren(t);}
async function load(){try{data=await api('admin/results');render();$('#status').textContent='저장된 응답을 확인했습니다.';}catch(error){$('#status').textContent=error.message;}}
function filtered(r){return ($('#noise').value==='all'||r.noise_type===$('#noise').value)&&($('#snr').value==='all'||r.snr===Number($('#snr').value))&&($('#category').value==='all'||r.sentence_id.startsWith($('#category').value));}
function render(){if(!data)return;const completed=$('#completed').value==='1';
 const assignment={...data.assignment};
 // Keep the fixed full assignment for validation; restrict submitted observations
 // for the selected condition, then hide unrelated empty audio from display.
 analysis=analyzeStudy(assignment,data.participants,data.responses,completed,{noise:$('#noise').value,snr:$('#snr').value,category:$('#category').value,playback_policy:$('#playback-policy').value});
 $('#counts').textContent=`참여 ${data.participants.length}명 · 완료 ${data.participants.filter(p=>data.responses.filter(r=>r.participant_id===p.id).length===12).length}명 · 저장 ${data.responses.length}응답 · 중복 재전송/제출 시도 ${data.participants.reduce((s,p)=>s+p.duplicate_submissions,0)}건`;
 const full=analyzeStudy(assignment,data.participants,data.responses,false);table($('#groups'),['그룹','참여','완료','미완료','저장 응답'],full.groups.map(g=>[g.id,g.participants,g.completed,g.participants-g.completed,g.responses]));
 const selectedAudio=analysis.audio.filter(filtered);
 const metricHeader=['분류','대응 응답','주요단어 %','자연스러움','소음 정도','STOI','ESTOI','자연스러움 1~5 분포','소음 정도 1~5 분포'];
 const values=r=>[methodNames[r.id]||r.id,r.response_count,fmt(r.keyword_accuracy,1),fmt(r.naturalness_score,2),fmt(r.noise_score,2),fmt(r.stoi),fmt(r.estoi),r.naturalness_distribution.join(' / '),r.noise_distribution.join(' / ')];
 table($('#methods'),metricHeader,analysis.methods.map(values));
 table($('#breakdowns'),metricHeader,[...analysis.noises,...analysis.snrs,...analysis.categories].map(values));
 table($('#correlations'),['지표 1','지표 2','Spearman ρ','대응 음원 수','상태'],analysis.correlations.map(r=>[r.x,r.y,fmt(r.rho),r.n,r.reason||'계산 완료']));
 table($('#deltas'),['비교','주요단어 Δ %p','자연스러움 Δ','소음 정도 Δ','STOI Δ','ESTOI Δ','주요단어 대응 음원 수'],analysis.deltas.map(r=>[`${methodNames[r.method]} − ${methodNames[r.base]}`,fmt(r.keyword_accuracy.delta),fmt(r.naturalness_score.delta),fmt(r.noise_score.delta),fmt(r.stoi.delta),fmt(r.estoi.delta),r.keyword_accuracy.paired_audio_count]));
 table($('#audio-results'),['음원','소음','SNR','처리','응답 수','주요단어 %','자연스러움','소음 정도','STOI','ESTOI'],selectedAudio.map(r=>[r.sentence_id,r.noise_type,r.snr,r.processing_id,r.response_count,fmt(r.keyword_accuracy,1),fmt(r.naturalness_score),fmt(r.noise_score),fmt(r.stoi),fmt(r.estoi)]));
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
for(let group=1;group<=5;group++){const card=el('article'),url=new URL('listening-study.html?group='+group,location.href),link=el('a','그룹 '+group+' 참여');link.href=url;link.className='button primary';const address=el('input');address.readOnly=true;address.value=url.href;const details=el('details'),summary=el('summary','QR 보기'),image=el('div');const qr=qrcode(0,'M');qr.addData(url.href);qr.make();image.innerHTML=qr.createSvgTag({scalable:true,cellSize:4,margin:4});details.append(summary,image);card.append(link,address,details);$('#links').append(card);}
$('#initialize').addEventListener('click',async()=>{try{await api('control',{token});await load();}catch(error){$('#status').textContent=error.message;}});
$('#refresh').addEventListener('click',load);for(const id of ['completed','noise','snr','category','playback-policy'])$('#'+id).addEventListener('change',render);
$('#manifest-csv').addEventListener('click',()=>data&&csv('listening_test_manifest.csv',data.assignment.groups.flatMap(g=>g.trials)));
$('#raw-csv').addEventListener('click',()=>data&&csv('listening_raw_responses.csv',data.responses.map(r=>({...r.auto_grade,response_id:r.response_id,review_history:r.review_history}))));
$('#analysis-csv').addEventListener('click',()=>analysis&&csv('listening_analysis.csv',[
 ...analysis.audio.filter(filtered).map(r=>({type:'audio',...r})),...analysis.methods.map(r=>({type:'method',...r})),...analysis.noises.map(r=>({type:'noise',...r})),...analysis.snrs.map(r=>({type:'snr',...r})),...analysis.categories.map(r=>({type:'category',...r})),...analysis.correlations.map(r=>({type:'correlation',...r})),...analysis.deltas.map(r=>({type:'delta',...r}))]));
$('#backup').addEventListener('click',()=>data&&download('listening-study-backup.json',JSON.stringify(data,null,2),'application/json'));
load();
