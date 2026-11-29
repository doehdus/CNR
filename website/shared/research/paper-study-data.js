export const PAPER_NOISES = Object.freeze([
  { id: 'single', label: '단일 소음', short: 'SINGLE' },
  { id: 'complex', label: '복합 소음', short: 'COMPLEX' },
  { id: 'changing', label: '변화 소음', short: 'CHANGING' },
]);

export const PAPER_SNRS = Object.freeze([20, 10, 5, 0]);

export const PAPER_PREFILTERS = Object.freeze([
  { id: 'bpf01', label: 'BPF 01 (75–7,900 Hz · 8차)', short: 'BPF 01', lower_hz: 75, upper_hz: 7900, prototype_order: 4, digital_order: 8, gain_db: -1.7, note: '음성 저·고주파 보존 우선' },
  { id: 'bpf02', label: 'BPF 02 (109–6,000 Hz · 32차)', short: 'BPF 02', lower_hz: 109, upper_hz: 6000, prototype_order: 16, digital_order: 32, gain_db: -1.7, note: '대역 외 소음 억제 강화' },
]);

export const PAPER_POST_CANDIDATES = Object.freeze([
  { id: 'ss01', algorithm: 'ss_fixed', label: '고정형 SS 01 (α=1)', short: 'SS 01', param: 'α=1, β=0.02', status: 'completed', color: '#174e47' },
  { id: 'ss02', algorithm: 'ss_fixed', label: '고정형 SS 02 (α=5)', short: 'SS 02', param: 'α=5, β=0.02', status: 'completed', color: '#397d76' },
  { id: 'wiener01', algorithm: 'wiener_fixed', label: 'Wiener 01 (μ=1.0)', short: 'Wiener 01', param: 'μ=1.0, α=0.98, Gmin=0.05', status: 'completed', color: '#537faa' },
  { id: 'wiener02', algorithm: 'wiener_fixed', label: 'Wiener 02 (μ=1.5)', short: 'Wiener 02', param: 'μ=1.5, α=0.98, Gmin=0.05', status: 'completed', color: '#bd7736' },
  { id: 'logmmse01', algorithm: 'logmmse', label: 'Log-MMSE 01', short: 'Log-MMSE 01', param: '파라미터 선정 대기', status: 'pending', color: '#8d6eaa' },
  { id: 'logmmse02', algorithm: 'logmmse', label: 'Log-MMSE 02', short: 'Log-MMSE 02', param: '파라미터 선정 대기', status: 'pending', color: '#b36a48' },
]);

export function noiseLabel(id) {
  return PAPER_NOISES.find(item => item.id === id)?.label || id;
}

export function prefilterInfo(id) {
  return PAPER_PREFILTERS.find(item => item.id === id) || null;
}

export function candidateInfo(id) {
  return PAPER_POST_CANDIDATES.find(item => item.id === id) || null;
}

export function normalizePaperStudy(input) {
  if (!input || input.version !== 1 || !Array.isArray(input.graphs) || !input.post_evaluation) {
    throw new Error('유효한 논문 구조 연구 스냅샷(paper_study/data.json)이 필요합니다.');
  }
  if (!Array.isArray(input.post_evaluation.group_summary) || !Array.isArray(input.post_evaluation.conditions)) {
    throw new Error('후처리 객관 평가 요약 및 조건표가 누락되었습니다.');
  }
  return input;
}

export function paperGraphsById(study, ids) {
  const map = new Map((study?.graphs || []).map(graph => [graph.id, graph]));
  return ids.map(id => map.get(id)).filter(Boolean);
}

export function summarizeCandidateMeans(study, prefilter = 'all') {
  const rows = (study?.post_evaluation?.group_summary || []).filter(row => prefilter === 'all' || row.prefilter === prefilter);
  return PAPER_POST_CANDIDATES.map(cand => {
    const matched = rows.filter(row => row.candidate === cand.id);
    if (!matched.length) {
      return { ...cand, count: 0, stoi_mean: null, estoi_mean: null };
    }
    const totalStatements = matched.reduce((sum, row) => sum + row.statement_count, 0);
    const stoi = matched.reduce((sum, row) => sum + row.stoi_mean * row.statement_count, 0) / totalStatements;
    const estoi = matched.reduce((sum, row) => sum + row.estoi_mean * row.statement_count, 0) / totalStatements;
    return { ...cand, count: totalStatements, stoi_mean: stoi, estoi_mean: estoi };
  });
}

export function summarizePrefilterMeans(study) {
  const rows = study?.post_evaluation?.group_summary || [];
  return PAPER_PREFILTERS.map(bpf => {
    const matched = rows.filter(row => row.prefilter === bpf.id);
    if (!matched.length) return { ...bpf, count: 0, stoi_mean: null, estoi_mean: null };
    const total = matched.reduce((sum, row) => sum + row.statement_count, 0);
    return {
      ...bpf,
      count: total,
      stoi_mean: matched.reduce((sum, row) => sum + row.stoi_mean * row.statement_count, 0) / total,
      estoi_mean: matched.reduce((sum, row) => sum + row.estoi_mean * row.statement_count, 0) / total,
    };
  });
}

export function trendSeriesByCandidate(study, { prefilter = 'all', noise = 'all', metric = 'stoi' } = {}) {
  const field = metric === 'estoi' ? 'estoi_mean' : 'stoi_mean';
  const groups = (study?.post_evaluation?.group_summary || []).filter(
    row => (prefilter === 'all' || row.prefilter === prefilter) && (noise === 'all' || row.noise === noise),
  );
  return PAPER_POST_CANDIDATES.filter(c => c.status === 'completed').map(cand => {
    const points = PAPER_SNRS.map(snr => {
      const matched = groups.filter(row => row.candidate === cand.id && row.snr_db === snr);
      const count = matched.reduce((sum, row) => sum + row.statement_count, 0);
      const mean = count ? matched.reduce((sum, row) => sum + row[field] * row.statement_count, 0) / count : null;
      return { snr, count, mean };
    });
    return { ...cand, points };
  });
}

export function trendSeriesByPrefilter(study, { candidate = 'all', noise = 'all', metric = 'stoi' } = {}) {
  const field = metric === 'estoi' ? 'estoi_mean' : 'stoi_mean';
  const groups = (study?.post_evaluation?.group_summary || []).filter(
    row => (candidate === 'all' || row.candidate === candidate) && (noise === 'all' || row.noise === noise),
  );
  return PAPER_PREFILTERS.map((bpf, index) => {
    const points = PAPER_SNRS.map(snr => {
      const matched = groups.filter(row => row.prefilter === bpf.id && row.snr_db === snr);
      const count = matched.reduce((sum, row) => sum + row.statement_count, 0);
      const mean = count ? matched.reduce((sum, row) => sum + row[field] * row.statement_count, 0) / count : null;
      return { snr, count, mean };
    });
    return { ...bpf, color: index === 0 ? '#174e47' : '#bd7736', points };
  });
}

export function filterPostConditions(study, filters = {}) {
  const rows = study?.post_evaluation?.conditions || [];
  return rows.filter(row => {
    if (filters.prefilter && filters.prefilter !== 'all' && row.prefilter !== filters.prefilter) return false;
    if (filters.candidate && filters.candidate !== 'all' && row.candidate !== filters.candidate) return false;
    if (filters.noise && filters.noise !== 'all' && row.noise !== filters.noise) return false;
    if (filters.snr !== undefined && filters.snr !== null && filters.snr !== '' && filters.snr !== 'all' && String(row.snr_db) !== String(filters.snr)) return false;
    if (filters.statement && filters.statement !== 'all' && row.statement !== filters.statement) return false;
    return true;
  });
}

export function filterPostGroups(study, filters = {}) {
  const rows = study?.post_evaluation?.group_summary || [];
  return rows.filter(row => {
    if (filters.prefilter && filters.prefilter !== 'all' && row.prefilter !== filters.prefilter) return false;
    if (filters.candidate && filters.candidate !== 'all' && row.candidate !== filters.candidate) return false;
    if (filters.noise && filters.noise !== 'all' && row.noise !== filters.noise) return false;
    if (filters.snr !== undefined && filters.snr !== null && filters.snr !== '' && filters.snr !== 'all' && String(row.snr_db) !== String(filters.snr)) return false;
    return true;
  });
}
