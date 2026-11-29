import { spearman } from './correlation.js';

export const STUDY_SCALES = [
  { key: 'naturalness_score', label: '음성 자연스러움', levels: ['매우 부자연스러움', '부자연스러움', '보통', '자연스러움', '매우 자연스러움'] },
  { key: 'noise_score', label: '소음 정도', levels: ['소음이 매우 크게 들림', '소음이 크게 들림', '보통', '소음이 적게 들림', '소음이 거의 들리지 않음'] },
];
export function validateStudy(data) {
  const fail = () => { throw Error('새 청취평가 배정표의 버전·조건·지표를 확인하세요.'); };
  if (data?.version !== 1 || !data.study_id || data.groups?.length !== 5) fail();
  const ids = new Set(), methods = {};
  for (const [index, group] of data.groups.entries()) {
    if (group.id !== String(index + 1) || group.trials?.length !== 12) fail();
    const sentences = new Set(), noise = {}, snr = {}, count = {};
    for (const r of group.trials) {
      if (!/^(instruction|warning)0[1-6]$/.test(r.sentence_id) || sentences.has(r.sentence_id) || ids.has(r.audio_id) || !'ABCDE'.includes(r.processing_id) || r.group_id !== group.id) fail();
      sentences.add(r.sentence_id); ids.add(r.audio_id);
      for (const [obj, key] of [[noise, r.noise_type], [snr, r.snr], [count, r.processing_id], [methods, r.processing_id]]) obj[key] = (obj[key] || 0) + 1;
      const pre = ({ B: 'bpf01', C: 'bpf02', D: 'bpf01', E: 'bpf01' })[r.processing_id] || null;
      const post = ({ D: 'ss01', E: 'wiener01' })[r.processing_id] || null;
      const prefix = post ? `outputs/${pre}_${post}` : pre ? `outputs/${pre}` : 'data/mixed';
      if (r.prefilter_id !== pre || r.postfilter_id !== post || r.audio_path !== `${prefix}/${r.noise_type}/snr${String(r.snr).padStart(2, '0')}/${r.sentence_id}.wav` || !/^[a-f0-9]{64}$/.test(r.sha256) || !Number.isSafeInteger(r.size) || !(r.duration_seconds > 0)) fail();
      if (post ? !['stoi', 'estoi'].every(k => Number.isFinite(r[k]) && Math.abs(r[k]) <= 1) : r.stoi !== null || r.estoi !== null) fail();
    }
    if (['single', 'complex', 'changing'].some(k => noise[k] !== 4) || [0, 5, 10, 20].some(k => snr[k] !== 3) || Object.values(count).sort().join() !== '2,2,2,3,3' || [...sentences].filter(s => s.startsWith('instruction')).length !== 6) fail();
  }
  if (ids.size !== 60 || Object.values(methods).some(n => n !== 12)) fail();
  return data;
}
const average = values => { const valid = values.filter(Number.isFinite); return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null; };
export function analyzeStudy(assignment, participants, responses, completedOnly = false, filters = {}) {
  validateStudy(assignment);
  const counts = new Map(participants.map(p => [p.id, responses.filter(r => r.participant_id === p.id).length]));
  const valid = responses.filter(r => (!completedOnly || counts.get(r.participant_id) === 12) &&
    (!filters.playback_policy || filters.playback_policy === 'all' || (r.playback_policy || 'single-play-v1') === filters.playback_policy));
  const trials = assignment.groups.flatMap(g => g.trials).filter(r =>
    (!filters.noise || filters.noise === 'all' || r.noise_type === filters.noise) &&
    (filters.snr == null || filters.snr === 'all' || String(r.snr) === String(filters.snr)) &&
    (!filters.category || filters.category === 'all' || r.sentence_id.startsWith(filters.category)));
  const audio = trials.map(trial => {
    const rows = valid.filter(r => r.trial_id === trial.trial_id);
    return { ...trial, response_count: rows.length,
      keyword_accuracy: average(rows.map(r => r.keyword_accuracy)),
      naturalness_score: average(rows.map(r => r.naturalness_score)), noise_score: average(rows.map(r => r.noise_score)),
      naturalness_distribution: [1, 2, 3, 4, 5].map(n => rows.filter(r => r.naturalness_score === n).length),
      noise_distribution: [1, 2, 3, 4, 5].map(n => rows.filter(r => r.noise_score === n).length) };
  });
  const aggregate = rows => ({ audio_count: rows.length, rated_audio_count: rows.filter(r => r.response_count).length,
    response_count: rows.reduce((s, r) => s + r.response_count, 0),
    ...Object.fromEntries(['keyword_accuracy', 'naturalness_score', 'noise_score', 'stoi', 'estoi'].map(k => [k, average(rows.filter(r => Number.isFinite(r[k])).map(r => r[k]))])),
    naturalness_distribution: [0, 1, 2, 3, 4].map(i => rows.reduce((s, r) => s + r.naturalness_distribution[i], 0)),
    noise_distribution: [0, 1, 2, 3, 4].map(i => rows.reduce((s, r) => s + r.noise_distribution[i], 0)) });
  const breakdown = key => [...new Set(audio.map(r => key === 'category' ? r.sentence_id.replace(/\d+$/, '') : r[key]))].map(id => ({ id, ...aggregate(audio.filter(r => (key === 'category' ? r.sentence_id.replace(/\d+$/, '') : r[key]) === id)) }));
  const objective = audio.filter(r => ['D', 'E'].includes(r.processing_id) && Number.isFinite(r.stoi) && Number.isFinite(r.estoi));
  const correlate = (rows, x, y) => { const pairs = rows.filter(r => Number.isFinite(r[x]) && Number.isFinite(r[y])); return { x, y, ...spearman(pairs.map(r => r[x]), pairs.map(r => r[y])) }; };
  const correlations = ['stoi', 'estoi'].flatMap(x => ['keyword_accuracy', 'naturalness_score', 'noise_score'].map(y => correlate(objective, x, y)));
  correlations.push(...['naturalness_score', 'noise_score'].map(y => correlate(audio, 'keyword_accuracy', y)));
  const deltas = ['A', 'B'].flatMap(base => 'BCDE'.split('').filter(method => method !== base).map(method => {
    const pairs = audio.filter(r => r.processing_id === method).map(r => [r, audio.find(b => b.processing_id === base && b.sentence_id === r.sentence_id && b.noise_type === r.noise_type && b.snr === r.snr)]);
    return { base, method, ...Object.fromEntries(['keyword_accuracy', 'naturalness_score', 'noise_score', 'stoi', 'estoi'].map(k => {
      const matched = pairs.filter(([r, b]) => b && Number.isFinite(r[k]) && Number.isFinite(b[k]));
      return [k, { delta: average(matched.map(([r, b]) => r[k] - b[k])), paired_audio_count: matched.length }];
    })) };
  }));
  return { study_id: assignment.study_id, participants: participants.length, completed: participants.filter(p => counts.get(p.id) === 12).length,
    responses: responses.length, included_responses: valid.length, completed_only: completedOnly,
    groups: assignment.groups.map(g => ({ id: g.id, participants: participants.filter(p => p.group_id === g.id).length,
      completed: participants.filter(p => p.group_id === g.id && counts.get(p.id) === 12).length,
      responses: responses.filter(r => r.group_id === g.id).length })),
    methods: breakdown('processing_id'), noises: breakdown('noise_type'), snrs: breakdown('snr'), categories: breakdown('category'),
    audio, correlations, deltas, objective_audio_count: objective.length, limitations: assignment.limitations };
}
