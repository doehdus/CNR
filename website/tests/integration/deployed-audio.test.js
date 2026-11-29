import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { prepareAudio } from '../../scripts/prepare-audio.mjs';

test('배포는 입력·후처리와 청취평가용 BPF 24개를 포함하고 나머지 중간 음원을 보존한다', async () => {
  const local = JSON.parse(await readFile(new URL('../../public/dataset/audio/catalog.json', import.meta.url), 'utf8'));
  const published = await prepareAudio();
  const browser = JSON.parse(await readFile(new URL('../../.sites-runtime/public/dataset/audio/catalog.json', import.meta.url), 'utf8'));
  const server = JSON.parse(await readFile(new URL('../../.sites-runtime/backend/audio-catalog.json', import.meta.url), 'utf8'));
  assert.equal(local.files.length, 1611);
  assert.equal(published.files.length, 1347);
  assert.equal(local.files.filter(file => /^outputs\/bpf0[12]\//.test(file.path)).length, 288);
  assert.equal(published.files.filter(file => /^outputs\/bpf0[12]\//.test(file.path)).length, 24);
  assert.deepEqual(browser, published);
  assert.deepEqual(server, published);
  const paths = (await readdir(new URL('../../.sites-runtime/public/dataset/audio/', import.meta.url), { recursive: true })).filter(p => p.endsWith('.wav'));
  assert.equal(paths.length, 1347);
  assert.equal(paths.filter(p => p.startsWith('outputs')).length, 1176);
  assert(!await readdir(new URL('../../.sites-runtime/public/dataset/', import.meta.url)).then(paths => paths.includes('listening_study')));
  assert.equal(JSON.parse(await readFile(new URL('../../.sites-runtime/backend/prefilter-listening.json', import.meta.url), 'utf8')), null);
  const children = await readdir(new URL('../../public/dataset/', import.meta.url));
  for (const retired of ['peak_analysis', 'mixture_summary', 'noise_analysis', 'prefilter', 'prefilter_bpf', 'prefilter_analysis', 'prefilter_listening']) {
    assert(!children.includes(retired));
  }
  assert(children.includes('paper_study'));
});
