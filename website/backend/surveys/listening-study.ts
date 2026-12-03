import snapshot from '../../.sites-runtime/backend/listening-study.json' with { type: 'json' };
import { validateStudy, analyzeStudy, studyTrialCount, studyGroup, studyMetadata } from '../../shared/research/listening-study.js';
import { PREFILTER_QUESTIONS } from './prefilter-questions.ts';
import { prefilterQuestions } from './prefilter.ts';
import { hashToken, SurveyError } from './model.ts';
import type { AvailableAudio } from './routes.ts';

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
type Person = { id: string; study_id: string; participant_code: string; group_id: string; token_hash: string; order_json: string; joined_at: string; duplicate_submissions: number };
type Play = { ticket: string; started_at: string; delivered_at: string | null; ended_at: string | null };
type Stored = { id: string; payload: string; participant_id: string; trial_index: number; submitted_at: string };
const bearer = (request: Request) => request.headers.get('Authorization')?.replace(/^Bearer /, '') || '';
function checkedToken(value: unknown): string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new SurveyError(401, '참여 정보를 확인하세요.'); return value; }
async function body(request: Request) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > 16000) throw new SurveyError(413, '입력이 너무 큽니다.');
  try { return JSON.parse(text); } catch { throw new SurveyError(400, '입력 형식을 확인하세요.'); }
}
function ordered(assignment: any, person: Person) { return JSON.parse(person.order_json).map((index: number) => studyGroup(assignment,person.group_id).trials[index]); }
async function current(db: D1Database, assignment: any, person: Person) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM listening_responses WHERE participant_id=?').bind(person.id).first<{n: number}>();
  const index = row?.n || 0, total = studyTrialCount(assignment, person.group_id);
  if(index<total)await db.prepare('INSERT OR IGNORE INTO listening_plays (participant_id,trial_index,ticket,started_at) VALUES (?,?,?,?)').bind(person.id,index,crypto.randomUUID(),new Date().toISOString()).run();
  const play = index < total ? await db.prepare('SELECT * FROM listening_plays WHERE participant_id=? AND trial_index=?').bind(person.id, index).first<Play>() : null;
  const finished=await db.prepare('SELECT COUNT(*) AS n FROM listening_completed_plays WHERE participant_id=? AND trial_index=?').bind(person.id,index).first<{n:number}>();
  return { study_id: assignment.study_id, participant_id: person.participant_code, group: person.group_id, current_index: index, total, completed: index === total,
    playback_count: finished?.n || (play?.ended_at?1:0), playback_completed: Boolean(play?.ended_at),
    audio_url: play ? '/api/listening-study/audio/' + play.ticket + '?study=' + encodeURIComponent(assignment.study_id) : null,
    ...(play && (assignment.version >= 2 || play.ended_at) ? {questions:prefilterQuestions(person,index,ordered(assignment,person)[index].sentence_id)} : {}) };
}
async function findPerson(request: Request, db: D1Database, id: string, group: string, token?: string) {
  const hash = await hashToken(checkedToken(token || bearer(request)));
  const person = await db.prepare('SELECT * FROM listening_participants WHERE study_id=? AND token_hash=?').bind(id, hash).first<Person>();
  if (!person) throw new SurveyError(401, '평가 참여를 시작해 주세요.');
  if (person.group_id !== group) throw new SurveyError(409, '이미 배정된 그룹에서 참여해 주세요.');
  return person;
}
async function authorizeAdmin(request: Request, db: D1Database, id: string) {
  const study = await db.prepare('SELECT owner_user_id,control_hash FROM listening_studies WHERE id=?').bind(id).first<{owner_user_id: string; control_hash: string}>();
  if (!study?.control_hash || study.control_hash !== await hashToken(checkedToken(bearer(request))) || request.headers.get('oai-authenticated-user-id') !== study.owner_user_id) throw new SurveyError(403, '이 평가 회차를 시작한 연구자 계정과 관리 키로 접속하세요.');
  return study.owner_user_id;
}
async function records(db: D1Database, assignment: any) {
  const people = await db.prepare('SELECT * FROM listening_participants WHERE study_id=?').bind(assignment.study_id).all<Person>();
  const stored = await db.prepare('SELECT r.* FROM listening_responses r JOIN listening_participants p ON p.id=r.participant_id WHERE p.study_id=? ORDER BY r.submitted_at,r.id').bind(assignment.study_id).all<Stored>();
  const reviews = await db.prepare('SELECT v.* FROM listening_reviews v JOIN listening_responses r ON r.id=v.response_id JOIN listening_participants p ON p.id=r.participant_id WHERE p.study_id=? ORDER BY v.id').bind(assignment.study_id).all<any>();
  const latest = new Map(reviews.results.map(r => [r.response_id, r]));
  const responses = stored.results.map(row => {
    const original = JSON.parse(row.payload), review = latest.get(row.id);
    return { ...original, playback_policy:original.playback_policy||'single-play-v1', ...(review ? JSON.parse(review.payload) : {}), response_id: row.id, auto_grade: original,
      review_history: reviews.results.filter(v => v.response_id === row.id).map(v => ({...JSON.parse(v.payload), reviewed_at: v.reviewed_at, reviewed_by: v.reviewed_by})) };
  });
  return { participants: people.results, responses };
}
export async function listeningStudyRequest(request: Request, db: D1Database, assets: Fetcher | undefined, available: () => Promise<AvailableAudio>, provided: unknown = snapshot): Promise<Response> {
  try {
    if (!provided) throw new SurveyError(503, '새 청취평가를 준비 중입니다.');
    const url = new URL(request.url), path = url.pathname, requested = url.searchParams.get('study');
    let source: any = provided;
    if (requested && requested !== source.study_id) {
      const archived = await db.prepare('SELECT snapshot FROM listening_studies WHERE id=?').bind(requested).first<{snapshot:string}>();
      if (!archived) throw new SurveyError(404, '평가 회차를 찾지 못했습니다.');
      source = JSON.parse(archived.snapshot).assignment;
    }
    const assignment = validateStudy(source), id = assignment.study_id;
    const content = JSON.stringify({assignment, keywords:Object.fromEntries(Object.entries(PREFILTER_QUESTIONS).map(([key,questions])=>[key,questions.map(q=>q.correct)]))}), fingerprint = await hashToken(content);
    await db.prepare('INSERT OR IGNORE INTO listening_studies (id,fingerprint,snapshot,created_at) VALUES (?,?,?,?)').bind(id, fingerprint, content, new Date().toISOString()).run();
    const frozen = await db.prepare('SELECT fingerprint FROM listening_studies WHERE id=?').bind(id).first<{fingerprint: string}>();
    if (frozen?.fingerprint !== fingerprint) throw new SurveyError(503, '배정 자료가 기존 회차와 다릅니다. 새 버전으로 진행해 주세요.');
    if (path === '/api/listening-study/info' && request.method === 'GET') return json({study:studyMetadata(assignment)});
    if (path === '/api/listening-study/summary' && request.method === 'GET') {
      const data=await records(db,assignment);
      const filters={noise:url.searchParams.get('noise'),snr:url.searchParams.get('snr'),category:url.searchParams.get('category'),playback_policy:url.searchParams.get('playback_policy')};
      const result=analyzeStudy(assignment,data.participants,data.responses,url.searchParams.get('completed')==='1',filters);
      const {participants,completed,responses,included_responses,completed_only,groups,methods}=result;
      return json({study:studyMetadata(assignment),analysis:{participants,completed,responses,included_responses,completed_only,groups,
        methods:methods.map(({id,response_count,keyword_accuracy,naturalness_score,noise_score,naturalness_distribution,noise_distribution})=>({id,response_count,keyword_accuracy,naturalness_score,noise_score,naturalness_distribution,noise_distribution}))}});
    }
    if (path === '/api/listening-study/control' && request.method === 'POST') {
      const user = request.headers.get('oai-authenticated-user-id');
      if (!user) throw new SurveyError(401, '연구자 계정으로 로그인해 주세요.');
      const input = await body(request), hash = await hashToken(checkedToken(input.token));
      await db.prepare('UPDATE listening_studies SET owner_user_id=?,control_hash=? WHERE id=? AND control_hash IS NULL').bind(user, hash, id).run();
      const auth = new Request(request.url, { headers: new Headers(request.headers) }); auth.headers.set('Authorization', 'Bearer ' + input.token);
      await authorizeAdmin(auth, db, id);
      return json({study_id: id});
    }
    if (path.startsWith('/api/listening-study/admin/')) {
      const user = await authorizeAdmin(request, db, id);
      if (path.endsWith('/review') && request.method === 'POST') {
        const input = await body(request);
        if (!/^[a-f0-9]{32}$/.test(input.request_id) || !Array.isArray(input.matches) || input.matches.length !== 4 || input.matches.some((x: unknown) => typeof x !== 'boolean') || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500) throw new SurveyError(400, '핵심정보 4개 판정과 검토 사유를 입력하세요.');
        const found = await db.prepare('SELECT r.id FROM listening_responses r JOIN listening_participants p ON p.id=r.participant_id WHERE r.id=? AND p.study_id=?').bind(input.response_id,id).first();
        if (!found) throw new SurveyError(404, '응답을 찾지 못했습니다.');
        const correct = input.matches.filter(Boolean).length;
        const payload = JSON.stringify({correct_keyword_count: correct, total_keyword_count: 4, keyword_accuracy: correct / 4 * 100, review_required: false, grading_version: 'keywords-manual-v1', review_reason: input.reason.trim(), matched_keywords: input.matches});
        const prior = await db.prepare('SELECT response_id,payload FROM listening_reviews WHERE request_id=?').bind(input.request_id).first<{response_id:string;payload:string}>();
        if(prior && (prior.response_id!==input.response_id || prior.payload!==payload))throw new SurveyError(409,'이미 사용한 검토 요청입니다.');
        await db.prepare('INSERT OR IGNORE INTO listening_reviews (request_id,response_id,payload,reviewed_by,reviewed_at) VALUES (?,?,?,?,?)').bind(input.request_id,input.response_id,payload,user,new Date().toISOString()).run();
        return json({saved: true});
      }
      if (request.method !== 'GET') throw new SurveyError(405, '지원하지 않는 요청입니다.');
      const data = await records(db, assignment);
      return json({assignment, keyword_answers:Object.fromEntries(Object.entries(PREFILTER_QUESTIONS).map(([id,questions])=>[id,questions.map(q=>q.correct)])), participants: data.participants.map(({token_hash, order_json, ...p}) => ({...p, playback_order: JSON.parse(order_json)})), responses: data.responses,
        analysis: analyzeStudy(assignment, data.participants, data.responses, url.searchParams.get('completed') === '1')});
    }
    const match = path.match(/^\/api\/listening-study\/groups\/([1-9][0-9]*)\/(join|state|start|finish|response)$/);
    const audio = path.match(/^\/api\/listening-study\/audio\/([a-f0-9-]{36})$/);
    if (audio && ['GET','HEAD'].includes(request.method)) {
      // The opaque ticket is a capability for this participant's current trial.
      // Native audio controls can request ranges and replay without exposing paths.
      const person = await db.prepare('SELECT p.* FROM listening_participants p JOIN listening_plays a ON a.participant_id=p.id WHERE p.study_id=? AND a.ticket=?').bind(id,audio[1]).first<Person>();
      if (!person || !assets) throw new SurveyError(401, '참여 정보를 확인하세요.');
      const state = await current(db,assignment,person);
      const play = await db.prepare('SELECT * FROM listening_plays WHERE participant_id=? AND trial_index=? AND ticket=?').bind(person.id,state.current_index,audio[1]).first<Play>();
      if (!play) throw new SurveyError(409, '현재 평가 중인 음원이 아닙니다.');
      const trial = ordered(assignment,person)[state.current_index];
      const assetHeaders=new Headers({'Accept-Encoding':'identity'});if(request.headers.has('Range'))assetHeaders.set('Range',request.headers.get('Range')!);
      const response = await assets.fetch(new Request(new URL('/dataset/audio/' + trial.audio_path,request.url), {method:request.method,headers:assetHeaders}));
      if (!response.ok) throw new SurveyError(503, '음원을 불러오지 못했습니다. 진행자에게 문의하세요.');
      if(request.method==='GET')await db.prepare('UPDATE listening_plays SET delivered_at=? WHERE participant_id=? AND trial_index=? AND delivered_at IS NULL').bind(new Date().toISOString(),person.id,state.current_index).run();
      const headers=new Headers(response.headers);headers.set('Content-Type','audio/wav');headers.set('Cache-Control','no-store');headers.set('X-Content-Type-Options','nosniff');headers.delete('Content-Disposition');
      return new Response(response.body,{status:response.status,headers});
    }
    if (!match) throw new SurveyError(404, '평가 참여 주소를 확인하세요.');
    const [,group,action] = match;
    if(!studyGroup(assignment,group))throw new SurveyError(404,'평가 그룹을 확인하세요.');
    if (action === 'join' && request.method === 'POST') {
      const input = await body(request), token = checkedToken(input.token);
      const files = await available();
      for (const trial of studyGroup(assignment,group).trials) if (files.get(trial.audio_path)?.sha256 !== trial.sha256) throw new SurveyError(503, '배정 음원 지문이 달라 평가를 시작할 수 없습니다.');
      const hash = await hashToken(token), existing = await db.prepare('SELECT * FROM listening_participants WHERE study_id=? AND token_hash=?').bind(id,hash).first<Person>();
      if (existing && existing.group_id !== group) throw new SurveyError(409, '이미 참여한 그룹의 링크에서 평가를 이어가 주세요.');
      const code = existing?.participant_code || 'P-' + hash.slice(0,20).toUpperCase();
      const order = Array.from({length:studyTrialCount(assignment,group)},(_,i)=>i);
      for (let i=assignment.playback_order === 'group-fixed-v1' ? 0 : order.length-1;i>0;i--) { const j=crypto.getRandomValues(new Uint32Array(1))[0] % (i+1); [order[i],order[j]]=[order[j],order[i]]; }
      await db.prepare('INSERT OR IGNORE INTO listening_participants (id,study_id,participant_code,group_id,token_hash,order_json,joined_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,code,group,hash,JSON.stringify(order),new Date().toISOString()).run();
      return json(await current(db,assignment,await findPerson(request,db,id,group,token)));
    }
    const person = await findPerson(request,db,id,group);
    if (action === 'state' && request.method === 'GET') return json(await current(db,assignment,person));
    if (request.method !== 'POST') throw new SurveyError(405, '지원하지 않는 요청입니다.');
    const input = await body(request), index = input.trial_index;
    if (!Number.isInteger(index) || index < 0 || index >= studyTrialCount(assignment,group)) throw new SurveyError(400, '평가 순서를 확인하세요.');
    const state = await current(db,assignment,person);
    if (action === 'start') {
      if (state.current_index !== index) throw new SurveyError(409, '현재 음원에서 재생해 주세요.');
      await db.prepare('INSERT OR IGNORE INTO listening_plays (participant_id,trial_index,ticket,started_at) VALUES (?,?,?,?)').bind(person.id,index,crypto.randomUUID(),new Date().toISOString()).run();
      return json(await current(db,assignment,person));
    }
    const trial = ordered(assignment,person)[index];
    const play = await db.prepare('SELECT * FROM listening_plays WHERE participant_id=? AND trial_index=?').bind(person.id,index).first<Play>();
    if (action === 'finish') {
      if(typeof input.event_id!=='string'||!/^[a-f0-9]{32}$/.test(input.event_id))throw new SurveyError(400,'재생 완료 기록을 확인하세요.');
      if (state.current_index !== index || !play?.delivered_at || Date.now()-Date.parse(play.started_at)<trial.duration_seconds*1000) throw new SurveyError(409, '음원을 끝까지 들어 주세요.');
      await db.prepare('INSERT OR IGNORE INTO listening_completed_plays (id,participant_id,trial_index,recorded_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM listening_completed_plays WHERE participant_id=? AND trial_index=?) AND ? IS NOT NULL').bind('legacy:'+person.id+':'+index,person.id,index,play.ended_at||new Date().toISOString(),person.id,index,play.ended_at).run();
      await db.prepare('INSERT OR IGNORE INTO listening_completed_plays (id,participant_id,trial_index,recorded_at) VALUES (?,?,?,?)').bind(person.id+':'+index+':'+input.event_id,person.id,index,new Date().toISOString()).run();
      await db.prepare('UPDATE listening_plays SET ended_at=? WHERE participant_id=? AND trial_index=? AND ended_at IS NULL').bind(new Date().toISOString(),person.id,index).run();
      return json(await current(db,assignment,person));
    }
    if (action !== 'response') throw new SurveyError(404, '잘못된 요청입니다.');
    if (!input.answers || typeof input.answers!=='object' || Array.isArray(input.answers) || Object.keys(input.answers).length!==4 || !['naturalness_score','noise_score'].every(k=>Number.isInteger(input[k])&&input[k]>=1&&input[k]<=5)) throw new SurveyError(400, '객관식 4문항과 두 평가 항목에 모두 응답하세요.');
    const questions=prefilterQuestions(person,index,trial.sentence_id);
    const labels:Record<string,string>={}, matched:boolean[]=[];
    for(const [i,q] of questions.entries()){
      const choice=q.options.find(option=>option.id===input.answers[q.id]);
      if(!choice)throw new SurveyError(400,'각 문항의 보기 중 하나를 선택해 주세요.');
      labels[q.id]=choice.label;matched.push(choice.label===PREFILTER_QUESTIONS[trial.sentence_id][i].correct);
    }
    const rawAnswer=JSON.stringify(labels), correct=matched.filter(Boolean).length;
    const existing = await db.prepare('SELECT * FROM listening_responses WHERE participant_id=? AND trial_index=?').bind(person.id,index).first<Stored>();
    if (existing) {
      await db.prepare('UPDATE listening_participants SET duplicate_submissions=duplicate_submissions+1 WHERE id=?').bind(person.id).run();
      const prior=JSON.parse(existing.payload);
      if (prior.user_answer!==rawAnswer || prior.naturalness_score!==input.naturalness_score || prior.noise_score!==input.noise_score) throw new SurveyError(409,'이미 저장된 응답입니다.');
      return json(await current(db,assignment,person));
    }
    if (state.current_index !== index || !play?.ended_at) throw new SurveyError(409,'현재 음원을 끝까지 들은 뒤 응답하세요.');
    const now=new Date().toISOString();
    const payload={...trial,participant_id:person.id,participant_code:person.participant_code,playback_order:index+1,user_answer:rawAnswer,answers:input.answers,choice_order:questions,
      correct_keyword_count:correct,total_keyword_count:4,keyword_accuracy:correct/4*100,matched_keywords:matched,review_required:false,grading_version:assignment.questionnaire_version,
      naturalness_score:input.naturalness_score,noise_score:input.noise_score,
      playback_count:state.playback_count,playback_policy:'repeat-allowed-v1',response_time:Date.parse(now)-Date.parse(play.ended_at),response_time_unit:'ms',submitted_at:now,scale_version:assignment.scale_version,questionnaire_version:assignment.questionnaire_version};
    await db.prepare('INSERT INTO listening_responses (id,participant_id,trial_index,payload,submitted_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM listening_responses WHERE participant_id=?)=? ON CONFLICT(participant_id,trial_index) DO NOTHING').bind(person.id+':'+index,person.id,index,JSON.stringify(payload),now,person.id,index).run();
    const stored=await db.prepare('SELECT payload FROM listening_responses WHERE participant_id=? AND trial_index=?').bind(person.id,index).first<{payload:string}>();
    if(stored?.payload!==JSON.stringify(payload))throw new SurveyError(409,'응답 상태가 바뀌었습니다. 다시 확인하세요.');
    return json(await current(db,assignment,person));
  } catch(error) {
    if(error instanceof SurveyError)return json({error:error.message},error.status);
    console.error('Listening study:',error instanceof Error?error.message:'Unknown error');
    return json({error:'청취평가 저장소에 연결하지 못했습니다.'},503);
  }
}
