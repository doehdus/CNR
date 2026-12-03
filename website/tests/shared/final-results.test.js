import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateFinalResults,aggregateFinal} from '../../shared/research/final-results.js';
const data=JSON.parse(await readFile(new URL('../../public/dataset/final-results.json',import.meta.url),'utf8'));
test('6개 방식의 실제 CSV 원점수 864개와 집계의 조건 수·평균을 검증한다',()=>{
 validateFinalResults(data);const overall=aggregateFinal(data)[0].methods;
 const expected=[.7948329244141132,.8111303207302798,.7943730049410993,.8012338793535553,.8680486438174557,.8050996330519458];
 const extended=[.5941859675996125,.6248391173462063,.6219032900773794,.6298049744507332,.7449914481090807,.6355803310237031];
 overall.forEach((m,i)=>{assert.equal(m.count,144);assert(Math.abs(m.stoi-expected[i])<1e-12);assert(Math.abs(m.estoi-extended[i])<1e-12);});
 for(const dimension of ['snr','noise','category'])for(const group of aggregateFinal(data,dimension))for(const method of group.methods){const source=data.rows.filter(r=>r.method===method.id);assert(source.length===144);assert(Number.isFinite(method.stoi)&&Number.isFinite(method.estoi));}
 assert(aggregateFinal(data,'category').every(g=>g.methods.every(m=>m.count===72)));
 const low=aggregateFinal(data,'low');assert.equal(low[0].methods[0].count,72);assert.equal(low[1].methods[0].count,36);assert.equal(low[2].methods[0].count,36);
 const duplicate=structuredClone(data);duplicate.rows[0]=duplicate.rows[1];assert.throws(()=>validateFinalResults(duplicate));
 const missing=structuredClone(data);missing.rows.pop();assert.throws(()=>validateFinalResults(missing));
});
test('실제 배포 홈페이지는 4개 메뉴와 접힌 기존 기록을 사용한다',async()=>{
 const html=await readFile(new URL('../../src/collection/final-results.html',import.meta.url),'utf8');
 assert.equal((html.match(/class="nav-link(?: active)?"/g)||[]).length,4);
 for(const id of ['overview','metrics','listening-test','analysis'])assert(html.includes(`<section id="${id}"`));
 assert.match(html,/<details class="panel" id="history-block">/);assert.doesNotMatch(html,/<details[^>]*id="history-block"[^>]*\bopen\b/);
 for(const removed of ['paper-demo-matrix','instruction-library','noise-analysis','ss-results'])assert(!html.includes('id="'+removed+'"'));
 const assets=await readFile(new URL('../../scripts/prepare-frontend.mjs',import.meta.url),'utf8');assert(assets.includes("['collection/final-results.html', 'website/index.html']"));
});
