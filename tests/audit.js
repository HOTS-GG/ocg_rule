// 보드 점검: 전 카드의 처리 문장을 보드가 어떻게 처리하는지 센다.
//   node tests/audit.js
// 효과마다 보드의 처리 단계를 실제로 만들어 보고, 문장별로 「효과 정리 파일로 처리 / 카드 문장을 읽어 처리 / 자동 처리 없음」을 나눈다.
// (대상을 정하지 않은 채로 만들기 때문에, 대상에 하는 처리는 「자동 처리 없음」 쪽으로 많이 세어진다 — 추세를 보는 용도)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0].replace(/^\/$/, '/index.html'))); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
(async () => {
  await new Promise(r => server.listen(0, r));
  const b = await chromium.launch(), pg = await b.newPage();
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto(`http://localhost:${server.address().port}/index.html#duel`, { waitUntil: 'domcontentloaded' });
  await pg.waitForFunction(() => window.__ygo && window.__ygo.DK.byKid.size > 1000 && window.__duel && window.__duel.fx, null, { timeout: 60000 });
  const r = await pg.evaluate(() => { const D = window.__duel, Y = window.__ygo; D.DUI.noFetch = true; D.duStart({ n0: 'a', n1: 'b', d0: null, d1: null, first: 0, draw5: false }); const DU = D.DU;
    const o = { effs: 0, inFile: 0, sents: 0, byFile: 0, byText: 0, none: 0, fileReplacedText: 0, fileNew: 0, errors: 0 };
    const run = (c, i, noFile) => { D.DUI.noFile = noFile; D.DUI.steps = null; DU.chain = [{ uid: 1, cid: c.id, kid: c.kid, p: 0, eff: i, isAct: false, tg: [], costB: [], costK: [], zone: 'field', label: '', name: '' }]; DU.res = { i: 0, st: [{ s: 'ok', moves: [] }] }; D.duSteps(); return D.DUI.stepLog.sents; };
    const nz = (t) => String(t || '').replace(/[\s.。,，、]/g, '');
    for (const row of Y.DK.byKid.values()) { const c = { id: 9e6, kid: row.kid, own: 0, ctrl: 0, face: 'up', pos: 'atk' }; DU.p[0].hand = [c]; let effs = []; try { effs = D.duEffs(c); } catch (e) { continue; }
      effs.forEach((e, i) => { o.effs++; const d = D.duDef(c, e); if (d) o.inFile++; let A, B; try { A = run(c, i, false); B = new Map(run(c, i, true)); } catch (er) { o.errors++; return; }
        const fx = new Set(((d && d.steps) || []).filter(s => s.fx && s.ko).map(s => nz(s.ko)));
        A.forEach(([s, n]) => { o.sents++; if (fx.has(nz(s)) && n > 0) { o.byFile++; if ((B.get(s) || 0) > 0) o.fileReplacedText++; else o.fileNew++; } else if (n > 0) o.byText++; else o.none++; }); }); }
    DU.chain = []; DU.res = null; D.DUI.noFile = false; return o; });
  await b.close(); server.close();
  const pc = (n) => `${n} (${(100 * n / r.sents).toFixed(1)}%)`;
  console.log(`효과 ${r.effs}개 · 그중 효과 정리 파일에 있는 것 ${r.inFile}개 · 처리 문장 ${r.sents}개`);
  console.log(`  효과 정리 파일로 처리   ${pc(r.byFile)}   — 예전에 문장으로 읽던 것 ${r.fileReplacedText}, 예전에는 자동 처리가 없던 것 ${r.fileNew}`);
  console.log(`  카드 문장을 읽어 처리   ${pc(r.byText)}`);
  console.log(`  자동 처리 없음          ${pc(r.none)}`);
  if (r.errors) console.log(`  단계를 만들다 오류: ${r.errors}`);
})();
