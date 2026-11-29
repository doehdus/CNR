import {
  PAPER_NOISES,
  PAPER_SNRS,
  PAPER_PREFILTERS,
  PAPER_POST_CANDIDATES,
  noiseLabel,
  prefilterInfo,
  candidateInfo,
  normalizePaperStudy,
  paperGraphsById,
  summarizeCandidateMeans,
  summarizePrefilterMeans,
  trendSeriesByCandidate,
  trendSeriesByPrefilter,
  filterPostConditions,
  filterPostGroups,
} from './paper-study-data.js';
import { readServerJSON, download } from './files.js';

const $ = selector => document.querySelector(selector);
const el = (tag, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== '') node.textContent = text;
  return node;
};
const fmt = (value, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : '—');
const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
};

export function createPaperStudy({ fingerprints, stopAudio, navigateTo }) {
  let study = null;
  let recordings = [];
  let error = '';

  let signalStatement = 'instruction01';
  let signalNoise = 'single';

  let mixNoise = 'single';
  let mixSnr = 20;
  let mixStatement = 'instruction01';
  let e1Noise = 'single';

  let bpfSnr = 20;
  let bpfCompareSelection = { noise: 'single', statement: 'instruction01' };

  const demo = {
    noise: 'single',
    snr: 20,
    statement: 'instruction01',
    prefilter: 'bpf01',
    candidate: 'ss01',
  };

  const trendFilters = { prefilter: 'all', noise: 'all', metric: 'stoi' };
  const tableFilters = { prefilter: 'all', candidate: 'all', noise: 'all', snr: 'all', statement: 'all' };
  let tablePage = 1;
  const TABLE_PAGE_SIZE = 36;

  function wavURL(relativePath) {
    const url = new URL('../dataset/audio/' + relativePath, location.href);
    const hash = fingerprints()[relativePath];
    if (hash) url.searchParams.set('v', hash);
    return url.href;
  }

  function graphURL(graph) {
    const url = new URL('../dataset/' + graph.path, location.href);
    if (graph.sha256) url.searchParams.set('v', graph.sha256);
    return url.href;
  }

  function hasAudio(relativePath) {
    return Boolean(fingerprints()[relativePath]);
  }

  function makeAudioCard(relativePath, title, stepNumber, highlight = false, subtitle = '') {
    const card = el('article', 'player-card' + (highlight ? ' processed' : ''));
    const header = el('div', 'player-title');
    header.append(
      el('span', 'player-number', String(stepNumber).padStart(2, '0')),
      el('span', '', title),
      el('span', 'player-status', hasAudio(relativePath) ? '연결됨' : '대기'),
    );
    const body = el('div', 'player-body');
    if (hasAudio(relativePath)) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.src = wavURL(relativePath);
      audio.setAttribute('aria-label', title);
      audio.addEventListener('play', () => stopAudio(audio));
      audio.addEventListener('error', () => {
        body.replaceChildren(el('div', 'empty-audio', '음원을 재생할 수 없습니다.'));
      });
      body.append(audio);
    } else {
      const empty = el('div', 'empty-audio');
      empty.append(el('span', 'empty-play', '▶'), el('span', 'empty-track'), el('span', '', '미생성 · 대기'));
      body.append(empty);
    }
    card.append(header, body);
    if (subtitle) card.append(el('div', 'player-path', subtitle));
    return card;
  }

  function makeFigure(graph, fallbackCaption = '') {
    if (!graph) return el('p', 'analysis-help', '그래프 자료를 준비 중입니다.');
    const figure = el('figure', 'noise-figure');
    const img = document.createElement('img');
    img.src = graphURL(graph);
    img.alt = graph.title;
    img.loading = 'lazy';
    const caption = el('figcaption', '', graph.explanation || fallbackCaption || graph.title);
    const link = el('a', 'button secondary small', '원본 이미지 열기 ↗');
    link.href = graphURL(graph);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    figure.append(img, caption, link);
    return figure;
  }

  function makeTable(headers, rows, className = 'result-table') {
    const table = el('table', className);
    const head = document.createElement('thead');
    const trHead = document.createElement('tr');
    for (const title of headers) {
      const th = el('th', '', title);
      th.scope = 'col';
      trHead.append(th);
    }
    head.append(trHead);
    const body = document.createElement('tbody');
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = el('td', 'empty-cell', '표시할 데이터가 없습니다.');
      td.colSpan = headers.length;
      tr.append(td);
      body.append(tr);
    } else {
      for (const cells of rows) {
        const tr = document.createElement('tr');
        for (const cell of cells) {
          if (cell instanceof Node) {
            const td = document.createElement('td');
            td.append(cell);
            tr.append(td);
          } else {
            tr.append(el('td', '', String(cell)));
          }
        }
        body.append(tr);
      }
    }
    table.append(head, body);
    return table;
  }

  function statementLabel(id) {
    const rec = recordings.find(item => item.id === id);
    if (!rec) return id;
    return `${rec.category === 'warning' ? '위험 경고' : '작업 지시'} ${rec.id.slice(-2)} · ${rec.speaker}`;
  }

  function populateSelects() {
    const stmtSelects = ['#paper-c1-statement', '#paper-mix-statement', '#paper-demo-statement', '#paper-table-statement'];
    for (const selector of stmtSelects) {
      const select = $(selector);
      if (!select) continue;
      const prev = select.value;
      const options = [];
      if (selector === '#paper-table-statement') options.push(new Option('전체 문장 (12개)', 'all'));
      for (const rec of recordings) {
        options.push(new Option(`${rec.id} (${rec.speaker}) · ${rec.text.slice(0, 18)}…`, rec.id));
      }
      select.replaceChildren(...options);
      if (prev && [...select.options].some(o => o.value === prev)) select.value = prev;
    }

    for (const selector of ['#paper-n1-noise', '#paper-mix-noise', '#paper-e1-noise', '#paper-demo-noise', '#paper-trend-noise', '#paper-table-noise']) {
      const select = $(selector);
      if (!select) continue;
      const prev = select.value;
      const options = [];
      if (selector === '#paper-trend-noise' || selector === '#paper-table-noise') options.push(new Option('전체 소음 (3종)', 'all'));
      for (const item of PAPER_NOISES) options.push(new Option(item.label, item.id));
      select.replaceChildren(...options);
      if (prev && [...select.options].some(o => o.value === prev)) select.value = prev;
    }

    for (const selector of ['#paper-mix-snr', '#paper-demo-snr', '#paper-table-snr']) {
      const select = $(selector);
      if (!select) continue;
      const prev = select.value;
      const options = [];
      if (selector === '#paper-table-snr') options.push(new Option('전체 SNR', 'all'));
      for (const value of PAPER_SNRS) options.push(new Option(`${value} dB`, String(value)));
      select.replaceChildren(...options);
      if (prev && [...select.options].some(o => o.value === prev)) select.value = prev;
    }
  }

  function renderSector01Noise() {
    const host = $('#paper-noise-library');
    if (!host) return;
    const descriptions = {
      single: '단일 소음 · 최대 PSD 109.375 Hz 집중, 시간 변화가 적은 정상성 배경',
      complex: '복합 소음 · 최대 PSD 843.75 Hz, 음성 대역 전반에 걸친 다중 소음원',
      changing: '변화 소음 · 2.5초 전후 스펙트럼 전이(101.56 Hz → 843.75 Hz, 1.5–3 kHz 증가)',
    };
    host.replaceChildren(
      ...PAPER_NOISES.map((noise, idx) =>
        makeAudioCard(`data/noise/${noise.id}.wav`, `${noise.label} (${noise.short})`, idx + 1, false, descriptions[noise.id]),
      ),
    );
  }

  function renderSector02Signal() {
    if (!study) return;
    const c1 = paperGraphsById(study, ['C1_' + signalStatement])[0];
    $('#paper-c1-figure')?.replaceChildren(makeFigure(c1));
    const rec = recordings.find(r => r.id === signalStatement);
    $('#paper-c1-player')?.replaceChildren(
      makeAudioCard(`data/clean/${signalStatement}.wav`, `원음 · ${statementLabel(signalStatement)}`, 1, false, rec?.text || ''),
      makeAudioCard(`data/reference/${signalStatement}.wav`, `합성 대응 기준음 · ${signalStatement}.wav`, 2, false, '등록 발화 구간 정렬 기준음'),
    );

    const [c2a, c2b] = paperGraphsById(study, ['C2_speaker1', 'C2_speaker2']);
    $('#paper-c2-figures')?.replaceChildren(makeFigure(c2a), makeFigure(c2b));

    const n1 = paperGraphsById(study, ['N1_' + signalNoise])[0];
    const n2 = paperGraphsById(study, ['N2_changing'])[0];
    $('#paper-n1-figure')?.replaceChildren(makeFigure(n1));
    $('#paper-n2-figure')?.replaceChildren(makeFigure(n2));
    $('#paper-n1-player')?.replaceChildren(
      makeAudioCard(`data/noise/${signalNoise}.wav`, `선택한 소음 · ${noiseLabel(signalNoise)}`, 1, false),
    );
  }

  function renderSector03Mixture() {
    if (!study) return;
    const snrStr = String(mixSnr).padStart(2, '0');
    const rec = recordings.find(r => r.id === mixStatement);
    $('#paper-mix-players')?.replaceChildren(
      makeAudioCard(`data/reference/${mixStatement}.wav`, `1. 대응 기준음 · ${mixStatement}.wav`, 1, false, rec?.text || ''),
      makeAudioCard(`data/mixed/${mixNoise}/snr${snrStr}/${mixStatement}.wav`, `2. 무처리 합성음 · ${noiseLabel(mixNoise)} ${mixSnr} dB`, 2, true),
    );

    const cond = (study.signal_analysis?.conditions || []).find(
      row => row.noise === mixNoise && row.snr === mixSnr && row.statement === mixStatement,
    );
    $('#paper-mix-metrics')?.replaceChildren(
      el('div', 'stat-card', ''),
    );
    if ($('#paper-mix-metrics')) {
      const box = $('#paper-mix-metrics');
      box.replaceChildren();
      for (const [label, value, caption] of [
        ['목표 / 실측 SNR', cond ? `${mixSnr} / ${cond.actual_snr_db.toFixed(3)} dB` : '—', '합성 구간 전체 실측'],
        ['단시간 SNR 중앙값', cond ? `${cond.median_db.toFixed(3)} dB` : '—', '32 ms 프레임 · 내부 쉼 포함'],
        ['화자 · 문장', rec ? `${rec.speaker} · ${rec.id}` : mixStatement, rec?.text || ''],
      ]) {
        const card = el('div', 'stat-card');
        card.append(el('div', 'stat-label', label), el('div', 'stat-value small-val', value), el('div', 'stat-caption', caption));
        box.append(card);
      }
    }

    const [m1, m2, m3] = paperGraphsById(study, ['M1_mean_psd', 'M2_overlap', 'M3_short_snr']);
    $('#paper-mix-overview-figures')?.replaceChildren(makeFigure(m1), makeFigure(m2), makeFigure(m3));

    const e1 = paperGraphsById(study, ['E1_' + e1Noise])[0];
    $('#paper-e1-figure')?.replaceChildren(makeFigure(e1));

    const initRows = (study.signal_analysis?.initial_summary || []).map(row => [
      noiseLabel(row.noise),
      `${row.snr} dB`,
      `${row.power_bias_db_mean >= 0 ? '+' : ''}${row.power_bias_db_mean.toFixed(3)} dB`,
      row.shape_tvd_mean.toFixed(3),
      `${row.speech_component_percent_mean.toFixed(3)}% (최대 ${row.speech_component_percent_max.toFixed(3)}%)`,
    ]);
    $('#paper-initial-table')?.replaceChildren(
      makeTable(['소음', '입력 SNR', '평균 전력 편향', 'PSD 형상 오차 (TVD)', '초기 음성 혼입 비율'], initRows, 'result-table'),
    );
  }

  function renderSector04PrefilterDesign() {
    if (!study) return;
    const [b1, b2, b3] = paperGraphsById(study, ['B1_tradeoff', 'B2_response', 'B3_effect']);
    $('#paper-bw-design-figures')?.replaceChildren(makeFigure(b1), makeFigure(b2), makeFigure(b3));

    const specsRows = PAPER_PREFILTERS.map(bpf => [
      bpf.label,
      `${bpf.lower_hz}–${bpf.upper_hz} Hz`,
      `원형 ${bpf.prototype_order}차 / 실제 ${bpf.digital_order}차`,
      `${bpf.gain_db} dB (클리핑 0샘플)`,
      bpf.note,
    ]);
    $('#paper-bw-design-specs')?.replaceChildren(
      makeTable(['후보 ID', '−3 dB 통과대역', '차수 (BPF)', '공통 출력 감쇠', '선정 목적'], specsRows, 'result-table'),
    );

    const refRows = (study.butterworth_design?.reference_metrics || []).map(row => [
      row.candidate_id,
      `${row.lower_hz}–${row.upper_hz} Hz`,
      `${row.prototype_order} / ${row.digital_order}`,
      `${row.clean_mean_percent.toFixed(3)}%`,
      `${row.clean_min_percent.toFixed(3)}%`,
      `${row.clean_4_8k_min_percent.toFixed(3)}%`,
      `${row.noise_mean_db.toFixed(3)} dB`,
      `${row.snr_mean_db >= 0 ? '+' : ''}${row.snr_mean_db.toFixed(3)} dB`,
    ]);
    $('#paper-bw-reference-table')?.replaceChildren(
      makeTable(['후보 ID', '대역', '원형/실제 차수', '평균 음성 보존', '최저 문장 보존', '최저 4–8 kHz 보존', '평균 소음 감소', '예상 SNR 변화'], refRows, 'result-table'),
    );
  }

  function renderSector05PrefilterResults() {
    if (!study) return;
    const [e1, m2, m3] = paperGraphsById(study, ['BPF_E1', 'BPF_M2', 'BPF_M3']);
    $('#paper-bpf-diag-figures')?.replaceChildren(makeFigure(e1), makeFigure(m2), makeFigure(m3));

    const diagRows = (study.post_bpf_diagnostics?.groups || []).map(row => [
      row.filter.toUpperCase(),
      noiseLabel(row.noise),
      `${row.snr_db} dB`,
      `${row.e1_power_bias_db_mean >= 0 ? '+' : ''}${row.e1_power_bias_db_mean.toFixed(2)} dB`,
      row.e1_shape_tvd_mean.toFixed(3),
      `${row.m3_median_db_mean.toFixed(2)} dB`,
      row.e1_before_power_bias_db_mean !== null
        ? `${row.e1_before_power_bias_db_mean >= 0 ? '+' : ''}${row.e1_before_power_bias_db_mean.toFixed(2)} / ${row.e1_after_power_bias_db_mean.toFixed(2)} dB`
        : '—',
    ]);
    $('#paper-bpf-diag-table')?.replaceChildren(
      makeTable(['필터', '소음', 'SNR', 'E1 편향 평균', 'E1 TVD', 'M3 중앙값 평균', 'Changing 2.5s 전/후 편향'], diagRows, 'result-table'),
    );

    if (!Object.keys(fingerprints()).some(path => /^outputs\/bpf0[12]\//.test(path))) return;
    const snrTabs = $('#paper-bpf-snr-tabs');
    if (snrTabs && !snrTabs.children.length) {
      for (const value of PAPER_SNRS) {
        const btn = el('button', 'prefilter-snr-button', `${value} dB`);
        btn.type = 'button';
        btn.dataset.bpfSnr = String(value);
        btn.addEventListener('click', () => { bpfSnr = value; stopAudio(); renderSector05PrefilterResults(); });
        snrTabs.append(btn);
      }
    }
    snrTabs?.querySelectorAll('button').forEach(btn => {
      const active = Number(btn.dataset.bpfSnr) === bpfSnr;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const noiseSelect = $('#paper-bpf-noise');
    if (noiseSelect && !noiseSelect.children.length) {
      for (const noise of PAPER_NOISES) noiseSelect.append(new Option(noise.label, noise.id));
      noiseSelect.value = bpfCompareSelection.noise;
      noiseSelect.addEventListener('change', () => {
        bpfCompareSelection = { ...bpfCompareSelection, noise: noiseSelect.value };
        stopAudio();
        renderSector05PrefilterResults();
      });
    }
    if (noiseSelect) noiseSelect.value = bpfCompareSelection.noise;

    const snrPad = String(bpfSnr).padStart(2, '0');
    const pathFor = (kind, noise, stmt) => `outputs/${kind}/${noise}/snr${snrPad}/${stmt}.wav`;

    const cmpHost = $('#paper-bpf-compare-players');
    if (cmpHost) {
      const { noise, statement } = bpfCompareSelection;
      cmpHost.replaceChildren(
        makeAudioCard(pathFor('bpf01', noise, statement), `BPF 01 · 75–7,900 Hz (${statement})`, 1, true),
        makeAudioCard(pathFor('bpf02', noise, statement), `BPF 02 · 109–6,000 Hz (${statement})`, 2, true),
      );
    }

    const matrixHost = $('#paper-bpf-matrix');
    if (matrixHost) {
      const table = el('table', 'condition-matrix prefilter-playback-matrix');
      const head = document.createElement('thead');
      const hRow = document.createElement('tr');
      for (const title of ['문장', ...PAPER_NOISES.map(n => n.label)]) {
        const th = el('th', '', title);
        th.scope = 'col';
        hRow.append(th);
      }
      head.append(hRow);
      const body = document.createElement('tbody');
      for (const rec of recordings) {
        const tr = document.createElement('tr');
        const th = el('th', 'prefilter-recording');
        th.scope = 'row';
        th.append(el('strong', '', `${rec.category === 'warning' ? '위험 경고' : '작업 지시'} ${rec.id.slice(-2)}`), el('span', 'prefilter-speaker', rec.speaker), el('small', 'prefilter-sentence', rec.text));
        tr.append(th);
        for (const n of PAPER_NOISES) {
          const td = document.createElement('td');
          const p = pathFor('bpf01', n.id, rec.id);
          const selected = bpfCompareSelection.noise === n.id && bpfCompareSelection.statement === rec.id;
          td.classList.toggle('selected-condition', selected);
          const btn = el('button', 'matrix-button', hasAudio(p) ? '선택' : '대기');
          btn.type = 'button';
          btn.disabled = !hasAudio(p);
          btn.addEventListener('click', () => {
            bpfCompareSelection = { noise: n.id, statement: rec.id };
            renderSector05PrefilterResults();
          });
          td.append(btn);
          tr.append(td);
        }
        body.append(tr);
      }
      table.append(head, body);
      matrixHost.replaceChildren(table);
    }
  }

  function renderPostResults() {
    if (!study) return;
    const outputView = $('#post-output-view');
    const family = outputView?.dataset.candidateFamily || 'ss_fixed';
    const activeCandidates = PAPER_POST_CANDIDATES.filter(cand => cand.algorithm === family);
    if (!activeCandidates.some(cand => cand.id === demo.candidate)) demo.candidate = activeCandidates[0]?.id || demo.candidate;

    const bpfTabs = $('#paper-demo-prefilter-tabs');
    if (bpfTabs && !bpfTabs.children.length) {
      for (const bpf of PAPER_PREFILTERS) {
        const btn = el('button', 'scope-card', '');
        btn.type = 'button';
        btn.dataset.demoPrefilter = bpf.id;
        btn.append(el('span', 'eyebrow', bpf.id.toUpperCase()), el('strong', '', bpf.short), el('span', '', `${bpf.lower_hz}–${bpf.upper_hz} Hz · ${bpf.digital_order}차`));
        btn.addEventListener('click', () => { demo.prefilter = bpf.id; stopAudio(); renderPostResults(); });
        bpfTabs.append(btn);
      }
    }
    bpfTabs?.querySelectorAll('button').forEach(btn => {
      const active = btn.dataset.demoPrefilter === demo.prefilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const candTabs = $('#paper-demo-candidate-tabs');
    if (candTabs) {
      candTabs.replaceChildren(...activeCandidates.map(cand => {
        const btn = el('button', '', cand.short);
        btn.type = 'button';
        btn.dataset.demoCandidate = cand.id;
        btn.addEventListener('click', () => { demo.candidate = cand.id; stopAudio(); renderPostResults(); });
        return btn;
      }));
    }
    const familyLabel = family === 'ss_fixed' ? 'SS' : family === 'wiener_fixed' ? 'Wiener' : '후처리';
    $('#paper-demo-prefilter-heading').textContent = `전처리 · ${familyLabel} 후보 선택`;
    $('#paper-demo-matrix-title').textContent = `${familyLabel} 01 / 02 조건별 빠른 청취표`;
    candTabs?.setAttribute('aria-label', `${familyLabel} 후보 선택`);
    candTabs?.querySelectorAll('button').forEach(btn => {
      const active = btn.dataset.demoCandidate === demo.candidate;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const snrPad = String(demo.snr).padStart(2, '0');
    const candInfo = candidateInfo(demo.candidate);
    const matrixHost = $('#paper-demo-matrix');
    if (matrixHost) {
      const table = el('table', 'condition-matrix post-condition-matrix');
      const columns = document.createElement('colgroup');
      for (const width of ['30%', '23.333%', '23.333%', '23.334%']) {
        const col = document.createElement('col');
        col.style.width = width;
        columns.append(col);
      }
      const head = document.createElement('thead');
      const hRow = document.createElement('tr');
      for (const title of ['문장', ...PAPER_NOISES.map(n => n.label)]) {
        const th = el('th', '', title);
        th.scope = 'col';
        hRow.append(th);
      }
      head.append(hRow);
      const body = document.createElement('tbody');
      for (const item of recordings) {
        const tr = document.createElement('tr');
        const th = el('th', 'post-matrix-recording');
        th.scope = 'row';
        th.append(el('strong', '', `${item.category === 'warning' ? '위험 경고' : '작업 지시'} ${item.id.slice(-2)}`), el('span', 'prefilter-speaker', item.speaker));
        tr.append(th);
        for (const n of PAPER_NOISES) {
          const td = document.createElement('td');
          td.classList.toggle('selected-condition', n.id === demo.noise && item.id === demo.statement);
          const targetPath = candInfo?.status === 'completed'
            ? `outputs/${demo.prefilter}_${demo.candidate}/${n.id}/snr${snrPad}/${item.id}.wav`
            : `outputs/${demo.prefilter}/${n.id}/snr${snrPad}/${item.id}.wav`;
          const hit = (study.post_evaluation?.conditions || []).find(
            r => r.prefilter === demo.prefilter && r.candidate === demo.candidate && r.noise === n.id && r.snr_db === demo.snr && r.statement === item.id,
          );
          const btn = el('button', 'matrix-button', hasAudio(targetPath) ? '재생 ▶' : '대기');
          btn.type = 'button';
          btn.setAttribute('aria-label', `${candInfo?.label || demo.candidate} · ${noiseLabel(n.id)} · ${demo.snr} dB · ${item.id} 재생`);
          if (hit) btn.append(el('small', '', `STOI ${hit.stoi.toFixed(3)}`));
          btn.disabled = !hasAudio(targetPath);
          btn.addEventListener('click', () => {
            demo.noise = n.id;
            demo.statement = item.id;
            $('#paper-demo-noise').value = n.id;
            $('#paper-demo-statement').value = item.id;
            renderPostResults();
            const player = $('#paper-demo-matrix-audio');
            const status = $('#paper-demo-playback-status');
            if (!player) return;
            stopAudio();
            if (status) {
              status.textContent = '';
              status.hidden = true;
            }
            player.src = wavURL(targetPath);
            player.play().catch(failure => {
              if (failure?.name === 'AbortError') return;
              if (status) {
                status.textContent = '선택한 후처리 음원을 재생할 수 없습니다.';
                status.hidden = false;
              }
            });
          });
          td.append(btn);
          tr.append(td);
        }
        body.append(tr);
      }
      table.append(columns, head, body);
      matrixHost.replaceChildren(table);
    }
  }

  function renderPostCandidateSpecs() {
    const groups = [
      ['#paper-ss-specs', 'ss_fixed'],
      ['#paper-wiener-specs', 'wiener_fixed'],
      ['#paper-logmmse-specs', 'logmmse'],
    ];
    for (const [selector, family] of groups) {
      const host = $(selector);
      if (!host) continue;
      const candidates = PAPER_POST_CANDIDATES.filter(cand => cand.algorithm === family);
      let headers, rows;
      if (family === 'ss_fixed') {
        headers = ['후보 ID', '감산 강도 α', '스펙트럼 하한 β', '소음 추정 구간', '처리 범위'];
        rows = candidates.map(cand => {
          const number = cand.id === 'ss01' ? '1' : '5';
          return [cand.label, `α=${number}`, 'β=0.02', '0.05–0.45초', 'BPF 01 · BPF 02 각 144조건'];
        });
      } else if (family === 'wiener_fixed') {
        headers = ['후보 ID', '소음 가중치 μ', '사전 SNR 평활화 α', '최소 이득 Gmin', '소음 추정 구간', '처리 범위'];
        rows = candidates.map(cand => {
          const mu = cand.id === 'wiener01' ? '1.0' : '1.5';
          return [cand.label, `μ=${mu}`, 'α=0.98', 'Gmin=0.05', '0.05–0.45초', 'BPF 01 · BPF 02 각 144조건'];
        });
      } else {
        headers = ['후처리 후보', '고정 파라미터', '처리 범위'];
        rows = candidates.map(cand => [cand.label, cand.param, '파라미터 선정 대기']);
      }
      host.replaceChildren(makeTable(headers, rows, 'result-table'));
    }
  }

  function renderMultiSeriesSVG(target, seriesList, metric, ariaLabel) {
    const validValues = seriesList.flatMap(s => s.points.map(p => p.mean)).filter(Number.isFinite);
    if (!validValues.length) {
      target.replaceChildren(el('p', 'graph-empty', '표시할 지표가 없습니다.'));
      return;
    }
    const minVal = Math.max(0, Math.floor(Math.min(...validValues) * 10) / 10 - 0.05);
    const maxVal = Math.min(1, Math.ceil(Math.max(...validValues) * 10) / 10 + 0.05);
    const svg = svgEl('svg', { viewBox: '0 0 600 320', role: 'img', 'aria-label': ariaLabel });
    const left = 58, right = 568, top = 26, bottom = 256;
    const x = snr => left + (20 - snr) / 20 * (right - left);
    const y = v => bottom - (v - minVal) / Math.max(0.05, maxVal - minVal) * (bottom - top);

    for (let i = 0; i <= 4; i++) {
      const v = minVal + (maxVal - minVal) * i / 4;
      svg.append(
        svgEl('line', { x1: left, x2: right, y1: y(v), y2: y(v), class: 'graph-gridline' }),
        svgEl('text', { x: left - 10, y: y(v) + 4, 'text-anchor': 'end' }, v.toFixed(2)),
      );
    }
    for (const snr of PAPER_SNRS) {
      svg.append(svgEl('text', { x: x(snr), y: bottom + 24, 'text-anchor': 'middle' }, `${snr} dB`));
    }
    svg.append(
      svgEl('text', { x: left, y: 15 }, metric.toUpperCase()),
      svgEl('text', { x: right, y: 312, 'text-anchor': 'end' }, '입력 SNR (20 → 0 dB)'),
    );

    for (const series of seriesList) {
      let prev = null;
      for (const point of series.points) {
        if (!Number.isFinite(point.mean)) { prev = null; continue; }
        if (prev) {
          svg.append(svgEl('line', {
            x1: x(prev.snr), y1: y(prev.mean), x2: x(point.snr), y2: y(point.mean),
            stroke: series.color, 'stroke-width': 2.5,
          }));
        }
        const label = `${series.short || series.label} · ${point.snr} dB · ${metric.toUpperCase()} ${point.mean.toFixed(4)} (n=${point.count})`;
        const dot = svgEl('circle', {
          cx: x(point.snr), cy: y(point.mean), r: 5,
          fill: series.color, stroke: '#fff', 'stroke-width': 1.5,
          tabindex: 0, 'aria-label': label,
        });
        dot.append(svgEl('title', {}, label));
        svg.append(dot);
        prev = point;
      }
    }
    target.replaceChildren(svg);
  }

  function renderSector07MetricsSummary() {
    if (!study) return;
    const cardsHost = $('#paper-eval-cards');
    if (cardsHost) {
      const candidateMeans = summarizeCandidateMeans(study, trendFilters.prefilter);
      const cards = candidateMeans.map(item => {
        const card = el('div', 'stat-card');
        card.append(
          el('div', 'stat-label', item.short),
          el('div', 'stat-value small-val', item.count ? `${item.stoi_mean.toFixed(4)} / ${item.estoi_mean.toFixed(4)}` : '대기'),
          el('div', 'stat-caption', item.count ? `STOI / ESTOI · n=${item.count} (${item.param})` : item.param),
        );
        return card;
      });
      cardsHost.replaceChildren(...cards);
    }

    const postSeries = trendSeriesByCandidate(study, trendFilters);
    renderMultiSeriesSVG($('#paper-trend-post-svg'), postSeries, trendFilters.metric, '후처리 후보별 SNR 추이');
    $('#paper-trend-post-legend')?.replaceChildren(
      ...postSeries.map(s => {
        const span = el('span', 'legend-chip', `${s.short}`);
        span.style.setProperty('--chip-color', s.color);
        return span;
      }),
    );

    const bpfSeries = trendSeriesByPrefilter(study, { noise: trendFilters.noise, metric: trendFilters.metric });
    renderMultiSeriesSVG($('#paper-trend-bpf-svg'), bpfSeries, trendFilters.metric, '전처리 BPF 01 vs BPF 02 SNR 추이');
    $('#paper-trend-bpf-legend')?.replaceChildren(
      ...bpfSeries.map(s => {
        const span = el('span', 'legend-chip', s.short);
        span.style.setProperty('--chip-color', s.color);
        return span;
      }),
    );

    const groups = filterPostGroups(study, { prefilter: trendFilters.prefilter, noise: trendFilters.noise });
    const rows = groups.map(row => [
      row.prefilter.toUpperCase(),
      candidateInfo(row.candidate)?.short || row.candidate,
      noiseLabel(row.noise),
      `${row.snr_db} dB`,
      row.stoi_mean.toFixed(4),
      `${row.stoi_min.toFixed(3)}–${row.stoi_max.toFixed(3)}`,
      row.estoi_mean.toFixed(4),
      `${row.estoi_min.toFixed(3)}–${row.estoi_max.toFixed(3)}`,
      String(row.statement_count),
    ]);
    $('#paper-group-summary-table')?.replaceChildren(
      makeTable(['전처리', '후처리', '소음', 'SNR', 'STOI 평균', 'STOI 범위', 'ESTOI 평균', 'ESTOI 범위', '문장 수'], rows, 'result-table'),
    );
  }

  function renderSector08MetricsTable() {
    if (!study) return;
    const rows = filterPostConditions(study, tableFilters);
    const totalPages = Math.max(1, Math.ceil(rows.length / TABLE_PAGE_SIZE));
    tablePage = Math.max(1, Math.min(tablePage, totalPages));
    const slice = rows.slice((tablePage - 1) * TABLE_PAGE_SIZE, tablePage * TABLE_PAGE_SIZE);

    $('#paper-table-count').textContent = `표시 ${rows.length}조건 · 전체 ${study.post_evaluation.conditions.length}조건`;
    $('#paper-table-page-status').textContent = `${tablePage} / ${totalPages} 페이지 (페이지당 ${TABLE_PAGE_SIZE}조건)`;
    $('#paper-table-prev').disabled = tablePage === 1;
    $('#paper-table-next').disabled = tablePage === totalPages;

    const csvLink = $('#paper-download-csv');
    if (csvLink) {
      const url = new URL('../dataset/' + study.post_evaluation.csv_path, location.href);
      url.searchParams.set('v', study.post_evaluation.csv_sha256);
      csvLink.href = url.href;
    }

    const body = $('#paper-conditions-body');
    if (!body) return;
    if (!slice.length) {
      const tr = document.createElement('tr');
      const td = el('td', 'empty-cell', '선택한 필터에 해당하는 조건이 없습니다.');
      td.colSpan = 10;
      tr.append(td);
      body.replaceChildren(tr);
      return;
    }
    body.replaceChildren(
      ...slice.map(row => {
        const tr = document.createElement('tr');
        for (const val of [
          row.prefilter.toUpperCase(),
          candidateInfo(row.candidate)?.short || row.candidate,
          noiseLabel(row.noise),
          `${row.snr_db} dB`,
          `${row.statement} (${row.speaker})`,
          row.stoi.toFixed(4),
          row.estoi.toFixed(4),
          `${row.delay}`,
          `${row.samples}`,
        ]) {
          tr.append(el('td', '', val));
        }
        const actionTd = document.createElement('td');
        const jump = el('button', 'text-link', '듣기 ↗');
        jump.type = 'button';
        jump.addEventListener('click', () => {
          Object.assign(demo, {
            prefilter: row.prefilter,
            candidate: row.candidate,
            noise: row.noise,
            snr: row.snr_db,
            statement: row.statement,
          });
          $('#paper-demo-noise').value = demo.noise;
          $('#paper-demo-snr').value = String(demo.snr);
          $('#paper-demo-statement').value = demo.statement;
          renderPostResults();
          navigateTo('demo');
        });
        actionTd.append(jump);
        tr.append(actionTd);
        return tr;
      }),
    );
  }

  function renderSector10Conclusion() {
    if (!study) return;
    const preMeans = summarizePrefilterMeans(study);
    const candMeans = summarizeCandidateMeans(study, 'all');
    const b1 = preMeans.find(x => x.id === 'bpf01');
    const b2 = preMeans.find(x => x.id === 'bpf02');
    const ss01 = candMeans.find(x => x.id === 'ss01');
    const ss02 = candMeans.find(x => x.id === 'ss02');
    const w01 = candMeans.find(x => x.id === 'wiener01');
    const w02 = candMeans.find(x => x.id === 'wiener02');

    const host = $('#paper-conclusion-summary');
    if (host) {
      const cards = [
        ['BPF 01 평균 (576조건)', b1 ? `${b1.stoi_mean.toFixed(4)} / ${b1.estoi_mean.toFixed(4)}` : '—', '75–7,900 Hz · 8차 · 전 후보 평균 우위'],
        ['BPF 02 평균 (576조건)', b2 ? `${b2.stoi_mean.toFixed(4)} / ${b2.estoi_mean.toFixed(4)}` : '—', '109–6,000 Hz · 32차 · 대역 축소·고차 손실'],
        ['SS 01 / SS 02 평균', ss01 && ss02 ? `${ss01.stoi_mean.toFixed(4)} vs ${ss02.stoi_mean.toFixed(4)}` : '—', `ESTOI ${ss01?.estoi_mean.toFixed(4)} vs ${ss02?.estoi_mean.toFixed(4)} · 과감산(α=5) 하락`],
        ['Wiener 01 / 02 평균', w01 && w02 ? `${w01.stoi_mean.toFixed(4)} vs ${w02.stoi_mean.toFixed(4)}` : '—', `ESTOI ${w01?.estoi_mean.toFixed(4)} vs ${w02?.estoi_mean.toFixed(4)} · μ=1.0 우위`],
      ];
      host.replaceChildren(
        ...cards.map(([label, val, cap]) => {
          const card = el('div', 'stat-card');
          card.append(el('div', 'stat-label', label), el('div', 'stat-value small-val', val), el('div', 'stat-caption', cap));
          return card;
        }),
      );
    }
  }

  function renderAll() {
    const status = study ? '완료 자료 연결됨 (30 그래프 · 배포 1,347 WAV · 2,304 점수)' : error || '연구 스냅샷을 불러오는 중입니다.';
    for (const selector of ['#paper-signal-status', '#paper-noise-status', '#paper-mixture-status', '#paper-design-status']) {
      const tag = $(selector);
      if (!tag) continue;
      tag.textContent = status;
      tag.classList.toggle('ready', Boolean(study));
      tag.classList.toggle('pending', !study);
    }
    renderSector01Noise();
    renderPostCandidateSpecs();
    if (!study) return;
    renderSector02Signal();
    renderSector03Mixture();
    renderSector04PrefilterDesign();
    renderSector05PrefilterResults();
    renderPostResults();
    renderSector07MetricsSummary();
    renderSector08MetricsTable();
    renderSector10Conclusion();
  }

  function initialize() {
    window.addEventListener('post-results-family-change', event => {
      const candidate = PAPER_POST_CANDIDATES.find(cand => cand.algorithm === event.detail);
      if (!candidate) throw new Error(`알 수 없는 후처리 후보군입니다: ${event.detail}`);
      demo.candidate = candidate.id;
      stopAudio();
      renderPostResults();
    });
    $('#paper-c1-statement')?.addEventListener('change', e => { signalStatement = e.target.value; stopAudio(); renderSector02Signal(); });
    $('#paper-n1-noise')?.addEventListener('change', e => { signalNoise = e.target.value; stopAudio(); renderSector02Signal(); });

    $('#paper-mix-noise')?.addEventListener('change', e => { mixNoise = e.target.value; stopAudio(); renderSector03Mixture(); });
    $('#paper-mix-snr')?.addEventListener('change', e => { mixSnr = Number(e.target.value); stopAudio(); renderSector03Mixture(); });
    $('#paper-mix-statement')?.addEventListener('change', e => { mixStatement = e.target.value; stopAudio(); renderSector03Mixture(); });
    $('#paper-e1-noise')?.addEventListener('change', e => { e1Noise = e.target.value; renderSector03Mixture(); });

    $('#paper-demo-noise')?.addEventListener('change', e => { demo.noise = e.target.value; stopAudio(); renderPostResults(); });
    $('#paper-demo-snr')?.addEventListener('change', e => { demo.snr = Number(e.target.value); stopAudio(); renderPostResults(); });
    $('#paper-demo-statement')?.addEventListener('change', e => { demo.statement = e.target.value; stopAudio(); renderPostResults(); });

    $('#paper-trend-prefilter')?.addEventListener('change', e => { trendFilters.prefilter = e.target.value; renderSector07MetricsSummary(); });
    $('#paper-trend-noise')?.addEventListener('change', e => { trendFilters.noise = e.target.value; renderSector07MetricsSummary(); });
    $('#paper-trend-metric')?.addEventListener('change', e => { trendFilters.metric = e.target.value; renderSector07MetricsSummary(); });

    $('#paper-table-prefilter')?.addEventListener('change', e => { tableFilters.prefilter = e.target.value; tablePage = 1; renderSector08MetricsTable(); });
    $('#paper-table-candidate')?.addEventListener('change', e => { tableFilters.candidate = e.target.value; tablePage = 1; renderSector08MetricsTable(); });
    $('#paper-table-noise')?.addEventListener('change', e => { tableFilters.noise = e.target.value; tablePage = 1; renderSector08MetricsTable(); });
    $('#paper-table-snr')?.addEventListener('change', e => { tableFilters.snr = e.target.value; tablePage = 1; renderSector08MetricsTable(); });
    $('#paper-table-statement')?.addEventListener('change', e => { tableFilters.statement = e.target.value; tablePage = 1; renderSector08MetricsTable(); });
    $('#paper-table-prev')?.addEventListener('click', () => { tablePage--; renderSector08MetricsTable(); });
    $('#paper-table-next')?.addEventListener('click', () => { tablePage++; renderSector08MetricsTable(); });
  }

  async function load(cleanRecordings = []) {
    recordings = cleanRecordings;
    populateSelects();
    try {
      const payload = await readServerJSON('dataset/paper_study/data.json');
      study = normalizePaperStudy(payload);
      error = '';
    } catch (failure) {
      study = null;
      error = failure.message;
    }
    renderAll();
  }

  function exportCSV() {
    if (!study) return;
    const rows = filterPostConditions(study, tableFilters);
    const header = ['prefilter', 'algorithm', 'candidate', 'noise', 'snr_db', 'statement', 'speaker', 'stoi', 'estoi', 'delay', 'samples', 'output_path'];
    const lines = [header.join(','), ...rows.map(r => header.map(k => JSON.stringify(r[k] ?? '')).join(','))];
    download('post-candidates-filtered.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  }

  return { initialize, load, render: renderAll, exportCSV, study: () => study };
}
