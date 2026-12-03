import { createListeningStudyDashboard } from './listening-study-admin.js';
import {
  STATEMENTS,
  NOISES,
  NOISE_SOURCES,
  SNRS,
  ALL_METHODS,
  SAMPLES,
  SAMPLE_INDEX,
  SCORE_LEVELS,
  conditionId,
  normalizeManifest,
  normalizeNoiseSources,
  parseRecords,
  csvText,
} from './dataset.js';
import { normalizeMetrics, mergeMetrics } from './metrics.js';
import { RATING_FIELDS, previewRating, normalizeRatings, mergeRatings, aggregateRatings, ratingKey, normalizeBackup } from './evaluation.js';
import { RATING_SCALES } from './survey-common.js';
import { pairedSamples, correlationResults } from './correlation.js';
import { download, readServerJSON } from './files.js';
import { createCleanLibrary } from './clean-library.js';
import { createPrefilterListening } from './prefilter-listening.js';
import { createPaperStudy } from './paper-study.js';

const $ = selector => document.querySelector(selector);
const listeningDashboard=createListeningStudyDashboard($("#listening-study-dashboard"));
const node = (tag, className = '', text = '') => {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = text;
  return result;
};
const option = (value, label) => new Option(label, value);
const format = (value, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const condition = { noise: 'single', snr: 20, statement: 'instruction_01', algorithm: 'ss_fixed' };
let revision = 0;
let storageReady = false;
let saving = false;
let surveyResponses = [];
let qrSessions = [];
let qrListRevision = 0;
let qrListReady = false;
let refreshingResults = false;
let state = { version: 1, paths: {}, noise_paths: {}, metrics: [], ratings: [] };
let serverPaths = {};
let serverNoisePaths = {};
let availablePaths = new Set();
let inputFingerprints = {};
let scanError = '';
let storageError = '';
let noticeTimer;

const cleanLibrary = createCleanLibrary({ fingerprints: () => inputFingerprints, stopAudio });
const prefilterListening = createPrefilterListening();
const paperStudy = createPaperStudy({
  fingerprints: () => inputFingerprints,
  stopAudio,
  navigateTo: page => {
    location.hash = '#' + page;
  },
});

function notify(message, error = false) {
  const target = $('#notice');
  if (!target) return;
  target.textContent = message;
  target.classList.toggle('error', error);
  target.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { target.hidden = true; }, error ? 15000 : 7000);
}

async function persist(next) {
  if (!storageReady) throw new Error('서버 연결을 확인한 뒤 다시 저장하세요.');
  if (saving) throw new Error('이전 저장이 진행 중입니다. 잠시 후 다시 시도하세요.');
  saving = true;
  try {
    const response = await fetch('/api/study', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, state: next }) });
    const payload = await response.json();
    if (!response.ok) {
      if (response.status === 409 && payload.state) { state = normalizeBackup(payload.state); revision = payload.revision; setSurveyRatings(payload.survey_ratings); renderAll(); }
      throw new Error(payload.error || '서버에 저장하지 못했습니다.');
    }
    state = normalizeBackup(payload.state); revision = payload.revision; storageError = '';
  } finally { saving = false; }
}

async function readCloudState() {
  const response = await fetch('/api/study', { cache: 'no-store' });
  if (!response.ok) throw new Error('서버의 연구 자료를 읽지 못했습니다.');
  const payload = await response.json();
  if (saving || (storageReady && payload.revision < revision)) return false;
  const surveyChanged = setSurveyRatings(payload.survey_ratings);
  const changed = !storageReady || payload.revision !== revision || surveyChanged;
  if (changed) { state = normalizeBackup(payload.state); revision = payload.revision; }
  storageReady = true; storageError = '';
  return changed;
}

function setSurveyRatings(rows = []) {
  const next = normalizeRatings(rows).map((row, index) => ({
    ...row, survey_response_id: rows[index].survey_response_id, survey_session_code: rows[index].survey_session_code,
  }));
  const changed = JSON.stringify(next) !== JSON.stringify(surveyResponses);
  surveyResponses = next;
  return changed;
}

function allRatings() {
  return [...new Map([...state.ratings, ...surveyResponses].map(row => [ratingKey(row), row])).values()];
}

function pathFor(sample) {
  return sample.kind === 'noise'
    ? state.noise_paths[sample.id] || serverNoisePaths[sample.id] || sample.path
    : state.paths[sample.id] || serverPaths[sample.id] || sample.path;
}

function isConnected(sample) { return availablePaths.has(pathFor(sample)); }
function stopAudio(except) { document.querySelectorAll('audio').forEach(audio => { if (audio !== except) audio.pause(); }); }
function statCard(label, value, total, caption, index = '') {
  const card = node('div', 'stat-card');
  const labelNode = node('div', 'stat-label', label);
  if (index) labelNode.append(node('span', 'stat-index', index));
  const number = node('div', 'stat-value', String(value));
  if (total) number.append(node('span', '', `/ ${total}`));
  card.append(labelNode, number, node('div', 'stat-caption', caption));
  return card;
}

function renderStats() {
  const recordings = cleanLibrary.recordings();
  $('#stats')?.replaceChildren(
    statCard('등록된 원음', recordings.length, 12, '작업 지시 · 위험 경고', 'CLEAN'),
    statCard('작업 지시', recordings.filter(row => row.category === 'instruction').length, 6, 'instruction01~06', 'INSTRUCTION'),
    statCard('위험 경고', recordings.filter(row => row.category === 'warning').length, 6, 'warning01~06', 'WARNING'),
    statCard('화자', new Set(recordings.map(row => row.speaker)).size, 2, '유채원 · 김도연', 'SPEAKER'),
  );
}

function initializeLegacyListeningControls() {
  if (!$('#rating-sample')) return;
  NOISES.forEach(n => $('#listening-condition [name=noise]')?.add(option(n.id, n.label)));
  SNRS.forEach(s => $('#listening-condition [name=snr]')?.add(option(String(s), s + ' dB')));
  STATEMENTS.forEach(st => $('#listening-condition [name=statement]')?.add(option(st.id, st.label)));
  $('#rating-scales').innerHTML = RATING_SCALES.map(({ name, label, levels }) =>
    '<fieldset class="rating-scale"><legend>' + label + '</legend><div class="scale-options">' +
    SCORE_LEVELS.map((value, index) => '<label title="' + levels[index] + '"><input type="radio" name="' + name + '" value="' + value + '" required>' + value + '</label>').join('') +
    '</div><div class="scale-hint"><span>' + levels[0] + '</span><span>' + levels.at(-1) + '</span></div></fieldset>',
  ).join('');
}

function renderEvaluation() {
  if (!$('#rating-sample')) return;
  const id = conditionId(condition.noise, condition.snr, condition.statement);
  const selectedAlgorithm = SAMPLE_INDEX.get($('#rating-sample').value)?.algorithm || condition.algorithm;
  $('#rating-sample').replaceChildren(...ALL_METHODS.map(method => option(id + '_' + method.id, method.label)));
  $('#rating-sample').value = id + '_' + selectedAlgorithm;
  const stmt = STATEMENTS.find(s => s.id === condition.statement);
  $('#rating-condition').textContent = `${NOISES.find(n => n.id === condition.noise).label} · ${condition.snr} dB · ${stmt?.label || ''} · ${stmt?.speaker || ''}`;
  renderRatingPreview();
  renderRatingSummary();
  const rows = allRatings();
  $('#records-count').textContent = `전체 ${rows.length}개 응답`;
  $('#listening-results-status').textContent = `보존된 기존 DB 응답 ${rows.length}개`;
  const tableRows = rows.slice().reverse().map(record => {
    const tr = document.createElement('tr');
    const rate = record.key_total === null ? '채점 전' : `${(record.key_correct / record.key_total * 100).toFixed(1)}%`;
    [record.listener_id, record.sample_id, rate, record.noise, record.naturalness].forEach((value, index) => tr.append(node('td', index === 1 ? 'code' : '', String(value))));
    tr.append(node('td', '', record.survey_response_id ? 'QR · ' + record.survey_session_code : '수동 입력'));
    return tr;
  });
  if (!tableRows.length) {
    const tr = document.createElement('tr');
    const td = node('td', 'empty-cell', '아직 저장된 청음 응답이 없습니다.');
    td.colSpan = 6;
    tr.append(td);
    tableRows.push(tr);
  }
  $('#records-body').replaceChildren(...tableRows);
  renderDeletionControls();
}

function renderRatingSummary() {
  const sampleId = $('#rating-sample')?.value;
  const group = aggregateRatings(allRatings()).find(row => row.sample_id === sampleId);
  $('#rating-count').textContent = `${group?.count || 0} RESPONSES`;
  const content = node('div', 'summary-list');
  const keyRate = group?.grading_mixed ? '기준 혼재' : Number.isFinite(group?.key_rate) ? `${(group.key_rate * 100).toFixed(1)}%` : '채점 전';
  const line = (label, value) => { const d = node('div', 'summary-item', label); d.append(node('strong', '', value)); return d; };
  content.append(line('핵심정보 정답률', keyRate));
  for (const { name, label } of RATING_SCALES) content.append(line(label + ' 평균', format(group?.[name], 2) + ' / 10'));
  $('#rating-summary').replaceChildren(content);
}

function renderRatingPreview() {
  const target = $('#rating-preview');
  if (!target) return;
  try {
    const preview = previewRating(Object.fromEntries(new FormData($('#rating-form'))));
    const box = node('div', 'summary-list');
    const line = (label, val) => { const d = node('div', 'summary-item', label); d.append(node('strong', '', val)); return d; };
    box.append(line('핵심 정보 정답률', preview.key_rate === null ? '채점 입력 대기' : (preview.key_rate * 100).toFixed(1) + '%'));
    for (const key of ['noise', 'naturalness']) box.append(line(key === 'noise' ? '소음 방해' : '자연스러움', format(preview[key], 2) + ' / 10'));
    target.replaceChildren(box);
  } catch (error) { target.replaceChildren(node('p', 'form-feedback error', error.message)); }
}

function renderDeletionControls() {
  const select = $('#delete-qr-code');
  if (!select) return;
  const previous = select.value;
  const options = qrSessions.map(session => ({ code: session.code, label: session.title + ' · ' + session.code + ' · 응답 ' + session.response_count + '개' }));
  select.replaceChildren(option('', qrSessions.length ? '삭제할 QR 회차를 선택하세요' : '삭제할 QR 회차가 없습니다'), ...options.map(row => option(row.code, row.label)));
  if (qrSessions.some(session => session.code === previous)) select.value = previous;
  const session = qrSessions.find(row => row.code === select.value);
  select.disabled = saving || !qrListReady;
  $('#delete-qr-session').disabled = saving || !qrListReady || !session;
  $('#qr-delete-summary').textContent = session ? `${session.title} · 응답 ${session.response_count}개` : 'QR 회차 하나를 선택하세요.';
}

async function readQRSessions() {
  const response = await fetch('/api/survey-sessions', { cache: 'no-store' });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'QR 목록을 읽지 못했습니다.');
  if (saving || payload.revision < revision || (qrListReady && payload.revision < qrListRevision)) return;
  qrSessions = payload.sessions; qrListRevision = payload.revision; qrListReady = true;
  renderDeletionControls();
}

async function deleteSelectedQR() {
  const session = qrSessions.find(row => row.code === $('#delete-qr-code').value);
  if (saving || !qrListReady || !session) return;
  if (!confirm(`QR 회차 「${session.title}」를 삭제할까요?`)) return;
  saving = true; renderDeletionControls();
  try {
    const response = await fetch('/api/survey-sessions/' + session.code, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: qrListRevision }) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'QR을 삭제하지 못했습니다.');
    state = normalizeBackup(payload.state); revision = payload.revision; setSurveyRatings(payload.survey_ratings);
    qrSessions = qrSessions.filter(row => row.code !== session.code); qrListReady = false;
    renderAll(); notify(`QR 회차 「${session.title}」를 삭제했습니다.`);
  } catch (error) { notify(error.message, true); }
  finally { saving = false; renderDeletionControls(); await refreshListeningResults(); }
}

async function refreshListeningResults(announce = false) {
  if (refreshingResults || saving) return;
  refreshingResults = true;
  if ($('#refresh-listening')) $('#refresh-listening').disabled = true;
  try {
    if (await readCloudState()) renderAll();
    await readQRSessions();
    if ($('#listening-sync-status')) $('#listening-sync-status').textContent = '서버 응답 확인 · ' + new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', timeStyle: 'medium' }).format(new Date());
    if (announce) notify('청음 응답과 결과표를 새로고침했습니다.');
  } catch (error) {
    if ($('#listening-sync-status')) $('#listening-sync-status').textContent = error.message;
    if (announce) notify(error.message, true);
  } finally {
    refreshingResults = false;
    if ($('#refresh-listening')) $('#refresh-listening').disabled = false;
  }
}

function renderCorrelationArea() {
  const statsHost = $('#correlation-stats');
  if (!statsHost) return;
  const pairs = pairedSamples(mergeMetrics(state.metrics, []), allRatings(), { measure: 'key_rate' });
  const corr = correlationResults(pairs, 'key_rate');
  statsHost.replaceChildren(
    ...['stoi', 'estoi'].map(key => statCard(key.toUpperCase() + ' ↔ 정답률 ρ', format(corr[key].rho), '', corr[key].reason || `대응 음원 ${corr[key].n}개`)),
    statCard('청음 응답 대응 음원', pairs.length, '', '새 12문장 청취평가 완료 후 자동 계산'),
  );
  if ($('#analysis-note')) $('#analysis-note').textContent = '새 12문장 청취평가가 완료되면 객관 지표(STOI·ESTOI)와 주관 청취 결과의 Spearman 순위상관이 표시됩니다.';
}

function renderSettings() {
  const connectedCount = availablePaths.size;
  if ($('#connection-status')) {
    $('#connection-status').textContent = scanError || `현재 서버 연결 음원 ${connectedCount}개 (원음 12 · 기준음 12 · 소음 3 · 합성음 144 · 전처리 288 · 후처리 1,152)`;
  }
  if ($('#storage-status')) {
    $('#storage-status').textContent = storageError || `클라우드 DB에 보존된 청음 응답 ${allRatings().length}개 · 자료 버전 ${revision}`;
    $('#storage-status').classList.toggle('error', Boolean(storageError));
  }
}

function renderAll() {
  renderStats();
  cleanLibrary.render();
  paperStudy.render();
  prefilterListening.render();
  renderEvaluation();
  renderCorrelationArea();
  renderSettings();
}

async function scanFiles(render = true) {
  const previousCatalog = JSON.stringify([...[...availablePaths].sort(), inputFingerprints]);
  if ($('#refresh-files')) $('#refresh-files').disabled = true;
  try {
    const response = await fetch(new URL('../api/files', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const payload = await response.json();
    if (!Array.isArray(payload.files)) throw new Error();
    availablePaths = new Set(payload.files);
    inputFingerprints = payload.fingerprints || {};
    scanError = '';
  } catch {
    availablePaths = new Set();
    inputFingerprints = {};
    scanError = '서버의 음원 목록을 확인하지 못했습니다.';
  } finally {
    if ($('#refresh-files')) $('#refresh-files').disabled = false;
    if (render) renderAll();
  }
  return previousCatalog !== JSON.stringify([...[...availablePaths].sort(), inputFingerprints]);
}

function importWith(selector, handler) {
  $(selector)?.addEventListener('change', async event => {
    const input = event.target, file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('CSV·JSON은 10 MB 이하 파일로 가져오세요.');
      await handler(await file.text(), file.name);
      renderAll();
    } catch (error) { notify(error.message || '파일을 확인하세요.', true); }
    finally { input.value = ''; }
  });
}

function bindEvents() {
  paperStudy.initialize();
  prefilterListening.initialize();
  $('#paper-export-filtered')?.addEventListener('click', () => paperStudy.exportCSV());
  $('#listening-condition')?.addEventListener('change', () => {
    const fields = Object.fromEntries(new FormData($('#listening-condition')));
    Object.assign(condition, fields, { snr: Number(fields.snr) });
    renderEvaluation();
  });
  $('#rating-form')?.addEventListener('input', renderRatingPreview);
  $('#rating-sample')?.addEventListener('change', () => { renderRatingSummary(); renderRatingPreview(); });
  $('#rating-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      const record = normalizeRatings([Object.fromEntries(new FormData(form))]);
      mergeRatings(allRatings(), record);
      await persist({ ...state, ratings: mergeRatings(state.ratings, record) });
      form.reset();
      renderAll();
      $('#rating-feedback').textContent = '응답을 저장했습니다.';
      $('#rating-feedback').classList.remove('error');
    } catch (error) {
      $('#rating-feedback').textContent = error.message;
      $('#rating-feedback').classList.add('error');
    }
  });
  $('#refresh-files')?.addEventListener('click', refreshServerData);
  $('#refresh-listening')?.addEventListener('click', () => refreshListeningResults(true));
  $('#delete-qr-code')?.addEventListener('change', renderDeletionControls);
  $('#delete-qr-session')?.addEventListener('click', deleteSelectedQR);
  $('#rating-template')?.addEventListener('click', () => download('paper-ratings-template.csv', csvText([], RATING_FIELDS), 'text/csv;charset=utf-8'));
  $('#export-manifest')?.addEventListener('click', () => download('dataset.json', JSON.stringify({ version: 1, samples: SAMPLES.map(s => ({ ...s, path: pathFor(s) })), noise_sources: NOISE_SOURCES.map(s => ({ id: s.id, path: pathFor(s) })) }, null, 2)));
  $('#export-backup')?.addEventListener('click', async () => {
    try {
      const response = await fetch('/api/backup', { cache: 'no-store' });
      const backup = await response.json();
      if (!response.ok) throw new Error(backup.error || '백업을 읽지 못했습니다.');
      download(`research-backup-${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date())}.json`, JSON.stringify(backup, null, 2));
    } catch (error) { notify(error.message, true); }
  });
  $('#export-analysis')?.addEventListener('click', () => {
    const currentStudy = paperStudy.study();
    download('paper-study-summary.json', JSON.stringify({
      version: 1,
      exported_at: new Date().toISOString(),
      runs: currentStudy?.runs || null,
      post_group_summary: currentStudy?.post_evaluation?.group_summary || [],
    }, null, 2));
  });
  $('#print-report')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await prepareReport(); window.print(); }
    catch (error) { notify(error.message, true); }
    finally { button.disabled = false; }
  });
  importWith('#import-ratings', async (text, filename) => {
    const rows = normalizeRatings(parseRecords(text, filename, 'ratings'));
    if (!rows.length) throw new Error('가져올 응답 행이 없습니다.');
    mergeRatings(allRatings(), rows);
    await persist({ ...state, ratings: mergeRatings(state.ratings, rows) });
    notify(`응답 ${rows.length}개를 저장했습니다.`);
  });
  importWith('#import-manifest', async text => {
    const input = JSON.parse(text), paths = normalizeManifest(input), noise_paths = normalizeNoiseSources(input.noise_sources || []);
    await persist({ ...state, paths: { ...state.paths, ...paths }, noise_paths: { ...state.noise_paths, ...noise_paths } });
    notify('경로 설정을 저장했습니다.');
  });
  importWith('#import-backup', async text => {
    const backup = JSON.parse(text);
    normalizeBackup(backup.version === 2 ? backup.study : backup);
    if (!confirm('백업 자료로 서버 데이터를 복원할까요?')) return;
    const response = await fetch('/api/backup', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, backup }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '백업 복원에 실패했습니다.');
    await refreshServerData();
    notify('백업을 복원했습니다.');
  });
  window.addEventListener('hashchange', navigate);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshListeningResults(); });
}

function navigate() {
  let [requested] = location.hash.slice(1).split('/');
  const showMetricsDetail = requested === 'metrics-table';
  if (requested === 'metrics-table') requested = 'metrics';
  if (requested === 'prefilter-analysis') requested = 'metrics';
  if (requested === 'prefilter-listening') requested = 'listening-test';
  if (requested === 'graphs') requested = 'metrics';
  if (requested === 'listening') requested = 'listening-test';
  const valid = [
    'collection', 'signal-analysis', 'noise-analysis', 'mixture-analysis', 'prefilter-design', 'prefilter',
    'ss-design', 'ss-results', 'wiener-design', 'wiener-results', 'logmmse-design', 'logmmse-results',
    'metrics', 'listening-test', 'analysis', 'settings',
  ];
  const page = valid.includes(requested) ? requested : 'collection';
  stopAudio();
  document.querySelectorAll('#main > .page-section').forEach(section => { section.hidden = section.id !== page; });
  const outputFamilies = { 'ss-results': 'ss_fixed', 'wiener-results': 'wiener_fixed' };
  if (outputFamilies[page]) {
    const outputView = document.querySelector('#post-output-view');
    const outputSlot = document.querySelector(`#${page} [data-post-output-slot]`);
    if (!outputView || !outputSlot) throw new Error(`후처리 음원 뷰를 찾을 수 없습니다: ${page}`);
    outputView.dataset.candidateFamily = outputFamilies[page];
    outputSlot.append(outputView);
    window.dispatchEvent(new CustomEvent('post-results-family-change', { detail: outputFamilies[page] }));
  }
  document.querySelectorAll('.nav-link').forEach(link => {
    const active = link.hash === '#' + page;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  const titles = {
    collection: '실험자료',
    'signal-analysis': '원음 분석',
    'noise-analysis': '소음 분석',
    'mixture-analysis': '합성음 분석',
    'prefilter-design': '전처리 설계',
    prefilter: '전처리 후 음원',
    'ss-design': '후처리 설계 (1) · SS 01/02',
    'ss-results': '후처리 후 음원 · SS 01/02',
    'wiener-design': '후처리 설계 (2) · Wiener 01/02',
    'wiener-results': '후처리 후 음원 · Wiener 01/02',
    'logmmse-design': '후처리 설계 (3) · Log-MMSE 01/02',
    'logmmse-results': '후처리 후 음원 · Log-MMSE',
    metrics: 'STOI · ESTOI 지표 정리',
    'listening-test': '청취평가',
    analysis: '종합비교 및 결론',
    settings: '데이터 설정 · 백업',
  };
  if ($('#page-name')) $('#page-name').textContent = titles[page];
  document.querySelector('.nav-link.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (showMetricsDetail && page === 'metrics') document.querySelector('#metrics-table')?.scrollIntoView();
  else window.scrollTo(0, 0);
  if (page === 'listening-test') listeningDashboard.load();
  if (storageReady && ['listening-test', 'analysis'].includes(page)) refreshListeningResults();
}

async function prepareReport() {
  let report = $('#print-report-content');
  if (!report) { report = node('div'); report.id = 'print-report-content'; $('main').append(report); }
  report.replaceChildren();
  const addSection = (title, content) => {
    const section = node('section', 'report-section');
    section.append(node('h2', '', title), content);
    report.append(section);
  };
  addSection('01. 실험자료', cleanLibrary.report());
  const clone = selector => {
    const el = $(selector)?.cloneNode(true);
    if (!el) return node('div');
    el.removeAttribute('id');
    el.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
    el.querySelectorAll('audio, button').forEach(x => x.remove());
    return el;
  };
  addSection('04. 전처리 설계 요약', clone('#paper-bw-design-specs'));
  addSection('07. 객관 평가 요약', clone('#paper-eval-cards'));
  addSection('10. 종합 고찰 · 결론', clone('#analysis'));
  if ($('#report-date')) $('#report-date').textContent = '작성 시각: ' + new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short' }).format(new Date());
}

async function refreshServerData() {
  try { await readCloudState(); } catch (error) { storageError = error.message; notify(storageError, true); }
  const loads = await Promise.allSettled([
    readServerJSON('dataset/manifest.json'),
    cleanLibrary.load(),
    prefilterListening.load(),
  ]);
  if (loads[0].status === 'fulfilled' && loads[0].value) {
    serverPaths = normalizeManifest(loads[0].value);
    serverNoisePaths = normalizeNoiseSources(loads[0].value.noise_sources || []);
  }
  await scanFiles(false);
  await paperStudy.load(cleanLibrary.recordings());
  renderAll();
}

async function initialize() {
  initializeLegacyListeningControls();
  bindEvents();
  renderAll();
  navigate();
  await refreshServerData();
  await refreshListeningResults();
  setInterval(() => { if (!document.hidden) {refreshListeningResults();if(!$('#listening-test').hidden)listeningDashboard.load();} }, 30000);
}

initialize().catch(error => notify(`화면 준비 중 오류: ${error.message}`, true));
