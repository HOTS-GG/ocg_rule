// 3단계 (검사): node tools/check_pairs.js
// 전수 대조: 정의 목록에 붙은 모든 (일본어 원문 문장, 한국어 문장) 쌍을 용어 단위로 비교한다.
// 일본어 쪽에 있는 핵심 용어가 한국어 쪽에 없거나 그 반대이면 표시한다. (숫자 · 이름 수는 목록을 만들 때 이미 같다고 확인된 쌍이다)
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '.out'); fs.mkdirSync(OUT, { recursive: true });
// 사람이 읽고 확인한 쌍 · 직접 옮긴 문장은 「확인됨」으로 센다
let WL = new Set(); try { WL = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_pairs_ok.json'), 'utf8')).map(x => x[0] + '\t' + x[1])); } catch (e) {}
const { termMiss } = require('./terms.js');
const pairs = []; const add = (ja, ko, src, card, where) => { if (ja && ko) pairs.push({ ja, ko, src: src || 'card', card, where }); };
for (const f of fs.readdirSync(path.join(__dirname, '..', 'data', 'defs'))) { if (f === 'index.json') continue; const o = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'defs', f), 'utf8'));
  for (const d of Object.values(o)) { const nm = d.name.ko;
    const walk = (x, w) => { if (x.act) { add(x.act.ja, x.actKo, x.actKoSrc, nm, w + ' 발동'); add(x.act.note, x.act.noteKo, x.act.noteKoSrc, nm, w + ' 주석'); } (x.pre || []).forEach((p, i) => add(p, (x.preKo || [])[i], null, nm, w + ' 앞문장')); (x.steps || []).forEach(s => add(s.ja, s.ko, s.koSrc, nm, w + ' 처리')); (x.bullets || []).forEach((b, i) => walk(b, w + ' ●' + (i + 1))); };
    d.effs.forEach(e => walk(e, e.label)); (d.rules || []).forEach(r => add(r.ja, r.ko, r.koSrc, nm, '규칙')); (d.limits || []).forEach(r => add(r.ja, r.ko, r.koSrc, nm, '횟수 제한')); if (d.matJa) add(d.matJa, d.mat, d.matSrc, nm, '소재'); } }
const flagged = []; const byTerm = {};
for (const p of pairs) { const miss = termMiss(p.ja, p.ko);
  if (miss.length) { flagged.push({ n: miss.length, miss, p }); miss.forEach(m => { byTerm[m] = (byTerm[m] || 0) + 1; }); } }
const bySrc = {}; pairs.forEach(p => { bySrc[p.src] = (bySrc[p.src] || 0) + 1; }); const fSrc = {}; flagged.forEach(f => { fSrc[f.p.src] = (fSrc[f.p.src] || 0) + 1; });
const open = flagged.filter(f => f.p.src === 'card' && !WL.has(f.p.ja + '\t' + f.p.ko));
console.log(JSON.stringify({ pairs: pairs.length, bySrc, flagged: flagged.length, flaggedBySrc: fSrc, unreviewed: open.length }));
fs.writeFileSync(path.join(OUT, 'pairs_unreviewed.tsv'), open.map(f => [f.p.card, f.p.where, f.miss.join(', '), f.p.ja, f.p.ko].join('\t')).join('\n'));
console.log(Object.entries(byTerm).sort((a, b) => b[1] - a[1]).slice(0, 45).map(x => x[1] + ' ' + x[0]).join(' | '));
flagged.sort((a, b) => b.n - a.n);
fs.writeFileSync(path.join(OUT, 'pairs_flagged.tsv'), flagged.map(f => [f.p.src, f.p.card, f.p.where, f.miss.join(', '), f.p.ja, f.p.ko].join('\t')).join('\n'));
