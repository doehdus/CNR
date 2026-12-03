import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('홈페이지가 요청된 논문 전개 순서의 15개 섹터로 분리되어 있다', async () => {
  const html = await readFile(new URL('../../src/collection/index.html', import.meta.url), 'utf8');
  const order = [
    'collection',
    'signal-analysis',
    'noise-analysis',
    'mixture-analysis',
    'prefilter-design',
    'prefilter',
    'ss-design',
    'ss-results',
    'wiener-design',
    'wiener-results',
    'logmmse-design',
    'logmmse-results',
    'metrics',
    'listening-test',
    'analysis',
  ];
  assert.equal((html.match(/class="nav-link(?: active)?"/g) || []).length, 15);
  let prevNav = -1;
  let prevSection = -1;
  for (const id of order) {
    const navIdx = html.indexOf(`href="#${id}"`);
    const secIdx = html.indexOf(`<section id="${id}"`);
    assert(navIdx > prevNav, `메뉴 순서 확인: #${id}`);
    assert(secIdx > prevSection, `섹션 순서 확인: #${id}`);
    prevNav = navIdx;
    prevSection = secIdx;
  }
  assert.match(html, /후처리 후 음원 · Log-MMSE 01 \/ 02/);
  assert.match(html, /미구현 · 0 WAV/);
  assert.match(html, /<div id="metrics-table">/);
});

test('SS·Wiener 후처리 화면은 4단계 비교를 제거하고 조건별 청취표를 유지한다', async () => {
  const html = await readFile(new URL('../../src/collection/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="paper-demo-matrix"/);
  assert.match(html, /id="paper-demo-matrix-audio"/);
  assert.doesNotMatch(html, /4-STAGE LISTENING COMPARISON|paper-demo-players|paper-demo-scores|paper-demo-selected-text|paper-demo-tags/);
  assert.doesNotMatch(html, /SS 01과 SS 02 출력을 선택해 듣고 비교|Wiener 01과 Wiener 02 출력을 선택해 듣고 비교/);
});

test('청취평가 화면은 반응형이며 새 그룹 화면은 홈페이지 현황으로 돌아간다', async () => {
  for (const file of ['survey.html', 'prefilter-survey.html', 'listening-study.html']) {
    const html = await readFile(new URL(`../../src/listening-test/${file}`, import.meta.url), 'utf8');
    assert.match(html, /name="viewport"/);
    if(file==='listening-study.html')assert.match(html,/href="\/website\/#listening-test"/);
    else assert.doesNotMatch(html, /href=["'](?:\.\/|#|\.\.\/|\/website\/|index\.html)/i);
  }
});
