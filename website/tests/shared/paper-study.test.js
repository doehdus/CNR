import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizePaperStudy,
  summarizeCandidateMeans,
  summarizePrefilterMeans,
  trendSeriesByCandidate,
  filterPostConditions,
} from '../../shared/research/paper-study-data.js';

test('논문 스냅샷의 전처리·후처리 평균과 조건 필터링이 정확히 계산된다', async () => {
  const raw = JSON.parse(await readFile(new URL('../../public/dataset/paper_study/data.json', import.meta.url), 'utf8'));
  const study = normalizePaperStudy(raw);
  assert.equal(study.graphs.length, 30);
  assert.equal(study.post_evaluation.conditions.length, 1152);
  assert.equal(study.post_evaluation.group_summary.length, 96);

  const candMeans = summarizeCandidateMeans(study, 'all');
  const ss01 = candMeans.find(c => c.id === 'ss01');
  const ss02 = candMeans.find(c => c.id === 'ss02');
  const w01 = candMeans.find(c => c.id === 'wiener01');
  const w02 = candMeans.find(c => c.id === 'wiener02');
  const lm01 = candMeans.find(c => c.id === 'logmmse01');

  assert.equal(ss01.count, 288);
  assert(Math.abs(ss01.stoi_mean - 0.804628) < 1e-5);
  assert(Math.abs(ss01.estoi_mean - 0.615007) < 1e-5);
  assert(Math.abs(ss02.stoi_mean - 0.796195) < 1e-5);
  assert(Math.abs(w01.stoi_mean - 0.788309) < 1e-5);
  assert(Math.abs(w02.stoi_mean - 0.776991) < 1e-5);
  assert.equal(lm01.count, 0);
  assert.equal(lm01.stoi_mean, null);

  const preMeans = summarizePrefilterMeans(study);
  assert.equal(preMeans.length, 2);
  assert(preMeans[0].stoi_mean > preMeans[1].stoi_mean);

  const series = trendSeriesByCandidate(study, { prefilter: 'bpf01', noise: 'single', metric: 'stoi' });
  assert.equal(series.length, 4);
  assert.equal(series[0].points.length, 4);

  const filtered = filterPostConditions(study, { prefilter: 'bpf01', candidate: 'ss01', noise: 'changing', snr: 0 });
  assert.equal(filtered.length, 12);
});
