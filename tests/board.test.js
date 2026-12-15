// 듀얼 보드 시나리오 테스트 — 실제 보드를 브라우저로 띄워 눌러 본다.
//   node tests/board.test.js            (저장소 루트에서. Playwright 필요)
// 네트워크 없이 저장소의 data/ 만으로 돈다 (공식 DB 에는 접속하지 않는다).
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const server = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0].replace(/^\/$/, '/index.html'))); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });

const K = { rassy: 17425, catsy: 15252, puppy: 15253, pony: 15254, rabby: 15250, hopping: 17447, drastia: 21774, drastrius: 21811, adrasteia: 22567, turbine: 7951, temple: 20233, cobalt: 7077, hide: 15290 };
let pg, fails = 0, count = 0;
const ok = (cond, name, extra) => { count++; if (cond) console.log('  ok   ' + name); else { fails++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); } };
const click = async (sel, n) => { const l = pg.locator(sel); if (!await l.count()) throw new Error('보드에 없음: ' + sel); await l.nth(n || 0).click({ timeout: 4000 }); };
const card = async (k) => `#viewDuel [data-du="card"][data-id="${await pg.evaluate((k) => window.T[k].id, k)}"]`;
const zone = (z, i, p) => `[data-du="zone"][data-z="${z}"][data-i="${i}"][data-p="${p}"]`;
// 새 듀얼을 만들고 카드를 직접 배치한다. fn(D, DU, mk, T, K) 는 브라우저 안에서 돈다
const setup = (first, fn) => pg.evaluate(([first, src, K]) => { const D = window.__duel; D.DUI.noFetch = true; D.duStart({ n0: '나', n1: '상대', d0: null, d1: null, first, draw5: false }); const DU = D.DU;
  const mk = (kid, own, x) => Object.assign({ id: DU.seq++, kid, own, ctrl: own, face: 'up', pos: 'atk', turn: 0 }, x || {});
  D.duSetPhase('main1'); DU.ev = null; window.T = {}; (new Function('D', 'DU', 'mk', 'T', 'K', src))(D, DU, mk, window.T, K); D.DUI.msgs.length = 0; D.duAfter(false); }, [first, fn, K]);
const S = (fn, arg) => pg.evaluate(fn, arg);
// 카드의 발동 버튼 상태: { '①': true | '꺼진 사유' }
const btn = (k) => pg.evaluate((k) => { const D = window.__duel, o = {}; D.duActs(D.duFind(window.T[k].id)).filter(a => a.k.startsWith('eff')).forEach(a => { o[(a.label.match(/^[①-⑳]|카드의 발동/) || ['?'])[0]] = a.cls === 'off' ? a.why : true; }); return o; }, k);
// 놓을 존을 묻고 있으면 첫 번째 존으로
const zp = async () => { if (await S(() => !!window.__duel.DUI.zpick)) await click('[data-du="zpauto"]'); };
const steps = () => S(() => window.__duel.DU.res ? window.__duel.duSteps().map(s => ({ label: s.label, src: s.src || 'text' })) : []);
const names = (p, z) => pg.evaluate(([p, z]) => { const D = window.__duel, P = D.DU.p[p]; return (z === 'fz' ? [P.fz] : P[z]).map(c => c ? D.fx[c.kid] ? D.fx[c.kid].name : String(c.kid) : null); }, [p, z]);

const tests = {
  async '랏시: 내 턴에 상대가 발동 → 패의 메르피와 싱크로 소환 (경고 없음)'() {
    await setup(0, `T.rassy = mk(K.rassy, 1); T.catsy = mk(K.catsy, 1); T.puppy = mk(K.puppy, 1); T.pony = mk(K.pony, 1); T.syn = mk(K.hopping, 1);
      DU.p[1].hand.push(T.rassy, T.catsy); DU.p[1].mz[2] = T.puppy; DU.p[1].mz[0] = T.pony; DU.p[1].extra.push(T.syn);`);
    ok((await btn('rassy'))['①'] !== true, '야수족이 패로 돌아가기 전에는 ① 꺼짐');
    await S(() => { const D = window.__duel; D.duSend(window.T.puppy.id, 'hand', { by: 1 }); D.duAfter(false); });
    ok((await btn('rassy'))['①'] === true, '야수족이 패로 돌아간 뒤 ① 켜짐 (상대 턴이어도)', await btn('rassy'));
    await click(await card('rassy')); await click('#viewDuel [data-du="act"][data-k="eff:0"]');
    await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    await click('[data-du="step"]', 0); await click('[data-du="mopt"]', 0); await click('[data-du="zpauto"]');
    await click('[data-du="step"]', 1); await click('[data-du="mcard"]', 0); await click('[data-du="mdone"]');
    ok(await S(() => !window.__duel.DUI.modal && !!window.__duel.DUI.pick), '싱크로 몬스터를 고르면 경고 없이 소재 고르기로', await S(() => window.__duel.DUI.modal && window.__duel.DUI.modal.lines));
    await click(await card('rassy')); await click(await card('catsy'));
    ok(await S(() => window.__duel.DUI.pick.sel.length) === 2, '패의 메르피 캣시를 소재로 고를 수 있음');
    await click('[data-du="pkok"]'); await click(zone('mz', 3, 1)); await click('[data-du="mopt"]', 0);
    ok((await names(1, 'mz'))[3] === '들썩들썩 메르피즈', '들썩들썩 메르피즈가 고른 존에 소환됨', await names(1, 'mz'));
    ok(await S(() => window.__duel.DUI.trig.length) === 1, '소환 직후 「유발된 효과」에 메르피즈 ①');
    await click('[data-du="resnext"]'); await click('[data-du="trig"]', 0); await click(await card('pony'));
    ok(await S(() => window.__duel.DU.chain.length) === 1, '메르피즈 ①이 체인에 올라감');
    await click('[data-du="undo"]');
    ok(await pg.locator('[data-du="trig"]').count() === 1, '되돌리기 뒤에도 「유발된 효과」가 남음');
  },
  async '랏시: 조건에 맞지 않는 소재는 거부'() {
    await setup(0, `T.rassy = mk(K.rassy, 1); T.catsy = mk(K.catsy, 1); T.puppy = mk(K.puppy, 1); T.pony = mk(K.pony, 1); T.syn = mk(K.hopping, 1);
      DU.p[1].hand.push(T.rassy, T.catsy); DU.p[1].mz[2] = T.puppy; DU.p[1].mz[0] = T.pony; DU.p[1].extra.push(T.syn); D.duSend(T.puppy.id, 'hand', { by: 1 });`);
    await S(() => window.__duel.duActivate(window.T.rassy.id, 0));
    await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="stepall"]'); await click('[data-du="mopt"]', 0); await click('[data-du="zpauto"]');
    await click('[data-du="mcard"]', 0); await click('[data-du="mdone"]'); await click(await card('rassy')); await click(await card('pony')); await click('[data-du="pkok"]');
    ok(await S(() => !!(window.__duel.DUI.modal && /소재로 할 수 있습니다/.test((window.__duel.DUI.modal.lines || []).join()))), '필드의 다른 메르피를 섞으면 「룰에 맞지 않는 행동」');
  },
  async '보통의 싱크로 소환: 상대 턴이면 경고, 패는 못 고름'() {
    await setup(0, `T.r = mk(K.rassy, 1); T.c = mk(K.catsy, 1); T.h = mk(K.puppy, 1); T.s = mk(K.hopping, 1); DU.p[1].mz[0] = T.r; DU.p[1].mz[1] = T.c; DU.p[1].hand.push(T.h); DU.p[1].extra.push(T.s);`);
    await S(() => window.__duel.duAct('ex:synchro', window.T.s.id));
    ok(await S(() => /자신의 메인 페이즈/.test((window.__duel.DUI.modal.lines || []).join())), '메인 페이즈 경고가 뜸');
    await click('[data-du="mgo"]'); await click(await card('h')).catch(() => {}); await click(await card('r'));
    ok(await S(() => window.__duel.DUI.pick.sel.length) === 1, '패의 몬스터는 소재로 고를 수 없음');
  },
  async '드라스트리우스 ③: 소재 · 체인 · 마법 & 함정 존 고르기'() {
    await setup(0, `T.d0 = mk(K.drastrius, 0, { sum: 'xyz', proper: true }); T.d1 = mk(K.drastrius, 0, { sum: 'xyz', proper: true }); T.d1.mats = [mk(K.rabby, 0)];
      T.syn = mk(K.hopping, 1, { sum: 'synchro', proper: true }); T.syn2 = mk(K.pony, 1); DU.p[0].mz[3] = T.d0; DU.p[0].mz[4] = T.d1; DU.p[1].mz[1] = T.syn; DU.p[1].mz[3] = T.syn2; DU.p[0].st[0] = mk(K.hide, 0, { face: 'down' });`);
    ok(/체인 1로는/.test((await btn('d1'))['③']), '체인이 비어 있으면 ③ 꺼짐', await btn('d1'));
    await S(() => window.__duel.duActivate(window.T.syn.id, 0, { trig: true })); await click(await card('d1'));
    ok(/엑시즈 소재가 부족/.test((await btn('d0'))['③']), '소재 0개인 드라스트리우스는 ③ 꺼짐', await btn('d0'));
    ok((await btn('d1'))['③'] === true, '소재가 있는 드라스트리우스는 메르피즈 ①에 대응해 ③ 켜짐', await btn('d1'));
    await S(() => window.__duel.duActivate(window.T.d1.id, 1)); await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="stepall"]'); await click(await card('syn'));
    ok(await S(() => !!window.__duel.DUI.zpick && window.__duel.DUI.zpick.zones.length === 4), '장착할 때 빈 마법 & 함정 존 4곳 중에서 고름');
    await click(zone('st', 3, 0));
    ok((await names(0, 'st'))[3] === '들썩들썩 메르피즈' && await S(() => window.T.syn.eq === window.T.d1.id), '고른 존에 장착 카드로 놓임', await names(0, 'st'));
  },
  async '드라스티아 ②: 장착 카드를 장착하고 있을 때만'() {
    await setup(0, `T.tia = mk(K.drastia, 0); T.eq = mk(K.adrasteia, 0); DU.p[0].mz[1] = T.tia; DU.p[0].hand.push(T.eq);`);
    ok((await btn('tia'))['②'] !== true, '장착 카드가 없으면 ② 꺼짐', await btn('tia'));
    await S(() => { const D = window.__duel; D.duMove(window.T.eq.id, 'st', { p: 0, face: 'up' }); window.T.eq.eq = window.T.tia.id; D.duAfter(false); });
    ok((await btn('tia'))['②'] === true, '장착 마법을 붙이면 ② 켜짐', await btn('tia'));
  },
  async '장착 카드가 된 몬스터의 지속 효과는 적용되지 않음'() {
    await setup(0, `T.dra = mk(K.drastrius, 0); T.a = mk(K.turbine, 1); T.b = mk(K.turbine, 1); DU.p[0].mz[2] = T.dra; DU.p[1].mz[1] = T.a; DU.p[1].mz[3] = T.b;`);
    ok(await S(() => window.__duel.duStat(window.T.b, 'atk')) === 2200, '터빈 제넥스 2장: 서로 +400 → 2200');
    await S(() => window.__duel.duAct('asEq', window.T.a.id)); await click(await card('dra')); await click(zone('st', 2, 1));
    ok(await S(() => window.__duel.duStat(window.T.b, 'atk')) === 1800, '1장이 장착 카드가 되면 1800');
  },
  async '지속 마법 카드로 취급하고 놓기 (웨주의 신전 · 보옥수)'() {
    await setup(0, `T.t = mk(K.temple, 0); T.m = mk(K.catsy, 0); DU.p[0].fz = T.t; DU.p[0].hand.push(T.m); DU.p[0].st[1] = mk(K.hide, 0, { face: 'down' });`);
    await S(() => { const D = window.__duel, i = D.duEffs(window.T.t).findIndex(e => /패에서 몬스터 1장을 지속 마법/.test(e.text)); D.duActivate(window.T.t.id, i); });
    await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="step"]', 0); await click(await card('m')); await click(zone('st', 3, 0));
    ok((await names(0, 'st'))[3] === '메르피 캣시' && await S(() => window.T.m.asSpell === true), '패의 몬스터가 고른 마법 & 함정 존에 지속 마법 카드로 놓임', await names(0, 'st'));
    await setup(0, `T.e = mk(K.cobalt, 0); DU.p[0].mz[1] = T.e;`);
    await S(() => window.__duel.duDestroy(window.T.e.id, 1, 'effect')); await click('[data-du="mopt"]', 0); await click(zone('st', 4, 0));
    ok((await names(0, 'st'))[4] === '보옥수 코발트 이글', '보옥수: 파괴되면 고른 존에 지속 마법 카드로', await names(0, 'st'));
  },
  async '효과 정리 파일: 「…가 존재할 / 존재하지 않을 경우」 발동 조건'() {
    await setup(0, `T.sp = mk(7950, 0); T.tb = mk(K.turbine, 0); T.sc = mk(11317, 0); DU.p[0].mz[1] = T.sp; DU.p[0].hand.push(T.tb, T.sc);`);
    ok(/조건에 맞는 카드가 존재하지 않습니다/.test((await btn('sp'))['①']), '스페어 제넥스 ①: 다른 제넥스가 없으면 꺼짐', await btn('sp'));
    ok(!/조건에 맞는 카드/.test(String((await btn('sc'))['①'])), '스칼라마리온 ①: 마법 / 함정이 없으면 이 조건에 걸리지 않음', await btn('sc'));
    await S(() => { const D = window.__duel; D.duMove(window.T.tb.id, 'mz', { p: 0, face: 'up' }); D.DU.p[0].st[2] = { id: D.DU.seq++, kid: null, own: 0, ctrl: 0, face: 'down', pos: 'atk', turn: 0 }; D.duAfter(false); });
    ok(!/조건에 맞는 카드/.test(String((await btn('sp'))['①'])), '스페어 제넥스 ①: 터빈 제넥스가 나오면 이 조건을 통과', await btn('sp'));
    ok(/존재하면 발동할 수 없습니다/.test((await btn('sc'))['①']), '스칼라마리온 ①: 세트된 카드가 있으면 꺼짐 (무슨 카드인지 몰라도)', await btn('sc'));
  },
  async '효과 정리 파일: 「…된 턴의 엔드 페이즈에」 — 자격(그 턴에 일어난 일)과 발동 시점(엔드 페이즈)'() {
    // XX－세이버 다크 소울 ①: 필드에서 묘지로 보내진 턴의 엔드 페이즈에
    await setup(0, `T.old = mk(9031, 0); T.now = mk(9031, 0); DU.p[0].gy.push(T.old); DU.p[0].mz[1] = T.now;`);
    await S(() => { const D = window.__duel; D.duSend(window.T.now.id, 'send', { by: 0 }); D.duAfter(false); });
    ok(/엔드 페이즈/.test((await btn('now'))['①']), '이번 턴에 묘지로 갔어도 메인 페이즈에는 꺼짐', await btn('now'));
    await S(() => window.__duel.duSetPhaseRaw('end'));
    ok(!/조건|페이즈에 발동/.test(String((await btn('now'))['①'])), '엔드 페이즈가 되면 이 조건을 통과', await btn('now'));
    ok(/아직 조건이 되는 일이/.test((await btn('old'))['①']), '이전부터 묘지에 있던 같은 카드는 엔드 페이즈에도 꺼짐', await btn('old'));
  },
  async '효과 정리 파일로 처리: 덱에서 조건에 맞는 카드만 (증원 · 어리석은 매장)'() {
    const k = await S(() => { const rows = [...window.__ygo.DK.byKid.values()].filter(r => r.ct === 'monster' && !/융합|싱크로|엑시즈|링크/.test((window.__duel.duTypes({ id: -1, kid: r.kid }) || []).join()));
      return { w4: rows.find(r => r.race === '전사족' && r.lv === 4).kid, w5: rows.find(r => r.race === '전사족' && r.lv === 5).kid, b2: rows.find(r => r.race === '야수족' && r.lv === 2).kid }; });
    await setup(0, `T.sp = mk(5328, 0); T.w4 = mk(${k.w4}, 0); T.w5 = mk(${k.w5}, 0); T.b2 = mk(${k.b2}, 0); T.st = mk(K.hide, 0); DU.p[0].hand.push(T.sp); DU.p[0].deck.push(T.w4, T.w5, T.b2, T.st); DU.p[0].noList = false;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    ok((await steps()).some(x => x.src === 'file' && /패에 넣기/.test(x.label)), '증원의 처리 단계가 「파일」로 만들어짐', await steps());
    await click('[data-du="stepall"]');
    const can = await S(() => { const m = window.__duel.DUI.modal, T = window.T; return { w4: m.ok(T.w4), w5: m.ok(T.w5), b2: m.ok(T.b2), st: m.ok(T.st) }; });
    ok(can.w4 && !can.w5 && !can.b2 && !can.st, '레벨 4 이하의 전사족 몬스터만 고를 수 있음', can);
    await click(`[data-du="mcard"][data-id="${await S(() => window.T.w4.id)}"]`); await click('[data-du="mdone"]');
    ok(await S(() => window.__duel.DU.p[0].hand.some(c => c.id === window.T.w4.id)), '고른 카드가 패에 들어감');
    await setup(0, `T.sp = mk(5236, 0); T.m = mk(K.catsy, 0); T.st = mk(K.hide, 0); DU.p[0].hand.push(T.sp); DU.p[0].deck.push(T.m, T.st); DU.p[0].noList = false;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="stepall"]');
    const can2 = await S(() => { const m = window.__duel.DUI.modal, T = window.T; return { m: m.ok(T.m), st: m.ok(T.st) }; });
    ok(can2.m && !can2.st, '어리석은 매장: 몬스터만 고를 수 있음', can2);
    await click(`[data-du="mcard"][data-id="${await S(() => window.T.m.id)}"]`); await click('[data-du="mdone"]');
    ok(await S(() => window.__duel.DU.p[0].gy.some(c => c.id === window.T.m.id)), '고른 몬스터가 묘지로 감');
  },
  async '효과 정리 파일로 처리: 전부 파괴 (번개 · 해피의 깃털) · 드로우 (욕망의 항아리)'() {
    await setup(0, `T.sp = mk(4343, 0); T.a = mk(K.catsy, 1); T.b = mk(K.pony, 1, { face: 'down', pos: 'def' }); T.mine = mk(K.puppy, 0); T.os = mk(K.hide, 1, { face: 'down' }); DU.p[0].hand.push(T.sp); DU.p[1].mz[0] = T.a; DU.p[1].mz[2] = T.b; DU.p[0].mz[1] = T.mine; DU.p[1].st[1] = T.os;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    ok((await steps()).length === 1 && (await steps())[0].src === 'file', '번개: 처리 단계 1개, 「파일」', await steps());
    await click('[data-du="stepall"]');
    ok(await S(() => { const D = window.__duel, g = D.DU.p[1].gy.map(c => c.id), T = window.T; return g.includes(T.a.id) && g.includes(T.b.id) && !!D.DU.p[0].mz[1] && !!D.DU.p[1].st[1]; }), '상대 몬스터(뒷면 포함)만 전부 파괴, 내 몬스터와 상대 마법 / 함정은 그대로');
    await setup(0, `T.sp = mk(4678, 0); T.a = mk(K.catsy, 1); T.s1 = mk(K.hide, 1, { face: 'down' }); T.s2 = mk(null, 1, { face: 'down' }); T.ms = mk(K.hide, 0, { face: 'down' }); DU.p[0].hand.push(T.sp); DU.p[1].mz[0] = T.a; DU.p[1].st[1] = T.s1; DU.p[1].st[3] = T.s2; DU.p[0].st[4] = T.ms;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="stepall"]');
    ok(await S(() => { const P = window.__duel.DU.p; return !P[1].st[1] && !P[1].st[3] && !!P[1].mz[0] && !!P[0].st[4]; }), '해피의 깃털: 상대 마법 / 함정(무슨 카드인지 모르는 세트 포함)만 전부 파괴');
    await setup(0, `T.sp = mk(4844, 0); DU.p[0].hand.push(T.sp); DU.p[0].deck.push(mk(K.catsy, 0), mk(K.pony, 0), mk(K.puppy, 0)); DU.p[0].noList = false;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]'); await click('[data-du="stepall"]');
    ok(await S(() => window.__duel.DU.p[0].hand.length === 2 && window.__duel.DU.p[0].deck.length === 1), '욕망의 항아리: 2장 드로우', await S(() => [window.__duel.DU.p[0].hand.length, window.__duel.DU.p[0].deck.length]));
  },
  async '효과 정리 파일로 처리: 대상을 가리키는 「그 카드」 (싸이크론 · 죽은 자의 소생)'() {
    await setup(0, `T.sp = mk(4909, 0); T.t = mk(K.hide, 1, { face: 'down' }); T.o = mk(K.hide, 1, { face: 'down' }); DU.p[0].hand.push(T.sp); DU.p[1].st[1] = T.t; DU.p[1].st[3] = T.o;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click(await card('t')); await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    ok((await steps()).length === 1, '싸이크론: 처리 단계가 겹치지 않고 1개', await steps());
    await click('[data-du="stepall"]');
    ok(await S(() => { const P = window.__duel.DU.p[1]; return !P.st[1] && !!P.st[3]; }), '대상으로 고른 카드만 파괴');
    await setup(0, `T.sp = mk(4842, 0); T.t = mk(K.catsy, 1); DU.p[0].hand.push(T.sp); DU.p[1].gy.push(T.t);`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp();
    await click('[data-du="pkpile"][data-z="gy"]'); await click(`[data-du="mcard"][data-id="${await S(() => window.T.t.id)}"]`); await click('[data-du="mdone"]');
    ok(await S(() => window.__duel.DU.chain.length === 1 && window.__duel.DU.chain[0].tg[0] === window.T.t.id), '묘지의 카드를 대상으로 고를 수 있음', await S(() => window.__duel.DUI.msgs.slice(-1)));
    await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    ok((await steps()).length === 1, '죽은 자의 소생: 처리 단계 1개', await steps());
    await click('[data-du="stepall"]'); await click('[data-du="mopt"]', 0); await zp();
    ok(await S(() => window.__duel.DU.p[0].mz.some(c => c && c.id === window.T.t.id)), '상대 묘지의 몬스터가 내 필드에 특수 소환됨');
  },
  async '효과 정리 파일의 제약: 「발동 후, 턴 종료시까지 자신은 언데드족 몬스터밖에 특수 소환할 수 없다」 (검은 각성의 엘드릭시르)'() {
    const z = await S(() => [...window.__ygo.DK.byKid.values()].filter(r => r.ct === 'monster' && r.race === '언데드족' && r.lv <= 4 && !/융합|싱크로|엑시즈|링크|의식/.test(window.__duel.duTypes({ id: -1, kid: r.kid }).join())).slice(0, 2).map(r => r.kid));
    await setup(0, `T.sp = mk(15125, 0); T.z1 = mk(${z[0]}, 0); T.z2 = mk(${z[1]}, 0); T.b = mk(K.catsy, 0); T.hb = mk(K.pony, 0); DU.p[0].hand.push(T.sp, T.z2, T.hb); DU.p[0].deck.push(T.z1, T.b); DU.p[0].noList = false;`);
    const lock = (k) => S((k) => { const D = window.__duel; return D.duLockCheck(0, 'ss', window.T[k], 'hand'); }, k);
    ok((await lock('hb')).length === 0, '발동 전에는 야수족도 특수 소환에 제한 없음');
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); await click('[data-du="pass"]'); await click('[data-du="resolve"]');
    ok((await steps()).filter(x => x.src === 'file').length >= 2, '특수 소환과 제약 적용이 모두 「파일」 단계', await steps());
    await click('[data-du="stepall"]');
    const can = await S(() => { const m = window.__duel.DUI.modal, T = window.T; return m && m.ok ? { z1: m.ok(T.z1), b: m.ok(T.b), z2: m.ok(T.z2), hb: m.ok(T.hb) } : null; });
    ok(can && can.z1 && can.z2 && !can.b && !can.hb, '패 / 덱의 언데드족 몬스터만 고를 수 있음', can);
    await click(`[data-du="mcard"][data-id="${await S(() => window.T.z1.id)}"]`); await click('[data-du="mdone"]');
    if (await S(() => !!(window.__duel.DUI.modal && window.__duel.DUI.modal.type === 'choice'))) await click('[data-du="mopt"]', 0);
    await zp();
    ok(await S(() => { const c = window.__duel.DU.p[0].mz.find(c => c && c.id === window.T.z1.id); return !!c && c.pos === 'def'; }), '고른 언데드족이 수비 표시로 특수 소환됨');
    ok(await S(() => window.__duel.DU.locks.some(k => k.lk && k.p === 0)), '제약이 구조와 함께 걸림', await S(() => window.__duel.DU.locks));
    ok(/적용 중인 제한/.test((await lock('hb')).join()), '야수족 몬스터의 특수 소환은 제한에 걸림');
    ok((await lock('z2')).length === 0, '언데드족 몬스터의 특수 소환은 걸리지 않음', await lock('z2'));
    await S(() => { const D = window.__duel; D.DU.chain = []; D.DU.res = null; D.duEndTurnRaw(); });
    ok((await lock('hb')).length === 0, '턴이 끝나면 제약이 풀림');
  },
  async '효과 정리 파일의 제약: 「이 카드를 발동하는 턴에, 자신은 몬스터를 특수 소환할 수 없다」 (전우의 맹세)'() {
    await setup(0, `T.sp = mk(10965, 0); T.m = mk(K.catsy, 0); T.o = mk(K.pony, 1); DU.p[0].hand.push(T.sp, T.m); DU.p[1].mz[1] = T.o;`);
    const pre = () => S(() => { const D = window.__duel; return D.duActCond(window.T.sp, D.duEffs(window.T.sp)[0], 0); });
    ok((await pre()).length === 0, '이번 턴에 특수 소환한 적이 없으면 발동 조건에 걸리지 않음', await pre());
    await S(() => window.__duel.duSpecial(window.T.m.id, 0, () => window.__duel.duAfter(false))); await click('[data-du="mopt"]', 0); await zp();
    ok(/이미 했습니다/.test((await pre()).join()), '이번 턴에 이미 특수 소환했으면 발동할 수 없음', await pre());
    await setup(0, `T.sp = mk(10965, 0); T.m = mk(K.catsy, 0); T.o = mk(K.pony, 1); DU.p[0].hand.push(T.sp, T.m); DU.p[1].mz[1] = T.o;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0));
    for (let k = 0; k < 4; k++) { if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]'); await zp(); }   // 함정을 패에서 발동하는 것은 테스트 편의 (경고를 넘김)
    if (await S(() => !!window.__duel.DUI.pick)) await click(await card('o'));
    for (let k = 0; k < 2; k++) { if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]'); }
    ok(await S(() => window.__duel.DU.chain.length === 1), '발동됨', await S(() => [window.__duel.DUI.modal && (window.__duel.DUI.modal.lines || window.__duel.DUI.modal.title), window.__duel.DUI.pick && window.__duel.DUI.pick.title, !!window.__duel.DUI.zpick, window.__duel.DUI.msgs.slice(-2)]));
    ok(/적용 중인 제한/.test((await S(() => window.__duel.duLockCheck(0, 'ss', window.T.m, 'hand'))).join()), '발동하는 순간부터(처리 전에도) 특수 소환 제약이 걸림');
  },
  async '효과 정리 파일의 조건: 선언 (말살의 지명자 · 엘리멘트세이버 나르) · 수치 비교 (다이너 베이스 · 인페르니티 미라지)'() {
    // 말살의 지명자: 카드명을 1개 선언하고 발동
    await setup(0, `T.sp = mk(14627, 0); DU.p[0].hand.push(T.sp); DU.p[0].deck.push(mk(K.catsy, 0)); DU.p[0].noList = false;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0));
    ok(await S(() => !!(window.__duel.DUI.modal && window.__duel.DUI.modal.type === 'search' && /카드명을 선언/.test(window.__duel.DUI.modal.title))), '발동하면 카드명을 선언하는 창이 뜸', await S(() => window.__duel.DUI.modal && window.__duel.DUI.modal.title));
    await S((kid) => window.__duel.DUI.modal.done(kid), K.catsy); await zp();
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    ok(await S((kid) => { const l = window.__duel.DU.chain[0]; return !!l && l.decl && l.decl[0].what === 'name' && l.decl[0].value === kid; }, K.catsy), '선언한 카드명이 체인에 기록됨', await S(() => window.__duel.DU.chain[0] && window.__duel.DU.chain[0].decl));
    ok(await S(() => /선언: 「메르피 캣시」/.test(window.__duel.DU.log.slice(-1)[0])), '기록에 선언 내용이 남음 (상대도 보는 정보)', await S(() => window.__duel.DU.log.slice(-1)));
    // 엘리멘트세이버 나르 ②: 속성을 1개 선언
    await setup(0, `T.n = mk(13575, 0); DU.p[0].gy.push(T.n);`);
    await S(() => window.__duel.duActivate(window.T.n.id, 1));
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    ok(await S(() => { const m = window.__duel.DUI.modal; return !!m && m.type === 'choice' && m.opts.length === 7 && /속성/.test(m.title); }), '속성 7가지 중에서 선언', await S(() => window.__duel.DUI.modal && window.__duel.DUI.modal.title));
    // 다이너 베이스 ①: 자신의 LP가 상대보다 적을 경우
    await setup(0, `T.d = mk(6836, 0); DU.p[0].hand.push(T.d);`);
    const cond = (k, i) => S(([k, i]) => { const D = window.__duel; return D.duActCond(window.T[k], D.duEffs(window.T[k])[i], 0); }, [k, i]);
    ok(/LP/.test((await cond('d', 0)).join()), 'LP가 같으면 조건을 만족하지 않음', await cond('d', 0));
    await S(() => { window.__duel.DU.p[0].lp = 3000; });
    ok((await cond('d', 0)).length === 0, '자신의 LP가 더 적으면 통과', await cond('d', 0));
    // 인페르니티 미라지: 자신의 패가 0장일 경우
    await setup(0, `T.m = mk(8788, 0); T.h = mk(K.catsy, 0); DU.p[0].mz[1] = T.m; DU.p[0].hand.push(T.h);`);
    ok(/패의 장수/.test((await cond('m', 0)).join()), '패가 1장이면 조건을 만족하지 않음', await cond('m', 0));
    await S(() => { window.__duel.DU.p[0].hand.length = 0; });
    ok(!/패의 장수/.test((await cond('m', 0)).join()), '패가 0장이면 통과', await cond('m', 0));
  },
  async '효과 정리 파일로 유발 판정: 용도(싱크로 소재로서) · 원인(전투로) · 방법 제외(드로우 이외)'() {
    const trig = () => S(() => window.__duel.DUI.trig.map(t => ({ cid: t.cid, label: t.label, src: t.src || 'core' })));
    const has = async (k) => { const id = await S((k) => window.T[k].id, k); return (await trig()).filter(t => t.cid === id); };
    // 튜닝 서포터 ②: 이 카드가 싱크로 소재로서 묘지로 보내졌을 경우
    const syn = await S(() => { const D = window.__duel; const r = [...window.__ygo.DK.byKid.values()].find(r => r.ct === 'monster' && r.lv === 3 && D.duTypes({ id: -1, kid: r.kid }).includes('싱크로') && /^튜너 ＋ 튜너 이외의 몬스터 1장 이상\s/.test(r.text || '')); return r && r.kid; });
    ok(!!syn, '레벨 3 싱크로 몬스터를 찾음', syn);
    await setup(0, `T.tu = mk(K.rassy, 0); T.sup = mk(7986, 0); T.sup2 = mk(7986, 0); T.s = mk(${syn}, 0); DU.p[0].mz[0] = T.tu; DU.p[0].mz[1] = T.sup; DU.p[0].mz[2] = T.sup2; DU.p[0].extra.push(T.s);`);
    await S(() => { const D = window.__duel; D.duSend(window.T.sup2.id, 'send', { by: 1, cause: 'effect' }); D.duAfter(); });
    ok((await has('sup2')).length === 0, '효과로 묘지로 보내진 튜닝 서포터는 유발되지 않음', await trig());
    await S(() => window.__duel.duAct('ex:synchro', window.T.s.id));
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    await click(await card('tu')); await click(await card('sup')); await click('[data-du="pkok"]');
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    await zp(); if (await S(() => !!(window.__duel.DUI.modal && window.__duel.DUI.modal.type === 'choice'))) await click('[data-du="mopt"]', 0);
    ok((await has('sup')).some(t => t.src === 'file'), '싱크로 소재로 쓰여 묘지로 간 튜닝 서포터 ②가 「유발된 효과」에 오름 (파일 판정)', await trig());
    // 거대쥐 ①: 이 카드가 전투로 파괴되어 묘지로 보내졌을 때
    await setup(0, `T.a = mk(4915, 0); T.b = mk(4915, 0); DU.p[0].mz[0] = T.a; DU.p[0].mz[1] = T.b;`);
    await S(() => { const D = window.__duel; D.duSend(window.T.a.id, 'destroy', { by: 1, cause: 'effect' }); D.duAfter(); });
    ok((await has('a')).length === 0, '효과로 파괴된 거대쥐는 유발되지 않음', await trig());
    await S(() => { const D = window.__duel; D.duSend(window.T.b.id, 'destroy', { by: 1, battle: true }); D.duAfter(); });
    ok((await has('b')).length === 1, '전투로 파괴된 거대쥐는 유발됨', await trig());
    // 아그니멀－캔들 ①: 이 카드가 드로우 이외의 방법으로 패에 넣어졌을 경우
    await setup(0, `T.a = mk(18814, 0); T.b = mk(18814, 0); DU.p[0].deck.push(T.a, T.b); DU.p[0].noList = false;`);
    await S(() => { const D = window.__duel; D.duDraw(0, 1); D.duAfter(); });
    ok((await has('a')).length === 0, '드로우로 패에 들어온 캔들은 유발되지 않음', await trig());
    await S(() => { const D = window.__duel; D.duSend(window.T.b.id, 'hand', { by: 0, cause: 'effect' }); D.duAfter(); });
    ok((await has('b')).some(t => /①/.test(t.label)), '효과로 덱에서 패에 넣은 캔들 ①은 유발됨', await trig());
  },
  async '효과 정리 파일로 대상 · 코스트 고르기 (죽은 자의 소생 · 강제 탈출 장치 · 원 포 원)'() {
    // 죽은 자의 소생: 자신 / 상대 묘지의 몬스터 1장
    await setup(0, `T.sp = mk(4842, 0); T.m = mk(K.catsy, 1); T.s = mk(K.hide, 1); T.f = mk(K.pony, 1); DU.p[0].hand.push(T.sp); DU.p[1].gy.push(T.m, T.s); DU.p[1].mz[0] = T.f;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp();
    const can = await S(() => { const D = window.__duel, pk = D.DUI.pick, T = window.T; return pk ? { m: pk.ok(D.duFind(T.m.id)), s: pk.ok(D.duFind(T.s.id)), f: pk.ok(D.duFind(T.f.id)) } : null; });
    ok(can && can.m && !can.s && !can.f, '묘지의 몬스터만 대상으로 고를 수 있음 (묘지의 마법 · 필드의 몬스터는 불가)', can);
    await click('[data-du="pkpile"][data-z="gy"]'); await click(`[data-du="mcard"][data-id="${await S(() => window.T.m.id)}"]`); await click('[data-du="mdone"]');
    ok(await S(() => { const l = window.__duel.DU.chain[0]; return !!l && l.tgSrc === 'file' && l.tg[0] === window.T.m.id; }), '대상이 파일의 구조로 정해짐');
    // 강제 탈출 장치: 필드의 몬스터 1장
    await setup(0, `T.sp = mk(5914, 0, { face: 'down', turn: -1 }); T.m = mk(K.catsy, 1); T.s = mk(K.hide, 1, { face: 'down' }); DU.p[0].st[2] = T.sp; DU.p[1].mz[0] = T.m; DU.p[1].st[0] = T.s;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0));
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    const can2 = await S(() => { const D = window.__duel, pk = D.DUI.pick, T = window.T; return pk ? { m: pk.ok(D.duFind(T.m.id)), s: pk.ok(D.duFind(T.s.id)), self: pk.ok(D.duFind(T.sp.id)) } : null; });
    ok(can2 && can2.m && !can2.s && !can2.self, '필드의 몬스터만 대상으로 고를 수 있음 (세트된 마법 / 함정 불가)', can2);
    // 원 포 원: 패에서 몬스터 1장을 묘지로 보내고 발동
    await setup(0, `T.sp = mk(8197, 0); T.m = mk(K.catsy, 0); T.s = mk(K.hide, 0); T.l1 = mk(K.rabby, 0); DU.p[0].hand.push(T.sp, T.m, T.s); DU.p[0].deck.push(T.l1); DU.p[0].noList = false;`);
    await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp();
    const can3 = await S(() => { const D = window.__duel, pk = D.DUI.pick, T = window.T; return pk ? { title: pk.title, m: pk.ok(D.duFind(T.m.id)), s: pk.ok(D.duFind(T.s.id)), self: pk.ok(D.duFind(T.sp.id)) } : null; });
    ok(can3 && /코스트/.test(can3.title) && can3.m && !can3.s && !can3.self, '코스트: 패의 몬스터만 낼 수 있음', can3);
    await click(await card('m'));
    for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]');
    ok(await S(() => { const D = window.__duel, l = D.DU.chain[0]; return !!l && l.costSrc === 'file' && D.DU.p[0].gy.some(c => c.id === window.T.m.id); }), '고른 몬스터가 코스트로 묘지로 감 (파일의 구조)', await S(() => [window.__duel.DU.chain.length, window.__duel.DUI.modal && window.__duel.DUI.modal.lines]));
    ok(await S(() => (window.__duel.DU.facts || []).some(t => t.cid === window.T.m.id && t.cause === 'cost')), '이동 기록에 원인이 「코스트」로 남음');
  },
  async '효과 정리 파일로 처리: LP (파이어 볼 · 다이안 켓) · 공격력 (돌진) · 컨트롤 (마음의 변화) · 표시 형식 (달의 서)'() {
    const play = async (tg) => { await S(() => window.__duel.duActivate(window.T.sp.id, 0)); await zp(); for (let k = 0; k < 2; k++) if (await pg.locator('[data-du="mgo"]').count()) await click('[data-du="mgo"]'); if (tg) await click(await card(tg)); await click('[data-du="pass"]'); await click('[data-du="resolve"]'); };
    await setup(0, `T.sp = mk(4350, 0); DU.p[0].hand.push(T.sp);`); await play();
    ok((await steps()).length === 1 && (await steps())[0].src === 'file', '파이어 볼: 처리 단계 1개, 「파일」', await steps());
    await click('[data-du="stepall"]');
    ok(await S(() => window.__duel.DU.p[1].lp === 7500 && window.__duel.DU.p[0].lp === 8000), '상대 LP만 500 줄어듦', await S(() => window.__duel.DU.p.map(P => P.lp)));
    await setup(0, `T.sp = mk(4348, 0); DU.p[0].hand.push(T.sp);`); await play(); await click('[data-du="stepall"]');
    ok(await S(() => window.__duel.DU.p[0].lp === 9000), '다이안 켓: 자신 LP 1000 회복');
    await setup(0, `T.sp = mk(4905, 0); T.m = mk(K.catsy, 0); T.o = mk(K.pony, 0); DU.p[0].hand.push(T.sp); DU.p[0].mz[0] = T.m; DU.p[0].mz[1] = T.o;`);
    const a0 = await S(() => window.__duel.duStat(window.T.m, 'atk')); await play('m');
    ok((await steps()).length === 1, '돌진: 처리 단계가 겹치지 않고 1개', await steps());
    await click('[data-du="stepall"]');
    ok(await S(([a0]) => window.__duel.duStat(window.T.m, 'atk') === a0 + 700 && window.__duel.duStat(window.T.o, 'atk') === window.__duel.duStat(window.T.o, 'atk'), [a0]), '대상 몬스터의 공격력만 700 오름', await S(() => window.__duel.duStat(window.T.m, 'atk')));
    await S(() => { const D = window.__duel; D.DU.chain = []; D.DU.res = null; D.duEndTurnRaw(); });
    ok(await S(([a0]) => window.__duel.duStat(window.T.m, 'atk') === a0, [a0]), '턴이 끝나면 원래 공격력으로 돌아옴');
    await setup(0, `T.sp = mk(4860, 0); T.m = mk(K.catsy, 1); DU.p[0].hand.push(T.sp); DU.p[1].mz[0] = T.m;`); await play('m');
    ok((await steps()).length === 1, '마음의 변화: 처리 단계 1개', await steps());
    await click('[data-du="stepall"]');
    ok(await S(() => window.T.m.ctrl === 0), '대상 몬스터의 컨트롤을 얻음');
    await click('[data-du="resnext"]'); await S(() => window.__duel.duSetPhaseRaw('end'));
    ok(await S(() => window.T.m.ctrl === 1), '엔드 페이즈에 원래 컨트롤러에게 돌아감');
    await setup(0, `T.sp = mk(5432, 0); T.m = mk(K.catsy, 1); DU.p[0].hand.push(T.sp); DU.p[1].mz[0] = T.m;`); await play('m'); await click('[data-du="stepall"]');
    ok(await S(() => window.T.m.face === 'down' && window.T.m.pos === 'def'), '달의 서: 대상 몬스터가 뒷면 수비 표시가 됨');
  },
  async '효과 정리 파일: 듀얼 중 1번 제한은 턴이 바뀌어도 유지'() {
    const pickKid = await S(() => { const D = window.__duel; for (const [kid, c] of Object.entries(D.fx)) { const i = c.effs.findIndex(e => e.limit && e.limit.per === 'duel' && e.kind === 'ignition' && e.zone === 'field' && !e.cost && !e.target && !(e.when || []).some(w => w.t !== 'phase')); if (i >= 0 && window.__ygo.DK.byKid.get(+kid) && window.__ygo.DK.byKid.get(+kid).ct === 'monster') return +kid; } return null; });
    ok(!!pickKid, '듀얼 중 1번인 기동 효과가 있는 몬스터를 파일에서 찾음', pickKid);
    if (!pickKid) return;
    await setup(0, `T.x = mk(${pickKid}, 0); DU.p[0].mz[2] = T.x;`);
    const idx = await S(() => { const D = window.__duel; return D.duEffs(window.T.x).findIndex(e => { const d = D.duDef(window.T.x, e); return d && d.limit && d.limit.per === 'duel'; }); });
    const state = () => S((i) => { const D = window.__duel; return D.duActCond(window.T.x, D.duEffs(window.T.x)[i], 0); }, idx);
    ok((await state()).length === 0, '처음에는 듀얼 중 1번 제한에 걸리지 않음', await state());
    await S((i) => window.__duel.duActivate(window.T.x.id, i), idx);
    for (let k = 0; k < 3 && await pg.locator('[data-du="mgo"]').count(); k++) await click('[data-du="mgo"]');
    ok(await S(() => window.__duel.DU.chain.length === 1 && Object.keys(window.__duel.DU.usedD || {}).length === 1), '발동하면 듀얼 중 사용 기록이 남음', await S(() => [window.__duel.DU.chain.length, window.__duel.DU.usedD, window.__duel.DUI.modal && window.__duel.DUI.modal.title]));
    await S(() => { const D = window.__duel; D.DU.chain = []; D.DU.res = null; D.DUI.modal = D.DUI.pick = null; });
    await S(() => { const D = window.__duel; D.duEndTurnRaw(); D.duEndTurnRaw(); });
    ok(/듀얼 중/.test((await state()).join()), '두 턴이 지나도 「이미 사용」으로 막힘', await state());
  },
};

(async () => {
  await new Promise(r => server.listen(0, r)); const port = server.address().port;
  const b = await chromium.launch(); pg = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  pg.on('pageerror', e => { if (!/tailwind/.test(e.message)) { fails++; console.log('  PAGE ERROR ' + e.message); } });
  await pg.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  await pg.goto(`http://localhost:${port}/index.html#duel`, { waitUntil: 'domcontentloaded' });
  await pg.waitForFunction(() => window.__ygo && window.__ygo.DK.byKid.size > 1000 && window.__duel && window.__duel.fx, null, { timeout: 60000 });
  const only = process.argv[2];
  for (const [name, fn] of Object.entries(tests)) {
    if (only && !name.includes(only)) continue;
    console.log(name);
    try { await fn(); } catch (e) { fails++; console.log('  FAIL (중단) ' + e.message.split('\n')[0]); }
    await pg.evaluate(() => { const U = window.__duel.DUI; U.modal = U.pick = U.zpick = U.sheet = null; });
  }
  await b.close(); server.close();
  console.log(`\n${count}개 확인 · 실패 ${fails}`);
  process.exit(fails ? 1 : 0);
})();
