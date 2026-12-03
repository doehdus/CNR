import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { prepareAudio } from '../../scripts/prepare-audio.mjs';

test('최종 8개와 기존 회차 음원만 중복 없이 배포하고 실험 전체 재생 목록은 제외한다',async()=>{
 const active=JSON.parse(await readFile(new URL('../../public/dataset/listening_study/assignment.json',import.meta.url),'utf8'));
 const history=JSON.parse(await readFile(new URL('../../public/dataset/listening_study/history.json',import.meta.url),'utf8'));
 const required=new Map([active,...history].flatMap(s=>s.groups.flatMap(g=>g.trials)).map(t=>[t.audio_path,t]));
 const published=await prepareAudio();
 assert.equal(active.groups.length,1);assert.equal(active.groups[0].trials.length,8);assert.equal(required.size,112);
 assert.deepEqual(new Set(published.files.map(f=>f.path)),new Set(required.keys()));
 for(const file of published.files){const bytes=await readFile(new URL('../../public/dataset/audio/'+file.path,import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),required.get(file.path).sha256);}
 const browser=JSON.parse(await readFile(new URL('../../.sites-runtime/public/dataset/audio/catalog.json',import.meta.url),'utf8'));
 const server=JSON.parse(await readFile(new URL('../../.sites-runtime/backend/audio-catalog.json',import.meta.url),'utf8'));
 assert.deepEqual(browser,published);assert.deepEqual(server,published);
 const wavs=(await readdir(new URL('../../.sites-runtime/public/dataset/audio/',import.meta.url),{recursive:true})).filter(p=>p.endsWith('.wav'));
 assert.equal(wavs.length,required.size);
 const publicNames=await readdir(new URL('../../.sites-runtime/public/dataset/',import.meta.url));
 assert(!publicNames.includes('listening_study'));assert(publicNames.includes('final-results.json'));
});
