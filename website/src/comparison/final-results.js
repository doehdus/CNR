import {validateFinalResults,aggregateFinal} from './final-results-data.js';
const $=s=>document.querySelector(s),el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
const colors=['#244f4a','#36817a','#b17b34','#745697','#316caa','#be655a'];
const fmt=(n,d=4)=>Number.isFinite(n)?n.toFixed(d):'미수집';
let data=null;
function table(host,headers,rows){const t=el('table');t.className='result-table';const head=el('thead'),h=el('tr');headers.forEach(v=>h.append(el('th',v)));head.append(h);t.append(head);const body=el('tbody');rows.forEach(values=>{const tr=el('tr');values.forEach(v=>tr.append(el('td',v)));body.append(tr);});t.append(body);host.replaceChildren(t);}
function chart(host,title,groups,metric,max=1){
 host.replaceChildren(el('h3',title));const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 760 350');svg.setAttribute('role','img');svg.setAttribute('aria-label',title+' 비교 그래프');
 const add=(tag,attrs,text)=>{const n=document.createElementNS(svg.namespaceURI,tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,String(v)));if(text!=null)n.textContent=text;svg.append(n);return n;};
 for(let i=0;i<=5;i++){const y=290-i*48;add('line',{x1:55,x2:745,y1:y,y2:y,stroke:'#e3e9e6'});add('text',{x:45,y:y+5,'text-anchor':'end','font-size':14,fill:'#586962'},(i*max/5).toFixed(max===1?1:0));}
 const groupWidth=680/groups.length;
 groups.forEach((g,gi)=>{const width=Math.min(55,(groupWidth-20)/g.methods.length),start=65+gi*groupWidth+(groupWidth-20-g.methods.length*width)/2;
  g.methods.forEach((m,mi)=>{const value=m[metric],x=start+mi*width,color=colors[data.methods.findIndex(v=>v.id===m.id)]||colors[mi];
   if(Number.isFinite(value)){const height=Math.max(0,value/max*240);add('rect',{x,y:290-height,width:width-4,height,fill:color,rx:2});if(groups.length===1)add('text',{x:x+(width-4)/2,y:282-height,'text-anchor':'middle','font-size':14,fill:'#243b35'},value.toFixed(max===1?3:1));}
   else add('text',{x:x+width/2,y:275,'text-anchor':'middle','font-size':14,fill:'#65736d'},'—');
  });add('text',{x:65+gi*groupWidth+groupWidth/2-10,y:320,'text-anchor':'middle','font-size':15,fill:'#243b35'},g.label);
 });host.append(svg);
 if(groups.length===1&&groups[0].methods.length===3){const legend=el('div');legend.className='metric-legend';groups[0].methods.forEach((m,i)=>{const span=el('span'),mark=el('i');mark.style.background=colors[data.methods.findIndex(v=>v.id===m.id)]||colors[i];span.append(mark,document.createTextNode(m.label));legend.append(span);});host.append(legend);}
}
function renderMetrics(){const groups=aggregateFinal(data,$('#metric-dimension').value);table($('#final-metric-table'),['조건','처리 방식','조건 수','STOI','ESTOI'],groups.flatMap(g=>g.methods.map(m=>[g.label,m.label,m.count,fmt(m.stoi),fmt(m.estoi)])));chart($('#stoi-chart'),'STOI',groups,'stoi');chart($('#estoi-chart'),'ESTOI',groups,'estoi');}
async function renderCombined(){
 const means=aggregateFinal(data)[0].methods,selected=means.filter(m=>data.representatives.includes(m.id));let summary=null;
 try{const response=await fetch('/api/listening-study/summary?study='+encodeURIComponent(data.study_id));const result=await response.json();if(!response.ok)throw Error(result.error);if(result.study.study_id!==data.study_id)throw Error('회차가 다릅니다.');summary=result.analysis;}
 catch(error){$('#conclusion-status').textContent='최종 청취평가 현황을 불러오지 못했습니다. '+error.message;}
 const processing={ss01:'D',fastenhancer01:'F',omlsa_imcra02:'O'};
 const methods=selected.map(m=>({...m,...(summary?.methods.find(v=>v.id===processing[m.id])||{}),id:m.id}));
 table($('#combined-table'),['처리 방식','STOI','ESTOI','핵심정보 정답률','음성 자연스러움','소음 방해 정도'],methods.map(m=>[m.label,fmt(m.stoi),fmt(m.estoi),Number.isFinite(m.keyword_accuracy)?fmt(m.keyword_accuracy,1)+'%':'미수집',fmt(m.naturalness_score,2),fmt(m.noise_score,2)]));
 const objective=$('#combined-objective');objective.replaceChildren();for(const metric of ['stoi','estoi']){const panel=el('div');chart(panel,'전체 평균 '+metric.toUpperCase(),[{label:'144조건',methods}],metric);objective.append(panel);}
 const host=$('#combined-listening');host.replaceChildren();for(const [key,title,max] of [['keyword_accuracy','핵심정보 정답률 (%)',100],['naturalness_score','음성 자연스러움 (1~5)',5],['noise_score','소음 방해 정도 (1~5 · 높을수록 방해가 적음)',5]]){const panel=el('div');chart(panel,title,[{label:'최종 청취평가',methods}],key,max);host.append(panel);}
 if(summary)$('#conclusion-status').textContent=`최종 회차 참여 ${summary.participants}명 · 완료 ${summary.completed}명 · 유효 응답 ${summary.included_responses}건. 전체 연구 결론은 연구자가 최종 청취평가를 종료하고 결과를 확인한 뒤 작성합니다.`;
}
function route(){let id=location.hash.slice(1)||'overview';const names={overview:'연구 개요',metrics:'STOI·ESTOI 비교','listening-test':'청취평가',analysis:'종합 비교 및 결론'};if(!names[id])id='overview';document.querySelectorAll('.page-section').forEach(s=>s.hidden=s.id!==id);document.querySelectorAll('.nav-link').forEach(a=>a.classList.toggle('active',a.hash==='#'+id));$('#page-name').textContent=names[id];window.scrollTo(0,0);}
function history(){const id=$('#history-study').value;$('#history-frame').src='/website/listening-study-admin.html?'+new URLSearchParams({study:id,embedded:'1'});$('#history-management').href='/website/listening-study-admin.html?study='+encodeURIComponent(id);}
window.addEventListener('message',event=>{if(event.origin!==location.origin||event.data?.type!=='cnr-study-height'||!Number.isFinite(event.data.height))return;for(const frame of document.querySelectorAll('.dashboard-frame'))if(event.source===frame.contentWindow)frame.style.height=Math.max(400,Math.min(6000,event.data.height+24))+'px';});
window.addEventListener('hashchange',route);$('#print-report').addEventListener('click',()=>window.print());$('#metric-dimension').addEventListener('change',()=>data&&renderMetrics());$('#refresh-combined').addEventListener('click',()=>data&&renderCombined());$('#history-study').addEventListener('change',history);$('#history-block').addEventListener('toggle',()=>{if($('#history-block').open)history();});route();
try{const response=await fetch('/dataset/final-results.json');if(!response.ok)throw Error('최종 평가 자료를 불러오지 못했습니다.');data=validateFinalResults(await response.json());data.methods.forEach((m,i)=>{const item=el('span'),swatch=el('i');swatch.style.background=colors[i];item.append(swatch,document.createTextNode(m.label));$('#metric-legend').append(item);});data.notes.forEach(note=>$('#metric-notes').append(el('p',note)));data.sources.forEach(source=>$('#metric-sources').append(el('li',data.methods.find(m=>m.id===source.method).label+' · '+source.path+' · SHA-256 '+source.sha256)));renderMetrics();const selection=aggregateFinal(data)[0].methods.filter(m=>['ss01','wiener01','log01'].includes(m.id));table($('#ss-selection'),['자체 비교 방식','STOI','ESTOI'],selection.map(m=>[m.label,fmt(m.stoi),fmt(m.estoi)]));await renderCombined();}catch(error){$('#final-status').hidden=false;$('#final-status').textContent=error.message;}
