// 명령줄 도구 공용: index.html + duel.js 를 jsdom 에 올리고, 받아 둔 공식 카드 데이터(일본어 원문 · 한국어 · FAQ)로 카드 상세를 채운다.
// 원본 데이터: tools/.cache/cards.jsonl (tools/fetch_raw.py 로 받는다. 환경 변수 CARDS_RAW 로 다른 파일을 지정할 수 있다)
const fs = require('fs'), path = require('path');
const { JSDOM } = require(require.resolve('jsdom', { paths: [__dirname, path.join(__dirname, '..'), path.join(__dirname, '..', '.audit')] }));
const RAW = process.env.CARDS_RAW || [path.join(__dirname, '.cache', 'cards.jsonl'), path.join(__dirname, '..', '.audit', 'cards.jsonl')].find(f => fs.existsSync(f));
if (!RAW) throw new Error('원본 카드 데이터가 없습니다. python tools/fetch_raw.py 를 먼저 실행하세요.');
const ROOT = path.join(__dirname, '..');
async function boot(opt = {}) {
  let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const main = scripts.sort((a, b) => b.length - a.length)[0];
  html = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '');
  const dom = new JSDOM(html, { url: 'http://localhost/#duel', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const cards = new Map();
  for (const line of fs.readFileSync(RAW, 'utf8').split('\n')) { if (!line) continue; try { const j = JSON.parse(line); if (!j.error) cards.set(j.kid, j); } catch (e) {} }
  const resp = (obj) => ({ ok: true, status: 200, json: async () => obj, text: async () => JSON.stringify(obj) });
  w.fetch = async (url) => {
    url = String(url);
    const m = url.match(/\/data\/card\/(\d+)/);
    if (m) { const j = cards.get(+m[1]); if (!j) return { ok: false, status: 404, json: async () => ({}) }; return resp({ cardData: { ko: j.ko, ja: j.ja, en: j.en }, faqData: j.faq, qaIndex: j.qa || [] }); }
    if (/\.audit\/cards\.jsonl/.test(url)) return { ok: true, status: 200, text: async () => fs.readFileSync(RAW, 'utf8'), json: async () => ({}) };
    if (/^data\//.test(url) || /localhost\/data\//.test(url)) { const f = url.replace(/^.*?data\//, 'data/').split('?')[0]; return resp(JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'))); }
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  };
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }; w.ResizeObserver = w.IntersectionObserver;
  w.scrollTo = () => {}; w.matchMedia = w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  w.navigator.clipboard = { writeText: async () => {} };
  const errs = [];
  w.addEventListener('error', (e) => errs.push(String(e.error && e.error.stack || e.message)));
  w.console.error = (...a) => { if (!opt.quiet) errs.push(a.map(String).join(' ')); };
  w.eval(fs.readFileSync(path.join(ROOT, 'duel.js'), 'utf8'));
  w.eval(main);
  const Y = w.__ygo; if (!Y) throw new Error('core not exposed: ' + errs.join('\n'));
  await Y.dkLoad();
  w.location.hash = '#duel'; await new Promise(r => setTimeout(r, 50));
  // 듀얼 모듈 초기화 (renderDuel 이 처음 불릴 때 생김)
  for (let i = 0; i < 50 && !w.__duel; i++) { w.dispatchEvent(new w.HashChangeEvent('hashchange')); await new Promise(r => setTimeout(r, 30)); }
  const D = w.__duel; if (!D) throw new Error('duel not exposed: ' + errs.join('\n'));
  // 카드 상세 (공식 데이터) 를 캐시에 채운다 — loadCard 와 같은 모양
  const fill = (kid) => {
    if (Y.cardCache.has(kid)) return true; const j = cards.get(kid); if (!j) return false;
    const cd = { ko: j.ko, ja: j.ja, en: j.en }, pick = (f) => ({ ko: (cd.ko && cd.ko[f]) || '', ja: (cd.ja && cd.ja[f]) || '', en: (cd.en && cd.en[f]) || '' });
    Y.cardCache.set(kid, { kid, base: cd.ko || cd.ja, name: pick('name'), text: pick('effectText'), pend: pick('pendulumEffectText'), koPrints: [], faq: j.faq || null, qaIds: [], qaShown: 0, qaQuery: '', qaAllLoaded: false, qaLoading: null, pd: null });
    return true;
  };
  if (opt.fill !== false) for (const k of cards.keys()) fill(k);
  D.DUI.autoZone = true; D.DUI.noFetch = true;
  return { w, D, Y, cards, errs, fill, DB: Y.DK.db };
}
module.exports = { boot };
if (require.main === module) boot().then(({ D, Y, DB, cards, errs }) => { console.log('booted: db', DB.length, 'full', cards.size, 'cache', Y.cardCache.size, 'errs', errs.length, errs.slice(0, 3)); process.exit(0); }).catch(e => { console.error('BOOT FAIL', e.stack); process.exit(1); });
