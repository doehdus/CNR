export const FINAL_METHODS=['bpf01','ss01','wiener01','log01','fastenhancer01','omlsa_imcra02'];
export function validateFinalResults(data){
 if(data?.version!==1||data.methods?.map(m=>m.id).join()!==FINAL_METHODS.join()||!Array.isArray(data.rows))throw Error('최종 비교 자료의 방식·버전을 확인하세요.');
 for(const method of FINAL_METHODS){
  const rows=data.rows.filter(r=>r.method===method),keys=new Set();
  for(const r of rows){
   const key=[r.noise,r.snr,r.statement].join('/');
   if(!['single','complex','changing'].includes(r.noise)||![0,5,10,20].includes(r.snr)||!/^(instruction|warning)0[1-6]$/.test(r.statement)||keys.has(key)||!['stoi','estoi'].every(k=>Number.isFinite(r[k])&&Math.abs(r[k])<=1))throw Error('최종 비교 점수·조건이 누락되거나 중복되었습니다.');
   if(r.category!==(r.statement.startsWith('instruction')?'instruction':'warning'))throw Error('문장 종류를 확인하세요.');keys.add(key);
  }
  if(rows.length!==144||keys.size!==144)throw Error(`${method}: 144조건이 필요합니다.`);
 }
 if(data.rows.length!==864)throw Error('6가지 방식의 완료 점수를 확인하세요.');
 return data;
}
export function aggregateFinal(data,dimension='overall'){
 validateFinalResults(data);
 const groups=dimension==='snr'?[0,5,10,20].map(n=>({label:`${n} dB`,test:r=>r.snr===n})):
  dimension==='noise'?Object.entries({single:'단일 소음',complex:'복합 소음',changing:'변동 소음'}).map(([id,label])=>({label,test:r=>r.noise===id})):
  dimension==='category'?Object.entries({instruction:'작업 지시',warning:'위험 경고'}).map(([id,label])=>({label,test:r=>r.category===id})):
  dimension==='low'?[{label:'0·5 dB 전체',test:r=>r.snr===0||r.snr===5},... [0,5].map(n=>({label:`${n} dB`,test:r=>r.snr===n}))]:
  [{label:'전체',test:()=>true}];
 return groups.map(({label,test})=>({label,methods:data.methods.map(method=>{
  const rows=data.rows.filter(r=>r.method===method.id&&test(r));
  return {...method,count:rows.length,stoi:rows.reduce((s,r)=>s+r.stoi,0)/rows.length,estoi:rows.reduce((s,r)=>s+r.estoi,0)/rows.length};
 })}));
}
