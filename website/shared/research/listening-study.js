import { spearman } from './correlation.js';

export const LISTENING_STUDY_ID = 'fixed-groups-20261129-v1';
export const studyTrialCount = (assignment, group) => assignment.groups.find(g => g.id === String(group))?.trials.length || 0;
export const studyGroup = (assignment, group) => assignment.groups.find(g => g.id === String(group));
export function studyMethods(assignment) {
  if(assignment.methods)return Object.entries(assignment.methods).map(([id,method])=>({id,...method}));
  const labels={A:'Mixture',B:'BPF01',C:'BPF02',D:'BPF01 + SS01',E:'BPF01 + Wiener01'};
  const present=new Set(assignment.groups.flatMap(g=>g.trials.map(r=>r.processing_id)));
  return Object.entries(labels).filter(([id])=>present.has(id)).map(([id,label])=>({id,label}));
}
export function studyMetadata(assignment) {
  const trials=assignment.groups.flatMap(g=>g.trials);
  return {study_id:assignment.study_id,title:assignment.title||'청취평가',playback_order:assignment.playback_order||'participant-fixed-v1',
    methods:studyMethods(assignment).map(({id,label})=>({id,label})),assigned_count:trials.length,audio_count:new Set(trials.map(r=>r.audio_id)).size,
    groups:assignment.groups.map(g=>({id:g.id,label:g.label||'Group '+g.id,trial_count:g.trials.length,
      url:'/website/listening-study.html?group='+encodeURIComponent(g.id)+'&study='+encodeURIComponent(assignment.study_id)}))};
}
export const STUDY_SCALES = [
  { key: 'naturalness_score', label: '음성 자연스러움', levels: ['매우 부자연스러움', '부자연스러움', '보통', '자연스러움', '매우 자연스러움'] },
  { key: 'noise_score', label: '소음 정도', levels: ['소음이 매우 크게 들림', '소음이 크게 들림', '보통', '소음이 적게 들림', '소음이 거의 들리지 않음'] },
];
export function validateStudy(data) {
  const fail = () => { throw Error('새 청취평가 배정표의 버전·조건·지표를 확인하세요.'); };
  const configurable = data?.version === 3, fixed = data?.version >= 2;
  if (![1, 2, 3].includes(data?.version) || !data.study_id || !Array.isArray(data.groups) || !data.groups.length || (!configurable && data.groups.length !== 5)) fail();
  if (fixed && (data.playback_order !== 'group-fixed-v1' || data.metrics_policy !== 'not-linked')) fail();
  if(configurable && (!data.methods || Array.isArray(data.methods) || !Object.keys(data.methods).length))fail();
  if(configurable)for(const [id,m]of Object.entries(data.methods)){
    if(!/^[A-Za-z0-9_-]+$/.test(id)||!m || typeof m.label!=='string'||!m.label.trim()||!/^data\/mixed$|^outputs\/[a-z0-9_-]+$/.test(m.audio_prefix))fail();
    if(![m.prefilter_id,m.postfilter_id].every(v=>v===null||typeof v==='string'&&/^[a-z0-9_-]+$/.test(v)))fail();
  }
  const ids = new Set(), methods = {}, files = new Map(), trialIds=new Set();
  for (const [index, group] of data.groups.entries()) {
    if (group.id !== String(index + 1) || !Array.isArray(group.trials) || !group.trials.length || (!configurable && group.trials.length !== (fixed ? 10 : 12))) fail();
    const sentences = new Set(), noise = {}, snr = {}, count = {};
    for (const [position, r] of group.trials.entries()) {
      if (!/^(instruction|warning)0[1-6]$/.test(r.sentence_id) || (!configurable&&sentences.has(r.sentence_id)) || (!fixed && ids.has(r.audio_id)) || !(configurable?Object.keys(data.methods):fixed ? ['A','B','D','E'] : ['A','B','C','D','E']).includes(r.processing_id) || r.group_id !== group.id) fail();
      if (!['single','complex','changing'].includes(r.noise_type) || ![0,5,10,20].includes(r.snr)) fail();
      if (fixed && (r.position !== position + 1 || (!configurable&&r.trial_id !== `g${group.id}-${r.sentence_id}`) || r.audio_id !== `${r.processing_id}-${r.noise_type}-${String(r.snr).padStart(2,'0')}-${r.sentence_id}`)) fail();
      if(typeof r.trial_id!=='string'||!r.trial_id||trialIds.has(r.trial_id))fail();trialIds.add(r.trial_id);
      sentences.add(r.sentence_id); ids.add(r.audio_id);
      for (const [obj, key] of [[noise, r.noise_type], [snr, r.snr], [count, r.processing_id], [methods, r.processing_id]]) obj[key] = (obj[key] || 0) + 1;
      const pre = configurable?data.methods[r.processing_id].prefilter_id:({ B: 'bpf01', C: 'bpf02', D: 'bpf01', E: 'bpf01' })[r.processing_id] || null;
      const post = configurable?data.methods[r.processing_id].postfilter_id:({ D: 'ss01', E: 'wiener01' })[r.processing_id] || null;
      const prefix = configurable?data.methods[r.processing_id].audio_prefix:post ? `outputs/${pre}_${post}` : pre ? `outputs/${pre}` : 'data/mixed';
      if (r.prefilter_id !== pre || r.postfilter_id !== post || r.audio_path !== `${prefix}/${r.noise_type}/snr${String(r.snr).padStart(2, '0')}/${r.sentence_id}.wav` || !/^[a-f0-9]{64}$/.test(r.sha256) || !Number.isSafeInteger(r.size) || !(r.duration_seconds > 0)) fail();
      if (!Number.isSafeInteger(r.size) || r.size < 44) fail();
      if (fixed || !post) { if (r.stoi !== null || r.estoi !== null || (fixed && r.metric_source !== null)) fail(); }
      else if (!['stoi','estoi'].every(k => Number.isFinite(r[k]) && Math.abs(r[k]) <= 1)) fail();
      const fingerprint = JSON.stringify([r.audio_path,r.sha256,r.size,r.duration_seconds]);
      if (files.has(r.audio_id) && files.get(r.audio_id) !== fingerprint) fail();
      files.set(r.audio_id, fingerprint);
    }
    if (!fixed && (['single', 'complex', 'changing'].some(k => noise[k] !== 4) || [0, 5, 10, 20].some(k => snr[k] !== 3) || Object.values(count).sort().join() !== '2,2,2,3,3' || [...sentences].filter(s => s.startsWith('instruction')).length !== 6)) fail();
  }
  if(configurable){
    if(data.actual_audio_count!==ids.size||data.planned_audio_count!==ids.size||data.actual_assignment_count!==trialIds.size||data.planned_assignment_count!==trialIds.size)fail();
  } else if (fixed) {
    if (ids.size !== 48 || data.actual_audio_count !== 48 || data.planned_audio_count !== 48 || data.actual_assignment_count !== 50 || data.planned_assignment_count !== 50) fail();
  } else if (ids.size !== 60 || Object.values(methods).some(n => n !== 12)) fail();
  return data;
}
const average = values => { const valid = values.filter(Number.isFinite); return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null; };
export function analyzeStudy(assignment, participants, responses, completedOnly = false, filters = {}) {
  validateStudy(assignment);
  const counts = new Map(participants.map(p => [p.id, responses.filter(r => r.participant_id === p.id).length]));
  const complete = p => counts.get(p.id) === studyTrialCount(assignment, p.group_id);
  const completedIds = new Set(participants.filter(complete).map(p => p.id));
  const valid = responses.filter(r => (!completedOnly || completedIds.has(r.participant_id)) &&
    (!filters.playback_policy || filters.playback_policy === 'all' || (r.playback_policy || 'single-play-v1') === filters.playback_policy));
  const fixed = assignment.version >= 2;
  const assigned = assignment.groups.flatMap(g => g.trials);
  const uniqueTrials = fixed ? [...new Map(assigned.map(r => [r.audio_id,r])).values()] : assigned;
  const trials = uniqueTrials.filter(r =>
    (!filters.noise || filters.noise === 'all' || r.noise_type === filters.noise) &&
    (filters.snr == null || filters.snr === 'all' || String(r.snr) === String(filters.snr)) &&
    (!filters.category || filters.category === 'all' || r.sentence_id.startsWith(filters.category)));
  const selectedIds = new Set(trials.map(r => fixed ? r.audio_id : r.trial_id));
  const included = valid.filter(r => selectedIds.has(fixed ? r.audio_id : r.trial_id));
  const audio = trials.map(trial => {
    const rows = included.filter(r => fixed ? r.audio_id === trial.audio_id : r.trial_id === trial.trial_id);
    return { ...trial, response_count: rows.length,
      keyword_accuracy: average(rows.map(r => r.keyword_accuracy)),
      naturalness_score: average(rows.map(r => r.naturalness_score)), noise_score: average(rows.map(r => r.noise_score)),
      naturalness_distribution: [1, 2, 3, 4, 5].map(n => rows.filter(r => r.naturalness_score === n).length),
      noise_distribution: [1, 2, 3, 4, 5].map(n => rows.filter(r => r.noise_score === n).length) };
  });
  const aggregate = rows => ({ audio_count: rows.length, rated_audio_count: rows.filter(r => r.response_count).length,
    response_count: rows.reduce((s, r) => s + r.response_count, 0),
    keyword_accuracy: average(rows.map(r=>r.keyword_accuracy)),
    naturalness_score: average(rows.map(r=>r.naturalness_score)), noise_score: average(rows.map(r=>r.noise_score)),
    ...Object.fromEntries(['stoi', 'estoi'].map(k => [k, average(rows.map(r=>r[k]))])),
    naturalness_distribution: [0, 1, 2, 3, 4].map(i => rows.reduce((s, r) => s + r.naturalness_distribution[i], 0)),
    noise_distribution: [0, 1, 2, 3, 4].map(i => rows.reduce((s, r) => s + r.noise_distribution[i], 0)) });
  const breakdown = key => [...new Set(audio.map(r => key === 'category' ? r.sentence_id.replace(/\d+$/, '') : r[key]))].map(id => ({ id, ...aggregate(audio.filter(r => (key === 'category' ? r.sentence_id.replace(/\d+$/, '') : r[key]) === id)) }));
  const objective = fixed ? [] : audio.filter(r => ['D', 'E'].includes(r.processing_id) && Number.isFinite(r.stoi) && Number.isFinite(r.estoi));
  const correlate = (rows, x, y) => { const pairs = rows.filter(r => Number.isFinite(r[x]) && Number.isFinite(r[y])); return { x, y, ...spearman(pairs.map(r => r[x]), pairs.map(r => r[y])) }; };
  const correlations = fixed ? [] : ['stoi', 'estoi'].flatMap(x => ['keyword_accuracy', 'naturalness_score', 'noise_score'].map(y => correlate(objective, x, y)));
  correlations.push(...['naturalness_score', 'noise_score'].map(y => correlate(audio, 'keyword_accuracy', y)));
  const methodIds=studyMethods(assignment).map(m=>m.id);
  const deltas = ['A', 'B'].filter(base=>methodIds.includes(base)).flatMap(base => methodIds.filter(method => method !== base && method!=='A').map(method => {
    const pairs = audio.filter(r => r.processing_id === method).map(r => [r, audio.find(b => b.processing_id === base && b.sentence_id === r.sentence_id && b.noise_type === r.noise_type && b.snr === r.snr)]);
    return { base, method, ...Object.fromEntries(['keyword_accuracy', 'naturalness_score', 'noise_score', 'stoi', 'estoi'].map(k => {
      const matched = pairs.filter(([r, b]) => b && Number.isFinite(r[k]) && Number.isFinite(b[k]));
      return [k, { delta: average(matched.map(([r, b]) => r[k] - b[k])), paired_audio_count: matched.length }];
    })) };
  }));
  return { study_id: assignment.study_id, participants: participants.length, completed: completedIds.size,
    responses: responses.length, included_responses: included.length, completed_only: completedOnly,
    groups: assignment.groups.map(g => ({ id: g.id, participants: participants.filter(p => p.group_id === g.id).length,
      completed: participants.filter(p => p.group_id === g.id && complete(p)).length,
      responses: responses.filter(r => r.group_id === g.id).length,
      included_responses: included.filter(r => r.group_id === g.id).length })),
    methods: breakdown('processing_id'), noises: breakdown('noise_type'), snrs: breakdown('snr'), categories: breakdown('category'),
    audio, correlations, deltas, objective_audio_count: objective.length, limitations: assignment.limitations };
}
