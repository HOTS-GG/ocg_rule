// YGO 저지 봇 — 듀얼 보드 모듈
// 코어(index.html)와는 init(core, root)로 넘겨받는 이름만으로 연결된다.
//  - REQUIRES: 코어가 넘겨줘야 하는 이름. 하나라도 없으면 init 이 오류를 던지고, 코어는 안내문만 보여준다.
//  - 반환값: { version, render(), ... } — 코어는 render() 만 부른다.
//  - 저장 형식(localStorage 'ygo_duel_v1')이 바뀌면 SAVE_VERSION 을 올린다.
(function (global) {
const VERSION = 1;
const REQUIRES = ["$", "CH", "DK", "KIND_KO", "PHASE_KO", "cardCache", "cardName", "costSpec", "dkImg", "dkLoad", "dkType", "effectsOf", "esc", "go", "goCard", "loadCard", "norm", "postTriggers", "resolvePart", "simulate", "state", "store", "targetSpec", "validateChain", "validateOut"];
function init(core, root) {
const missing = REQUIRES.filter(k => core[k] === undefined);
if (missing.length) throw new Error('듀얼 보드: 코어에 필요한 기능이 없습니다 — ' + missing.join(', '));
const { $, CH, DK, KIND_KO, PHASE_KO, cardCache, cardName, costSpec, dkImg, dkLoad, dkType, effectsOf, esc, go, goCard, loadCard, norm, postTriggers, resolvePart, simulate, state, store, targetSpec, validateChain, validateOut } = core;
// 듀얼 보드: 처음부터 진행하는 듀얼 (실제 듀얼 기록 · 혼자 연습 · 상황 재현)
//  - 덱 리스트가 없어도 동작: 카드를 검색해 어느 존에든 놓을 수 있고, 모르는 카드는 「?」로 둔다
//  - 판정은 체인 빌더의 엔진(validateChain · simulate · postTriggers)을 그대로 쓴다
// ======================================================================
const DU_KEY = 'ygo_duel_v1';
const DU_PH = [['draw', '드로우'], ['standby', '스탠바이'], ['main1', '메인 1'], ['battle', '배틀'], ['main2', '메인 2'], ['end', '엔드']];
const DU_ZKO = { hand: '패', deck: '덱', gy: '묘지', ban: '제외', extra: '엑스트라 덱', mz: '몬스터 존', st: '마법 & 함정 존', fz: '필드 존', emz: '엑스트라 몬스터 존' };
const duP = (name) => ({ name, lp: 8000, deck: [], hand: [], gy: [], ban: [], extra: [], mz: [null, null, null, null, null], st: [null, null, null, null, null], fz: null, noList: true });
let DU = null;
const DUI = { sheet: null, pick: null, modal: null, msgs: [], undo: [], setup: null, trig: [] };
const duPN = (p) => DU.p[p].name;
const duOther = (p) => 1 - p;
const duCtrl = (p) => p === 0 ? 'me' : 'opp';

function duSave() {
  if (!DU) { store.set(DU_KEY, ''); return; }
  store.set(DU_KEY, JSON.stringify(DU));
}
function duLoadSaved() {
  try { const s = JSON.parse(store.get(DU_KEY) || 'null'); if (s && s.p && s.p.length === 2) DU = s; } catch {}
}
function duSnap() { DUI.undo.push(JSON.stringify(DU)); if (DUI.undo.length > 40) DUI.undo.shift(); }
function duUndo() { const s = DUI.undo.pop(); if (!s) return; DU = JSON.parse(s); DUI.sheet = DUI.pick = DUI.modal = null; DUI.msgs = [{ t: 'info', x: '한 단계 되돌렸습니다.' }]; duAfter(false); }

// ---------- 카드 정보 ----------
const duRow = (kid) => kid ? DK.byKid.get(kid) : null;
const duLight = new Map();
// 판정 엔진용 카드 정보: 공식 데이터(FAQ 포함)를 받아 오기 전에는 목록 데이터로 대신한다
function duM(kid) {
  if (!kid) return null;
  if (cardCache.has(kid)) return cardCache.get(kid);
  if (!duLight.has(kid)) {
    const c = duRow(kid); if (!c) return null;
    duLight.set(kid, { kid, light: true, base: { cardType: c.ct, property: c.prop, properties: c.props || [], attribute: c.attr, level: c.lv, atk: c.atk, def: c.def }, name: { ko: c.name, ja: '', en: '' }, text: { ko: c.text || '', ja: '', en: '' }, pend: { ko: '', ja: '', en: '' }, koPrints: [], faq: null, qaIds: [], qaShown: 0, qaQuery: '', pd: null });
    if (!DUI.noFetch) loadCard(kid).then(() => { if (state.view === 'duel') renderDuel(); }).catch(() => {});
  }
  return duLight.get(kid);
}
const duName = (c) => !c ? '' : c.token ? (c.name || '토큰') : c.kid ? ((duRow(c.kid) || {}).name || cardName(c.kid)) : '모르는 카드';
const duIsMon = (c) => !!c && (c.token || ((duRow(c.kid) || {}).ct === 'monster'));
const duTypes = (c) => (c && c.kid && (duRow(c.kid) || {}).types) || [];
const duIsExtra = (c) => duTypes(c).some(t => ['융합', '싱크로', '엑시즈', '링크'].includes(t));
const duIsLink = (c) => duTypes(c).includes('링크');
const duIsXyz = (c) => duTypes(c).includes('엑시즈');
const duBase = (c, k) => c.token ? (c[k + '0'] || 0) : Number((duRow(c.kid) || {})[k]) || 0;
const duStat = (c, k) => {
  const b = duBase(c, k), m = c.mod && c.mod[k];
  if (!m) return b;
  return Math.max(0, (m.tset != null ? m.tset : m.set != null ? m.set : b) + (m.d || 0) + (m.t || 0));
};
const duLv = (c) => Math.max(0, duBase(c, 'lv') + ((c.mod && c.mod.lv && (c.mod.lv.d || 0)) || 0));

// ---------- 위치 ----------
let duSeq = 1;
const duMk = (kid, own, extra) => Object.assign({ id: DU ? DU.seq++ : duSeq++, kid: kid || null, own, ctrl: own, face: 'up', pos: 'atk' }, extra || {});
// 모든 카드: { c, p(존의 주인), z, i }
function duAll() {
  const out = [];
  DU.p.forEach((P, p) => {
    for (const z of ['hand', 'deck', 'gy', 'ban', 'extra']) P[z].forEach((c, i) => out.push({ c, p, z, i }));
    for (const z of ['mz', 'st']) P[z].forEach((c, i) => { if (c) out.push({ c, p, z, i }); });
    if (P.fz) out.push({ c: P.fz, p, z: 'fz', i: 0 });
  });
  DU.emz.forEach((c, i) => { if (c) out.push({ c, p: c.ctrl, z: 'emz', i }); });
  return out;
}
const duFind = (id) => duAll().find(x => x.c.id === id) || null;
const duOnField = (z) => z === 'mz' || z === 'st' || z === 'fz' || z === 'emz';
const duField = (p) => duAll().filter(x => duOnField(x.z) && x.c.ctrl === p);
const duMons = (p) => duAll().filter(x => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl === p);
function duRemove(id) {
  const f = duFind(id); if (!f) return null;
  if (f.z === 'emz') DU.emz[f.i] = null;
  else if (f.z === 'fz') DU.p[f.p].fz = null;
  else if (f.z === 'mz' || f.z === 'st') DU.p[f.p][f.z][f.i] = null;
  else DU.p[f.p][f.z].splice(f.i, 1);
  return f;
}
const duFree = (p, z) => DU.p[p][z].findIndex(x => !x);
// 카드를 존으로 옮긴다. 필드 밖으로 나가면 상태를 초기화하고, 주인의 덱·패·묘지·제외로 간다
function duMove(id, z, opt = {}) {
  const f = duFind(id); if (!f) return false;
  const c = f.c, fromField = duOnField(f.z);
  let p = opt.p != null ? opt.p : (duOnField(z) ? c.ctrl : c.own);
  if (!duOnField(z)) p = c.own;
  let zz = z, idx = opt.i;
  if (zz === 'mz' && idx == null) {
    // 엑스트라 덱에서 나오는 몬스터는 엑스트라 몬스터 존이 비어 있으면 그쪽으로
    if (f.z === 'extra' && duIsExtra(c) && !DU.emz.some(x => x && x.ctrl === p) && DU.emz.some(x => !x) && opt.emz !== false) { zz = 'emz'; idx = DU.emz.findIndex(x => !x); }
    else { idx = duFree(p, 'mz'); if (idx < 0) { duMsg('err', `${duPN(p)}의 메인 몬스터 존에 빈 곳이 없습니다.`); return false; } }
  }
  if (zz === 'st' && idx == null) { idx = duFree(p, 'st'); if (idx < 0) { duMsg('err', `${duPN(p)}의 마법 & 함정 존에 빈 곳이 없습니다.`); return false; } }
  if (zz === 'emz' && idx == null) { idx = DU.emz.findIndex(x => !x); if (idx < 0) { duMsg('err', '엑스트라 몬스터 존에 빈 곳이 없습니다.'); return false; } }
  duRemove(id);
  if (!duOnField(zz)) {
    // 엑시즈 소재는 주인의 묘지로
    (c.mats || []).forEach(mc => { DU.p[mc.own].gy.push(Object.assign(mc, { face: 'up' })); });
    const keep = { id: c.id, kid: c.kid, own: c.own, ctrl: c.own, face: zz === 'deck' || zz === 'extra' || zz === 'hand' ? 'up' : (opt.face || 'up'), pos: 'atk' };
    if (c.token) { duLog(`「${duName(c)}」은(는) 필드를 벗어나 소멸했습니다.`); return true; }
    for (const k of Object.keys(c)) delete c[k];
    Object.assign(c, keep);
    // 융합·싱크로·엑시즈·링크 몬스터는 패·덱 대신 엑스트라 덱으로
    if ((zz === 'hand' || zz === 'deck') && duIsExtra(c)) zz = 'extra';
    if (zz === 'deck' && opt.bottom) DU.p[p].deck.push(c);
    else if (zz === 'deck') DU.p[p].deck.unshift(c);
    else DU.p[p][zz].push(c);
  } else {
    c.ctrl = p;
    if (opt.face) c.face = opt.face;
    if (opt.pos) c.pos = opt.pos;
    if (!fromField) { c.turn = DU.turnNo; delete c.eq; }
    if (zz === 'emz') DU.emz[idx] = c;
    else if (zz === 'fz') { const old = DU.p[p].fz; DU.p[p].fz = c; if (old) { DU.p[old.own].gy.push({ id: old.id, kid: old.kid, own: old.own, ctrl: old.own, face: 'up', pos: 'atk' }); duLog(`${duPN(p)}의 필드 존에 있던 「${duName(old)}」은(는) 묘지로 보내졌습니다.`); } }
    else DU.p[p][zz][idx] = c;
  }
  return true;
}
// 장착 대상이 필드를 벗어났거나 뒷면이 된 장착 카드는 룰에 의해 파괴
function duCleanup() {
  let again = true;
  while (again) {
    again = false;
    for (const x of duAll()) {
      if (!duOnField(x.z) || !x.c.eq) continue;
      const h = duFind(x.c.eq);
      if (!h || !(h.z === 'mz' || h.z === 'emz') || h.c.face === 'down') { const nm = duName(x.c); duMove(x.c.id, 'gy'); duLog(`「${nm}」: 장착 대상이 없어져 룰에 의해 파괴되었습니다.`); again = true; break; }
    }
  }
}

// ---------- 기록 · 안내 ----------
function duLog(x) { DU.log.push(`${DU.turnNo}턴 ${PHASE_KO[DU.phase] || ''} · ${x}`); if (DU.log.length > 400) DU.log.shift(); }
function duMsg(t, x) { DUI.msgs.push({ t, x }); }

// ---------- 새 듀얼 ----------
function duExpand(deck, own) {
  const out = [];
  for (const [kid, n] of Object.entries(deck || {})) for (let i = 0; i < n; i++) out.push(duMk(Number(kid), own));
  return out;
}
const duShuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function duStart(o) {
  DU = { seq: 1, p: [duP(o.n0 || '플레이어 1'), duP(o.n1 || '플레이어 2')], emz: [null, null], turn: o.first || 0, first: o.first || 0, phase: 'draw', turnNo: 1, chain: [], log: [], ns: 0, used: {}, atkd: {}, posd: {}, locks: [], ev: null, pov: 0, hide: false, prio: null, passes: 0 };
  [o.d0, o.d1].forEach((d, p) => {
    if (!d) return;
    DU.p[p].noList = false;
    DU.p[p].deck = duShuffle(duExpand(d.main, p));
    DU.p[p].extra = duExpand(d.extra, p);
    if (o.draw5) for (let i = 0; i < 5 && DU.p[p].deck.length; i++) DU.p[p].hand.push(DU.p[p].deck.shift());
  });
  if (o.draw5) [0, 1].forEach(p => { if (DU.p[p].noList) for (let i = 0; i < 5; i++) DU.p[p].hand.push(duMk(null, p)); });
  DUI.undo = []; DUI.msgs = []; DUI.sheet = DUI.pick = DUI.modal = DUI.setup = null; DUI.trig = [];
  duLog(`듀얼 시작. 선공은 ${duPN(DU.turn)}.`);
  duMsg('info', `${duPN(DU.turn)}의 선공입니다. 선공 첫 턴에는 드로우하지 않고, 배틀 페이즈도 실행할 수 없습니다.`);
  duAfter(false);
}

// ---------- 판정 엔진 연결 ----------
const duEngLoc = (x) => duOnField(x.z) ? (x.c.face === 'down' ? 'set' : 'field') : ({ gy: 'gy', ban: 'banished', hand: 'hand', deck: 'deck', extra: 'deck' }[x.z]);
// 지금 보드를 엔진의 「필드의 카드」 형식으로
function duOut() {
  const act = new Set(DU.chain.filter(l => l.isAct).map(l => l.cid));
  return duAll().filter(x => x.c.kid && x.z !== 'deck' && x.z !== 'extra' && duM(x.c.kid)).map(x => ({
    uid: x.c.id, kid: x.c.kid, ctrl: duCtrl(duOnField(x.z) ? x.c.ctrl : x.c.own), loc: act.has(x.c.id) && duOnField(x.z) ? 'set' : duEngLoc(x), fx: {}, eq: x.c.eq ? 'B' + x.c.eq : null, m: duM(x.c.kid)
  }));
}
const duLink = (l) => ({ uid: l.uid, kid: l.kid, ctrl: duCtrl(l.p), eff: l.eff, ssO: 0, segoc: !!l.segoc, setTurn: !!l.setTurn, wasSet: !!l.wasSet, lost: false, neg: null, negAuto: true,
  tg: (l.tg || []).map(id => 'B' + id), costB: (l.costB || []).map(id => 'B' + id), costK: l.costK || [], sumK: [], movK: [], eqK: [], eqH: null, zone: l.zone || null, m: duM(l.kid) });
// 체인 빌더의 상태(CH)를 잠시 보드 상태로 바꿔 엔진 함수를 부른다
function duBridge(links, out, ev, fn) {
  const sv = { turn: CH.turn, phase: CH.phase, dmg: CH.dmg, links: CH.links, out: CH.out, ev: CH.ev, trig: CH.trig, postSel: CH.postSel, _vo: CH._vo };
  try {
    CH.turn = duCtrl(DU.turn); CH.phase = DU.phase; CH.dmg = !!DU.battle && DU.battle.step === 'dmg';
    CH.links = links; CH.out = out; CH.trig = []; CH.postSel = {};
    CH.ev = Object.assign({ type: 'none', sub: 'normal', ctrl: 'opp', kid: null }, ev || {}); if (CH.ev.kid) CH.ev.m = duM(CH.ev.kid);
    return fn();
  } catch (e) { console.error(e); return null; } finally { Object.assign(CH, sv); }
}
function duJudge(extra) {
  const links = DU.chain.concat(extra ? [extra] : []).map(duLink);
  const out = DU.base || duOut();
  return duBridge(links, out, DU.ev, () => { const vo = validateOut(); CH._vo = vo; const v = validateChain(vo); const sim = simulate(v); return { v, sim, links }; });
}
// 보드에서 일어난 일(소환·파괴·묘지로 등)로 유발되는 효과를 찾아 우선권 순서로 정리
function duEv(type, c, x) { if (!c || !c.kid) return; (DUI.evq = DUI.evq || []).push(Object.assign({ type, cid: c.id }, x || {})); }
function duTrigScan(phaseOnly) {
  const evq = DUI.evq || []; DUI.evq = [];
  if (!evq.length && !phaseOnly) return;
  const out = duOut();
  const board = new Map(out.map(o => ['B' + o.uid, { id: 'B' + o.uid, m: o.m, kid: o.kid, ctrl: o.ctrl, loc: o.loc, out: o }]));
  const events = evq.map(e => { const b = board.get('B' + e.cid); return b ? Object.assign({ id: b.id, b, pos: 1, i: 0 }, e) : null; }).filter(Boolean);
  const sim = Object.assign([], { events, board, total: 1 });
  const post = duBridge([], out, phaseOnly ? { type: 'phase' } : null, () => postTriggers(sim)) || [];
  const used = new Set(DU.chain.map(l => l.cid + ':' + l.eff));
  for (const t of post) {
    const cid = Number(String(t.b.id).slice(1)), f = duFind(cid); if (!f) continue;
    if (DUI.trig.some(x => x.cid === cid && x.eff === t.eff) || used.has(cid + ':' + t.eff)) continue;
    const p = duOnField(f.z) ? f.c.ctrl : f.c.own;
    DUI.trig.push({ cid, eff: t.eff, p, opt: !!t.opt, missed: !!t.missed, respond: !!t.respond, reason: t.reason || '', label: t.e.label, text: t.e.text });
  }
  // 턴 플레이어 강제 → 비턴 플레이어 강제 → 턴 플레이어 임의 → 비턴 플레이어 임의
  const g = (t) => (t.respond ? 4 : (t.opt ? 2 : 0) + (t.p === DU.turn ? 0 : 1));
  DUI.trig.sort((a, b) => g(a) - g(b));
  DUI.trig.forEach(t => { t.g = g(t); });
}

// ---------- 룰 점검 ----------
const duMain = () => DU.phase === 'main1' || DU.phase === 'main2';
const duLockHit = (p, re) => DU.locks.filter(k => k.p === p && re.test(k.text));
function duCheckSummon(c, p, kind) {
  const r = { err: [], warn: [] }, row = duRow(c.kid) || {};
  if (kind === 'ns' || kind === 'mset') {
    if (p !== DU.turn) r.err.push('일반 소환 / 세트는 자신의 턴에만 할 수 있습니다.');
    if (!duMain()) r.err.push('일반 소환 / 세트는 메인 페이즈에만 할 수 있습니다.');
    if (DU.chain.length) r.err.push('체인 처리 중에는 일반 소환할 수 없습니다.');
    if (DU.ns >= 1) r.err.push('이번 턴에는 이미 일반 소환 / 세트를 했습니다 (1턴에 1번). 추가 일반 소환 효과가 적용 중이라면 그대로 진행하세요.');
    if (/통상 소환할 수 없다|일반 소환 \/ 세트할 수 없다|일반 소환\/세트할 수 없다/.test(row.text || '') || duIsExtra(c)) r.err.push('이 몬스터는 일반 소환 / 세트할 수 없습니다 (특수 소환 몬스터).');
    for (const k of duLockHit(p, /일반 소환/)) r.warn.push('적용 중인 제한: ' + k.text);
  } else {
    for (const k of duLockHit(p, /특수 소환/)) r.warn.push('적용 중인 제한: ' + k.text);
    if (/특수 소환할 수 없다/.test(row.text || '') && !/으로만 특수 소환|로만 특수 소환|이외로는 특수 소환|경우에만 특수 소환/.test(row.text || '')) r.warn.push('이 카드에는 특수 소환에 관한 제한이 적혀 있습니다. 텍스트를 확인하세요.');
  }
  return r;
}
const duTributes = (c) => { const lv = duLv(c); return lv >= 7 ? 2 : lv >= 5 ? 1 : 0; };

// ---------- 행동 ----------
function duAfter(scan) {
  if (!DU) { renderDuel(); return; }
  duCleanup();
  if (scan !== false) duTrigScan(false);
  duSave();
  if (state.view === 'duel') renderDuel();
}
function duSummon(id, kind, opt = {}) {
  const f = duFind(id); if (!f) return;
  const c = f.c, p = opt.p != null ? opt.p : (duOnField(f.z) ? c.ctrl : c.own);
  const chk = duCheckSummon(c, p, kind);
  const go = () => {
    duSnap();
    const need = (kind === 'ns' || kind === 'mset') && !opt.noTrib ? duTributes(c) : 0;
    const fin = (tribs) => {
      (tribs || []).forEach(tid => { const t = duFind(tid); if (t) { const nm = duName(t.c); duEv('release', t.c, { fromField: true, by: duCtrl(p) }); duMove(tid, 'gy'); duEv('gy', t.c, { fromField: true }); duLog(`${duPN(p)}: 「${nm}」을(를) 릴리스.`); } });
      const down = kind === 'mset';
      if (!duMove(id, 'mz', { p, face: down ? 'down' : 'up', pos: down || opt.pos === 'def' ? 'def' : 'atk' })) { duAfter(false); return; }
      if (duIsLink(c)) c.pos = 'atk';
      if (kind === 'ns' || kind === 'mset') DU.ns++;
      c.sum = kind; c.sumTurn = DU.turnNo;
      const ko = { ns: '일반 소환', mset: '세트', ss: '특수 소환', flip: '반전 소환' }[kind];
      duLog(`${duPN(p)}: 「${down ? '몬스터' : duName(c)}」을(를) ${ko}${need ? ' (어드밴스 소환)' : ''}.`);
      if (!down) {
        const as = kind === 'ss' && f.z === 'extra' ? duTypes(c).find(t => ['융합', '싱크로', '엑시즈', '링크'].includes(t)) : null;
        duEv('summon', c, { sub: kind === 'ns' ? 'normal' : kind === 'flip' ? 'flip' : 'special', as, by: duCtrl(p) });
        DU.ev = { type: 'summoned', sub: kind === 'ns' ? 'normal' : kind === 'flip' ? 'flip' : 'special', ctrl: duCtrl(p), kid: c.kid };
        duMsg('info', `「${duName(c)}」의 ${ko}에 성공했습니다. 소환에 성공했을 때 발동하는 효과와 스펠 스피드 2 이상의 효과를 발동할 수 있습니다. 턴 플레이어부터 우선권을 가집니다.`);
      }
      DU.prio = DU.turn; DU.passes = 0;
      duAfter();
    };
    if (need) {
      const have = duMons(p).length;
      if (have < need) { duMsg('err', `레벨 ${duLv(c)} 몬스터의 일반 소환에는 릴리스가 ${need}장 필요합니다. (릴리스 없이 내는 효과라면 「릴리스 없이」를 고르세요)`); DUI.undo.pop(); duAfter(false); return; }
      DUI.pick = { title: `릴리스할 몬스터 ${need}장을 고르세요 (레벨 ${duLv(c)})`, max: need, min: need, sel: [], ok: (x) => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl === p, done: fin };
      renderDuel();
    } else fin([]);
  };
  duConfirm(chk, go);
}
// 점검 결과에 오류가 있으면 확인을 받고, 없으면 바로 실행
function duConfirm(chk, go) {
  chk.warn.forEach(w => duMsg('warn', w));
  if (chk.err.length) { DUI.modal = { type: 'confirm', title: '룰에 맞지 않는 행동입니다', lines: chk.err, go }; renderDuel(); }
  else go();
}
const DU_MOVE_KO = { gy: '묘지로 보냄', ban: '제외', hand: '패로 되돌림', deck: '덱으로 되돌림', extra: '엑스트라 덱으로 되돌림' };
// 카드를 필드 밖으로 (how: destroy / release / discard / send / banish / hand / deck)
function duSend(id, how, opt = {}) {
  const f = duFind(id); if (!f) return;
  const c = f.c, nm = c.face === 'down' && duOnField(f.z) ? duName(c) : duName(c), fromField = duOnField(f.z);
  const z = how === 'banish' ? 'ban' : how === 'hand' ? 'hand' : how === 'deck' || how === 'deckB' ? 'deck' : how === 'extra' ? 'extra' : 'gy';
  const by = opt.by != null ? duCtrl(opt.by) : undefined;
  const ko = { destroy: '파괴', release: '릴리스', discard: '버림', send: '묘지로 보냄', banish: '제외', hand: '패로', deck: '덱으로', deckB: '덱 맨 아래로', extra: '엑스트라 덱으로' }[how];
  const ctrlWas = c.ctrl;
  if (!duMove(id, z, { bottom: how === 'deckB', face: opt.face })) return;
  duLog(`「${nm}」: ${DU_ZKO[f.z]} → ${ko}.`);
  if (how === 'destroy') duEv('destroy', c, { fromField, by, battle: !!opt.battle });
  if (how === 'release') duEv('release', c, { fromField, by });
  if (how === 'discard') duEv('discard', c, { fromField: false, by });
  if (z === 'gy') duEv('gy', c, { fromField, by });
  if (z === 'ban') duEv('banish', c, { fromField, by });
  if (z === 'hand') duEv(f.z === 'deck' ? 'search' : 'hand', c, { fromField, by });
  if (z === 'deck' || z === 'extra') duEv('deck', c, { fromField, by });
  if (fromField && !DU.chain.length && !DU.res) DU.ev = null;
  return ctrlWas;
}
function duDraw(p, n = 1) {
  const P = DU.p[p], got = [];
  for (let i = 0; i < n; i++) {
    if (P.noList) { const c = duMk(null, p); P.hand.push(c); got.push(c); }
    else if (P.deck.length) { const c = P.deck.shift(); P.hand.push(c); got.push(c); }
    else { duMsg('err', `${duPN(p)}의 덱에 카드가 없어 드로우할 수 없습니다. 드로우해야 할 때 드로우하지 못하면 패배합니다.`); break; }
  }
  if (got.length) duLog(`${duPN(p)}: ${got.length}장 드로우.`);
  return got;
}
function duLP(p, d, why) {
  const P = DU.p[p]; P.lp = Math.max(0, P.lp + d);
  duLog(`${duPN(p)}: LP ${d >= 0 ? '+' : ''}${d}${why ? ' (' + why + ')' : ''} → ${P.lp}.`);
  if (P.lp === 0) duMsg('err', `${duPN(p)}의 LP가 0이 되었습니다. ${duPN(duOther(p))}의 승리입니다.`);
}
function duSetPhase(ph) {
  if (DU.chain.length || DU.res) { duMsg('err', '체인 처리가 끝나야 페이즈를 넘길 수 있습니다.'); duAfter(false); return; }
  const idx = (x) => DU_PH.findIndex(a => a[0] === x);
  if (idx(ph) < idx(DU.phase)) { duMsg('err', '이미 지난 페이즈로는 돌아갈 수 없습니다. 실수였다면 「되돌리기」를 쓰세요.'); duAfter(false); return; }
  if (ph === 'battle' && DU.turnNo === 1) { duMsg('err', '선공 첫 턴에는 배틀 페이즈를 실행할 수 없습니다.'); duAfter(false); return; }
  if (ph === 'main2' && DU.phase !== 'battle') { duMsg('err', '메인 페이즈 2는 배틀 페이즈를 실행한 턴에만 있습니다.'); duAfter(false); return; }
  duSnap();
  DU.phase = ph; DU.battle = null; DU.ev = { type: 'phase' }; DU.prio = DU.turn; DU.passes = 0; DUI.trig = [];
  duLog(`${PHASE_KO[ph]} 시작.`);
  if (ph === 'draw') {
    if (DU.turnNo === 1) duMsg('info', '선공 첫 턴에는 드로우 페이즈의 일반 드로우를 하지 않습니다.');
    else duDraw(DU.turn, 1);
  }
  if (ph === 'end') { const n = DU.p[DU.turn].hand.length; if (n > 6) duMsg('warn', `엔드 페이즈: ${duPN(DU.turn)}의 패가 ${n}장입니다. 턴을 끝낼 때 6장이 되도록 ${n - 6}장을 버려야 합니다.`); }
  duTrigScan(true);
  duAfter(false);
}
function duEndTurn() {
  if (DU.chain.length || DU.res) { duMsg('err', '체인 처리가 끝나야 턴을 넘길 수 있습니다.'); duAfter(false); return; }
  const n = DU.p[DU.turn].hand.length;
  if (n > 6) duMsg('warn', `${duPN(DU.turn)}의 패가 ${n}장입니다. 6장이 되도록 버린 뒤에 턴을 넘기는 것이 맞습니다.`);
  duSnap();
  // 「턴 종료시까지」 적용되던 수치·제한을 되돌린다
  for (const x of duAll()) { const m = x.c.mod; if (m) for (const k of Object.keys(m)) { m[k].t = 0; delete m[k].tset; } }
  DU.locks = DU.locks.filter(k => k.until === 'duel' || (k.until === 'next' && k.turn === DU.turnNo));
  DU.turn = duOther(DU.turn); DU.turnNo++; DU.ns = 0; DU.used = {}; DU.atkd = {}; DU.posd = {}; DU.battle = null; DU.ev = null; DUI.trig = [];
  duLog(`──── ${DU.turnNo}턴: ${duPN(DU.turn)}의 턴 ────`);
  DU.phase = 'draw'; DUI.undo.push(DUI.undo.pop());
  duLog('드로우 페이즈 시작.');
  duDraw(DU.turn, 1);
  DU.ev = { type: 'phase' }; DU.prio = DU.turn; DU.passes = 0;
  duTrigScan(true);
  duAfter(false);
}

// ---------- 전투 ----------
function duAttack(id) {
  const f = duFind(id); if (!f) return;
  const a = f.c, p = a.ctrl, chk = { err: [], warn: [] };
  if (p !== DU.turn) chk.err.push('공격은 자신의 턴에만 할 수 있습니다.');
  if (DU.phase !== 'battle') chk.err.push('공격은 배틀 페이즈에만 할 수 있습니다.');
  if (a.face === 'down' || a.pos !== 'atk') chk.err.push('앞면 공격 표시 몬스터만 공격할 수 있습니다.');
  if (DU.atkd[a.id]) chk.err.push('이 몬스터는 이번 턴에 이미 공격했습니다. 여러 번 공격할 수 있는 효과가 적용 중이라면 그대로 진행하세요.');
  if (DU.chain.length) chk.err.push('체인 처리 중에는 공격 선언을 할 수 없습니다.');
  for (const k of duLockHit(p, /공격/)) chk.warn.push('적용 중인 제한: ' + k.text);
  duConfirm(chk, () => {
    const opp = duMons(duOther(p));
    const decl = (tid) => {
      duSnap();
      const t = tid ? duFind(tid) : null;
      DU.atkd[a.id] = (DU.atkd[a.id] || 0) + 1;
      DU.battle = { a: a.id, d: t ? t.c.id : null, step: 'decl' };
      DU.ev = { type: 'attack', ctrl: duCtrl(p), kid: a.kid };
      duEv('attackDecl', a, { by: duCtrl(p), direct: !t });
      duLog(`${duPN(p)}: 「${duName(a)}」(으)로 ${t ? '「' + (t.c.face === 'down' ? '뒷면 몬스터' : duName(t.c)) + '」을(를)' : '직접'} 공격 선언.`);
      duMsg('info', '공격 선언시입니다. 공격 선언에 대응하는 카드·효과가 있으면 지금 발동합니다. 없으면 「데미지 계산」으로 진행하세요.');
      DU.prio = DU.turn; DU.passes = 0;
      duAfter();
    };
    if (!opp.length) { decl(null); return; }
    DUI.pick = { title: '공격 대상을 고르세요', max: 1, min: 1, sel: [], ok: (x) => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl !== p, done: (ids) => decl(ids[0]), extra: { label: '직접 공격 (효과로 가능할 때)', go: () => { duMsg('warn', '상대 필드에 몬스터가 있으면 직접 공격할 수 없습니다. 직접 공격할 수 있는 효과가 적용 중일 때만 맞는 행동입니다.'); decl(null); } } };
    renderDuel();
  });
}
function duBattleCalc() {
  const b = DU.battle; if (!b) return;
  const fa = duFind(b.a), fd = b.d ? duFind(b.d) : null;
  if (!fa || !duOnField(fa.z)) { duMsg('info', '공격 몬스터가 필드에 없어 전투가 실행되지 않습니다.'); DU.battle = null; duAfter(false); return; }
  if (b.d && (!fd || !duOnField(fd.z))) { duMsg('warn', '공격 대상이 필드에서 사라졌습니다. 공격 대상을 다시 고르거나(되감기) 공격을 그만둘 수 있습니다.'); DU.battle = null; duAfter(false); return; }
  duSnap();
  const a = fa.c, pa = a.ctrl, pd = duOther(pa), A = duStat(a, 'atk');
  if (!fd) { duLP(pd, -A, '직접 공격'); duEv('battleDmg', a, { by: duCtrl(pa) }); }
  else {
    const d = fd.c;
    if (d.face === 'down') { d.face = 'up'; duLog(`「${duName(d)}」이(가) 공격받아 앞면이 되었습니다 (리버스).`); duEv('summon', d, { sub: 'flip', flipOnly: true }); }
    if (d.pos === 'atk') {
      const D = duStat(d, 'atk');
      if (A > D) { duLP(pd, -(A - D), '전투 데미지'); duSend(d.id, 'destroy', { battle: true, by: pa }); duEv('battleWin', a, {}); }
      else if (A < D) { duLP(pa, -(D - A), '전투 데미지'); duSend(a.id, 'destroy', { battle: true, by: pd }); duEv('battleWin', d, {}); }
      else if (A === 0) duLog('공격력 0끼리의 전투: 어느 쪽도 파괴되지 않습니다.');
      else { duSend(a.id, 'destroy', { battle: true, by: pd }); duSend(d.id, 'destroy', { battle: true, by: pa }); }
      duMsg('info', `전투 결과: 「${duName(a)}」 공격력 ${A} vs 「${duName(d)}」 공격력 ${D}. 「전투로는 파괴되지 않는다」 같은 효과가 있다면 되돌리기 후 직접 처리하세요.`);
    } else {
      const D = duStat(d, 'def');
      if (A > D) { duSend(d.id, 'destroy', { battle: true, by: pa }); duEv('battleWin', a, {}); }
      else if (A < D) duLP(pa, -(D - A), '전투 데미지');
      duMsg('info', `전투 결과: 「${duName(a)}」 공격력 ${A} vs 「${duName(d)}」 수비력 ${D}. 수비 표시 몬스터와의 전투에서는 관통 효과가 없으면 상대에게 데미지가 없습니다.`);
    }
  }
  DU.battle = null; DU.ev = { type: 'battle' };
  duAfter();
}

// ---------- 효과 발동 · 체인 ----------
const duEffs = (c) => { const m = c && c.kid ? duM(c.kid) : null; return m ? effectsOf(m) : []; };
// 1턴에 1번 제한: 명칭 턴 1(H) / 카드의 발동 턴 1(A) / 개체 턴 1(S)
function duOptKey(c, e) {
  const m = duM(c.kid), full = (m.text.ko || '') + ' ' + (m.pend.ko || ''), name = duName(c), num = e.num || (e.isAct ? '발동' : 'M');
  if (e.isAct && /이 카드명의 카드는 1턴에 1장밖에 발동할 수 없다/.test(full)) return 'A:' + name;
  const hm = [...full.matchAll(/이 카드명의 ([①-⑳]+)의 효과는(?: 각각)? 1턴에 1번/g)].find(x => x[1].includes(num));
  if (hm) return /각각/.test(hm[0]) || hm[1].length === 1 ? `H:${name}:${num}` : `H:${name}:${hm[1]}`;
  if (/이 카드명의 효과는 1턴에 1번/.test(full)) return `H:${name}:*`;
  if (/1턴에 1번/.test(e.text)) return `S:${c.id}:${num}`;
  return null;
}
function duActivate(id, effIdx, opt = {}) {
  const f = duFind(id); if (!f) return;
  const c = f.c, p = duOnField(f.z) ? c.ctrl : c.own, effs = duEffs(c), e = effs[effIdx];
  if (!e) { duMsg('err', `「${duName(c)}」에는 발동하는 효과가 없습니다.`); duAfter(false); return; }
  const row = duRow(c.kid) || {}, isST = row.ct !== 'monster';
  const chk = { err: [], warn: [] };
  if (DU.res) chk.err.push('체인을 처리하는 중에는 새 효과를 발동할 수 없습니다. 처리가 끝난 뒤에 발동하세요.');
  if (e.isAct && f.z === 'hand') {
    const fieldSp = row.prop === 'field';
    if (!fieldSp && duFree(p, 'st') < 0) chk.err.push('마법 & 함정 존에 빈 곳이 없어 패에서 발동할 수 없습니다.');
    if (row.ct === 'trap') chk.err.push('함정 카드는 패에서 바로 발동할 수 없습니다. 세트한 다음 턴부터 발동합니다. (패에서 발동할 수 있는 효과가 적용 중이라면 그대로 진행하세요)');
    if (row.ct === 'spell' && row.prop === 'quickplay' && p !== DU.turn) chk.err.push('속공 마법은 상대 턴에는 패에서 발동할 수 없습니다. 세트해 두어야 합니다.');
  }
  const key = duOptKey(c, e);
  if (key && DU.used[key]) chk.err.push(key[0] === 'S' ? '이 효과는 1턴에 1번만 쓸 수 있고, 이번 턴에 이미 사용했습니다.' : `「${duName(c)}」의 이 효과는 같은 이름의 카드 전체에서 1턴에 1번만 쓸 수 있고, 이번 턴에 이미 사용했습니다.`);
  for (const k of duLockHit(p, /발동할 수 없/)) chk.warn.push('적용 중인 제한: ' + k.text);
  const l = { uid: DU.seq++, cid: c.id, kid: c.kid, p, eff: effIdx, isAct: !!e.isAct, tg: [], costB: [], costK: [], zone: { hand: 'hand', gy: 'gy', ban: 'banished' }[f.z] || 'field',
    wasSet: duOnField(f.z) && c.face === 'down', setTurn: duOnField(f.z) && c.face === 'down' && c.turn === DU.turnNo, segoc: !!opt.segoc, label: e.label, name: duName(c) };
  const cost = costSpec(e), spec = targetSpec(e);
  const costNote = [];
  const commit = () => {
    const j = duJudge(l), r = j && j.v ? j.v[j.v.length - 1] : null;
    // 엔진 메시지 중 체인 탭 화면을 가리키는 문장은 보드에 맞게 고친다. 유발 목록에서 올린 효과는 타이밍이 이미 확인된 것.
    const fix = (a) => a.filter(x => !(opt.trig && /공격 선언시에 발동하는 효과입니다|체인 0의 상황에서 유발/.test(x))).map(x => x.replace(/\s*위(?:의)? 「체인 0 · 상황」[^.]*\./g, '').replace('아래 「동시 유발 정리」 순서대로', '「유발된 효과」에 표시된 순서대로').replace(/\s*상단의 「[^」]*」을 켜세요\./, '').replace(/\s*상단에서 페이즈를 바꾸세요\./, '').trim()).filter(Boolean);
    const chk2 = { err: chk.err.concat(fix(r ? r.err : [])), warn: chk.warn.concat(fix(r ? r.warn : [])) };
    duConfirm(chk2, () => {
      duSnap();
      if (!DU.chain.length || !DU.baseDirty) DU.base = duOut();
      // 발동: 패의 마법·함정은 존에 놓고, 세트된 카드는 앞면으로
      if (e.isAct && f.z === 'hand') duMove(c.id, row.prop === 'field' ? 'fz' : 'st', { p, face: 'up' });
      else if (duOnField(f.z) && c.face === 'down' && isST) c.face = 'up';
      // 코스트는 발동할 때 지불
      if (cost) {
        if (cost.type === 'lp') { const n = /절반/.test(cost.text || '') ? Math.floor(DU.p[p].lp / 2) : Number(String(cost.text || '').replace(/[^\d]/g, '')) || 0; if (n) duLP(p, -n, '코스트'); }
        else if (cost.type === 'detach') {
          const host = (c.mats && c.mats.length) ? c : (duMons(p).map(x => x.c).find(x => (x.mats || []).length) || c);
          for (let i = 0; i < (cost.n || 1); i++) { const mc = (host.mats || []).pop(); if (!mc) { duMsg('warn', '제거할 엑시즈 소재가 부족합니다.'); break; } DU.p[mc.own].gy.push(mc); duLog(`「${duName(host)}」의 엑시즈 소재 「${duName(mc)}」을(를) 제거.`); duEv('gy', mc, { fromField: false }); }
        } else if (cost.self) { duSend(c.id, { banish: 'banish', discard: 'discard', release: 'release', deck: 'deck', gy: 'send' }[cost.type] || 'send', { by: p }); DU.baseDirty = true; }
        l.costB.forEach(cid => { duSend(cid, { banish: 'banish', discard: 'discard', release: 'release', deck: 'deck', gy: 'send' }[cost.type] || 'send', { by: p }); DU.baseDirty = true; });
      }
      if (key) DU.used[key] = true;
      DU.chain.push(l);
      DUI.trig = DUI.trig.filter(t => !(t.cid === c.id && t.eff === effIdx));
      duLog(`체인 ${DU.chain.length} · ${duPN(p)}: 「${l.name}」 ${e.label} 발동${l.tg.length ? ' (대상: ' + l.tg.map(t => { const x = duFind(t); return x ? '「' + duName(x.c) + '」' : '?'; }).join(' · ') + ')' : ''}.`);
      duEv('activate', c, { by: duCtrl(p) });
      if (r) fix(r.info).forEach(x => duMsg('info', x));
      DU.prio = duOther(p); DU.passes = 0;
      duMsg('info', `체인 ${DU.chain.length}: 「${l.name}」 ${e.label}. 우선권이 ${duPN(DU.prio)}에게 넘어갑니다. 대응할 카드를 발동하거나 「패스」를 누르세요.`);
      DUI.evq = (DUI.evq || []).filter(x => x.type !== 'activate');
      duAfter(false);
    });
  };
  const pickTargets = () => {
    if (!spec || !spec.targeting) { commit(); return; }
    const zok = (x) => spec.zones.some(z => z === 'field' ? duOnField(x.z) : z === 'gy' ? x.z === 'gy' : x.z === 'ban');
    const ok = (x) => x.c.id !== c.id || !/이 카드 이외|다른/.test(e.text) ? (zok(x) && x.c.kid
      && (spec.cat === 'any' || (spec.cat === 'mon') === duIsMon(x.c))
      && (spec.whose === 'both' || (spec.whose === 'self') === ((duOnField(x.z) ? x.c.ctrl : x.c.own) === p))
      && (!spec.faceup || x.c.face !== 'down')) : false;
    if (!duAll().some(ok)) { chk.err.push('대상으로 할 수 있는 카드가 없습니다.'); commit(); return; }
    DUI.pick = { title: `「${duName(c)}」 ${e.label}: 대상을 고르세요${spec.max > 1 ? ' (' + spec.max + '장까지)' : ''}`, max: spec.max, min: 1, sel: [], ok, piles: spec.zones.filter(z => z !== 'field'), done: (ids) => { l.tg = ids; commit(); } };
    renderDuel();
  };
  const pickCost = () => {
    if (!cost || cost.self || ['lp', 'detach', 'reveal'].includes(cost.type) || !cost.n) { pickTargets(); return; }
    const z = { field: 'field', '묘지': 'gy', '패': 'hand', '제외': 'ban' }[cost.zone];
    const ko = { banish: '제외', discard: '버리기', release: '릴리스', deck: '덱으로 되돌리기', gy: '묘지로 보내기' }[cost.type];
    if (!z) {
      // 덱 · 엑스트라 덱에서 내는 코스트
      const zone = cost.zone === '엑스트라 덱' ? 'extra' : 'deck';
      DUI.modal = { type: 'pile', title: `코스트: ${cost.zone}에서 ${cost.n}장 ${ko}`, p, zones: [zone], n: cost.n, sel: [], done: (ids) => { ids.forEach(cid => duSend(cid, cost.type === 'banish' ? 'banish' : 'send', { by: p })); pickTargets(); } };
      renderDuel(); return;
    }
    const ok = (x) => x.c.id !== c.id && (z === 'field' ? duOnField(x.z) && x.c.ctrl === p : x.z === z && x.c.own === p);
    if (duAll().filter(ok).length < cost.n) { chk.err.push(`코스트로 ${ko}할 카드가 부족합니다 (${cost.zone} ${cost.n}장).`); pickTargets(); return; }
    DUI.pick = { title: `코스트: ${cost.zone === 'field' ? '필드' : cost.zone}의 카드 ${cost.n}장 ${ko}`, max: cost.n, min: cost.n, sel: [], ok, piles: z === 'field' || z === 'hand' ? [] : [z], done: (ids) => { l.costB = ids; pickTargets(); } };
    renderDuel();
  };
  // 발동 자체가 룰에 맞지 않으면 코스트·대상을 고르기 전에 먼저 알린다
  if (chk.err.length) duConfirm({ err: chk.err.splice(0), warn: chk.warn.splice(0) }, pickCost); else pickCost();
}
function duPass() {
  if (!DU.chain.length) return;
  DU.passes = (DU.passes || 0) + 1;
  duLog(`${duPN(DU.prio)}: 패스.`);
  if (DU.passes >= 2) { duResolveStart(); return; }
  DU.prio = duOther(DU.prio);
  duAfter(false);
}
const DU_S_KO = { ok: '처리', invalid: '발동할 수 없음', fizzle: '불발', gone: '적용되지 않음', negAct: '발동 무효', negEff: '효과 무효', negApply: '효과 무효', negCont: '효과 무효' };
function duResolveStart() {
  duSnap();
  const j = duJudge(null);
  const st = DU.chain.map((l, k) => {
    const S = j && j.sim && j.sim[k] ? j.sim[k] : { s: 'ok', notes: [] };
    const moves = (j && j.sim && j.sim.events ? j.sim.events : []).filter(ev => ev.i === k && !ev.cost && ev.b).map(ev => {
      const bid = String(ev.b.id), cid = bid[0] === 'B' ? Number(bid.slice(1)) : (ev.b.link ? (DU.chain.find(x => x.uid === ev.b.link.uid) || {}).cid : (bid[0] === 'L' ? (DU.chain.find(x => 'L' + x.uid === bid) || {}).cid : null));
      return cid ? { cid, type: ev.type, to: ev.b.loc } : null;
    }).filter(Boolean);
    return { s: S.s, notes: (S.notes || []).slice(), moves };
  });
  DU.res = { i: DU.chain.length - 1, st, done: {} };
  duLog(`체인 처리 시작 (체인 ${DU.chain.length}부터 역순).`);
  DUI.steps = null;
  duAfter(false);
}
function duResNext() {
  const R = DU.res; if (!R) return;
  duSnap();
  const l = DU.chain[R.i];
  duLog(`체인 ${R.i + 1} 「${l.name}」 ${l.label}: ${DU_S_KO[R.st[R.i].s] || '처리'} 완료.`);
  R.i--; DUI.steps = null;
  if (R.i < 0) {
    // 일반 · 속공 · 의식 마법, 일반 · 카운터 함정은 처리 뒤 묘지로
    for (const k of DU.chain) {
      if (!k.isAct) continue;
      const f = duFind(k.cid); if (!f || !duOnField(f.z)) continue;
      const row = duRow(k.kid) || {}, stay = (row.ct === 'spell' && ['continuous', 'field', 'equip'].includes(row.prop)) || (row.ct === 'trap' && row.prop === 'continuous');
      if (!stay && !f.c.eq && !f.c.keep) duSend(k.cid, 'send');
    }
    DU.chain = []; DU.res = null; DU.base = null; DU.baseDirty = false; DU.ev = null; DU.prio = DU.turn; DU.passes = 0;
    duLog('체인 처리 끝.');
    duMsg('info', '체인 처리가 끝났습니다. 처리 중에 일어난 일로 유발된 효과가 있으면 아래 「유발된 효과」에 우선권 순서대로 표시됩니다.');
    duAfter();
    return;
  }
  duAfter(false);
}

// ---------- 효과 처리 제안 ----------
// 엔진이 계산한 이동 + 텍스트에서 읽은 처리(드로우 · 데미지 · 공수 변동 · 서치 · 특수 소환 등)를 단계로 만든다
function duSteps() {
  const R = DU.res; if (!R) return [];
  if (DUI.steps && DUI.steps.i === R.i) return DUI.steps.list;
  const l = DU.chain[R.i], S = R.st[R.i], f = duFind(l.cid), c = f ? f.c : null, p = l.p, op = duOther(p);
  const e = c ? duEffs(c)[l.eff] : null, list = [];
  const add = (label, run, auto = true) => { if (!list.some(x => x.label === label)) list.push({ label, run, auto, done: false }); };
  if (S.s === 'ok' && e) {
    const r = resolvePart(e.text) || '';
    const tgs = () => l.tg.map(duFind).filter(Boolean);
    const subj = () => { const t = tgs().filter(x => duOnField(x.z)); if (t.length) return t.map(x => x.c); const s = duFind(l.cid); return s && duOnField(s.z) ? [s.c] : []; };
    // 몬스터에 적용하는 처리의 대상: 「전부 / 모든」이면 그 필드의 몬스터 전체, 아니면 대상 → 효과를 발동한 몬스터 → 장착된 몬스터. 못 정하면 고르게 한다.
    const isMZ = (x) => x && (x.z === 'mz' || x.z === 'emz');
    const subjM = (s) => {
      if (/전부|모든/.test(s) && /몬스터/.test(s)) { const ps = /상대 필드/.test(s) && !/자신 필드/.test(s) ? [op] : /자신 필드/.test(s) && !/상대 필드/.test(s) ? [p] : [p, op]; const a = ps.flatMap(q => duMons(q).map(x => x.c)).filter(x => x.face !== 'down'); if (a.length) return a; }
      const t = tgs().filter(isMZ); if (t.length) return t.map(x => x.c);
      const me = duFind(l.cid); if (isMZ(me)) return [me.c];
      if (me && me.c.eq) { const h = duFind(me.c.eq); if (isMZ(h)) return [h.c]; }
      return [];
    };
    const onM = (s, label, fn) => add(`${subjM(s).map(x => '「' + duName(x) + '」').join(' · ') || '고른 몬스터'}: ${label}`, (next) => {
      const a = subjM(s); if (a.length) { a.forEach(fn); next(); return; }
      DUI.pick = { title: `${label} — 적용할 몬스터를 고르세요`, max: 5, min: 1, sel: [], ok: isMZ, done: (ids) => { ids.map(duFind).filter(Boolean).forEach(x => fn(x.c)); next(); } }; renderDuel();
    });
    const movedKinds = new Set();
    for (const mv of S.moves) {
      const x = duFind(mv.cid); if (!x) continue;
      const how = { destroy: 'destroy', discard: 'discard', gy: 'send', banish: 'banish', hand: 'hand', deck: 'deck', release: 'release' }[mv.type] || null;
      movedKinds.add(mv.type);
      if (how) add(`「${duName(x.c)}」 → ${{ destroy: '파괴', discard: '버림', send: '묘지로', banish: '제외', hand: '패로', deck: '덱으로', release: '릴리스' }[how]}`, (next) => { duSend(mv.cid, how, { by: p }); next(); });
      else if (mv.type === 'summon') add(`「${duName(x.c)}」 특수 소환`, (next) => { const y = duFind(mv.cid); if (y && !duOnField(y.z)) duSpecial(mv.cid, p, next); else next(); });
      else if (mv.type === 'control') add(`「${duName(x.c)}」의 컨트롤을 얻음`, (next) => { duControl(mv.cid, p); next(); });
      else if (mv.type === 'facedown') add(`「${duName(x.c)}」 → 뒷면 수비 표시`, (next) => { x.c.face = 'down'; x.c.pos = 'def'; next(); });
    }
    const who = (s) => /서로|양쪽 플레이어/.test(s) ? [p, op] : /상대는|상대가|상대에게|상대의 LP/.test(s) && !/자신은/.test(s) ? [op] : [p];
    for (const s of r.split(/(?<=[가-힣)\]"][.。])\s+/)) {
      let m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11;
      if ((m1 = s.match(/(\d+)장(?:을)?\s*드로우/))) who(s).forEach(q => add(`${duPN(q)}: ${m1[1]}장 드로우`, (next) => { duDraw(q, +m1[1]); next(); }));
      if ((m2 = s.match(/(\d+)\s*(?:포인트(?:의)? )?데미지를 (?:준다|주고|받는다|받고)/))) { const q = /자신은|받는다|받고/.test(s) && !/상대/.test(s) ? [p] : /서로/.test(s) ? [p, op] : [op]; q.forEach(x => add(`${duPN(x)}: ${m2[1]} 데미지`, (next) => { duLP(x, -m2[1], '효과 데미지'); duEv('battleDmg', c, { effect: true }); next(); })); }
      if ((m3 = s.match(/(\d+)\s*(?:LP|라이프 포인트|포인트)?(?:를|을)?\s*회복/))) who(s).forEach(q => add(`${duPN(q)}: LP ${m3[1]} 회복`, (next) => { duLP(q, +m3[1], '회복'); next(); }));
      if ((m4 = s.match(/(공격력|수비력|공격력\s*\/\s*수비력)(?:은|을|이|도)?[^.。]*?(\d+)\s*(?:포인트 )?(올린다|올리고|오른다|올라간다|내린다|내리고|내려간다|(?:이|가|으로|로)?\s*(?:된다|한다|하고|되고))/))) {
        const ks = /\//.test(m4[1]) ? ['atk', 'def'] : [m4[1] === '수비력' ? 'def' : 'atk'], n = +m4[2], up = /올|오른/.test(m4[3]), dn = /내/.test(m4[3]), temp = /턴 종료시까지|엔드 페이즈(?: 종료)?(?:시)?까지|이 턴(?:에|의)|데미지 스텝 종료시까지|데미지 계산시에만/.test(s);
        onM(s, `${m4[1]} ${up ? '+' + n : dn ? '-' + n : '= ' + n}${temp ? ' (턴 종료시까지)' : ''}`, (x) => ks.forEach(k => duMod(x, k, up ? n : dn ? -n : null, up || dn ? null : n, temp)));
      }
      if ((m5 = s.match(/레벨을?\s*(\d+)(?:개)?\s*(올린다|올리고|내린다|내리고)/)) && !/패의 몬스터/.test(s)) onM(s, `레벨 ${/올/.test(m5[2]) ? '+' : '-'}${m5[1]}`, (x) => duMod(x, 'lv', /올/.test(m5[2]) ? +m5[1] : -m5[1], null, false));
      if (/뒷면 수비 표시로 (?:한다|하고)/.test(s) && !movedKinds.has('facedown')) onM(s, '뒷면 수비 표시로', (x) => { if (duIsLink(x)) return; x.face = 'down'; x.pos = 'def'; delete x.mod; });
      else if ((m6 = s.match(/(수비 표시|공격 표시)로 (?:한다|하고)|표시 형식을 변경/))) onM(s, m6[1] ? m6[1] + '로' : '표시 형식 변경', (x) => { if (duIsLink(x)) return; x.pos = m6[1] ? (m6[1] === '수비 표시' ? 'def' : 'atk') : (x.pos === 'atk' ? 'def' : 'atk'); x.face = 'up'; });
      if ((m7 = s.match(/([가-힣A-Za-z]*\s?카운터)를\s*(\d+)개\s*(?:놓는다|놓고|얹는다|얹고)/))) add(`${subj().map(x => '「' + duName(x) + '」').join(' · ')}: ${m7[1]} +${m7[2]}`, (next) => { subj().forEach(x => { x.ctr = (x.ctr || 0) + (+m7[2]); }); next(); });
      if ((m8 = s.match(/코인 토스를\s*(\d+)회/))) add(`코인 토스 ${m8[1]}회`, (next) => { const rs = Array.from({ length: +m8[1] }, () => Math.random() < 0.5 ? '앞' : '뒤'); duLog(`코인 토스: ${rs.join(' · ')}`); duMsg('info', `코인 토스 결과: ${rs.join(' · ')}`); next(); });
      if ((m9 = s.match(/주사위를\s*(\d+)회/))) add(`주사위 ${m9[1]}회`, (next) => { const rs = Array.from({ length: +m9[1] }, () => 1 + Math.floor(Math.random() * 6)); duLog(`주사위: ${rs.join(' · ')}`); duMsg('info', `주사위 결과: ${rs.join(' · ')}`); next(); });
      if ((m10 = s.match(/덱 (?:맨 )?위에서\s*(?:카드를?\s*)?(\d+)장[^.。]*?묘지로 (?:보낸다|보내고)/))) who(s).forEach(q => add(`${duPN(q)}: 덱 위에서 ${m10[1]}장 묘지로`, (next) => { for (let i = 0; i < +m10[1]; i++) { const t = DU.p[q].deck[0]; if (!t) break; duSend(t.id, 'send', { by: p }); } next(); }));
      else if (/덱에서[^.。]*?묘지로 (?:보낸다|보내고|보낼 수 있다)/.test(s)) add('덱에서 카드를 골라 묘지로', (next) => duPickPile(p, ['deck'], '덱에서 묘지로 보낼 카드', (ids) => { ids.forEach(x => duSend(x, 'send', { by: p })); next(); }), false);
      if (/(?:덱|묘지|제외)[^.。]*?패에 (?:넣는다|넣고|넣을 수 있다|더한다)/.test(s) && !movedKinds.has('search') && !(movedKinds.has('hand') && !/덱에서/.test(s))) {
        const zs = ['deck', 'gy', 'ban'].filter(z => new RegExp({ deck: '덱', gy: '묘지', ban: '제외' }[z]).test(s.split('패에')[0]));
        add(`${zs.map(z => DU_ZKO[z]).join(' / ')}에서 카드를 골라 패에`, (next) => duPickPile(p, zs, '패에 넣을 카드', (ids) => { ids.forEach(x => duSend(x, 'hand', { by: p })); next(); }), false);
      }
      if ((m11 = s.match(/"([^"]*토큰)"\s*\(([^)]*)\)/)) && /특수 소환/.test(s)) {
        const n = +((s.match(/\)\s*(?:를|을)?\s*(\d+)장/) || [])[1] || 1), a = +((m11[2].match(/공\s*(\d+)/) || [])[1] || 0), d = +((m11[2].match(/수\s*(\d+)/) || [])[1] || 0);
        add(`${m11[1]} ${n}장 특수 소환 (공 ${a} / 수 ${d})`, (next) => { for (let i = 0; i < n; i++) duToken(/상대 필드/.test(s) ? op : p, m11[1], a, d, /수비 표시/.test(s) ? 'def' : 'atk'); next(); });
      } else if (/이 카드를[^.。]*?특수 소환/.test(s) && c && !duOnField((duFind(c.id) || {}).z)) add(`「${duName(c)}」 특수 소환`, (next) => duSpecial(c.id, p, next));
      else if (/(?:대상|그) (?:의 )?몬스터를[^.。]*?특수 소환/.test(s.replace('대상의', '대상 의')) && tgs().some(t => !duOnField(t.z)) && !S.moves.some(mv => mv.type === 'summon')) tgs().filter(t => !duOnField(t.z)).forEach(t => add(`「${duName(t.c)}」 특수 소환`, (next) => duSpecial(t.c.id, p, next)));
      else if (/특수 소환(?:한다|하고|할 수 있다)/.test(s) && !S.moves.some(mv => mv.type === 'summon')) {
        const zs = ['hand', 'deck', 'gy', 'ban', 'extra'].filter(z => new RegExp({ hand: '패', deck: '(?<!엑스트라 )덱', gy: '묘지', ban: '제외', extra: '엑스트라 덱' }[z]).test(s));
        if (zs.length) add(`${zs.map(z => DU_ZKO[z]).join(' / ')}에서 몬스터를 골라 특수 소환`, (next) => duPickPile(/상대(?:의)? 묘지/.test(s) ? op : p, zs, '특수 소환할 몬스터', (ids) => { const go = (i) => i >= ids.length ? next() : duSpecial(ids[i], p, () => go(i + 1)); go(0); }), false);
      }
      if (/덱에서[^.。]*?세트(?:한다|하고)/.test(s)) add('덱에서 카드를 골라 세트', (next) => duPickPile(p, ['deck'], '세트할 카드', (ids) => { ids.forEach(x => { const t = duFind(x); if (t) duMove(x, duIsMon(t.c) ? 'mz' : 'st', { p, face: 'down', pos: 'def' }); }); next(); }), false);
      if (/할 수 없다/.test(s) && /이 턴|턴 종료시까지|이 효과의 발동 후/.test(s)) { const q = /^[^,，]*상대는|상대는/.test(s) && !/자신은/.test(s) ? op : p; add(`제한 적용 (${duPN(q)}): ${s.trim().slice(0, 60)}`, (next) => { DU.locks.push({ p: q, text: s.trim(), turn: DU.turnNo, until: 'eot', src: l.name }); next(); }); }
    }
    // 장착 마법: 대상 몬스터에 장착
    const row = duRow(l.kid) || {};
    if (l.isAct && row.prop === 'equip' && l.tg.length) add(`「${l.name}」을(를) 대상 몬스터에 장착`, (next) => { const s = duFind(l.cid); if (s) s.c.eq = l.tg[0]; next(); });
  }
  list.choose = !!e && /●/.test(e.text) && list.length > 1;
  DUI.steps = { i: R.i, list };
  return list;
}
function duRunSteps(only) {
  const list = duSteps();
  const go = (i) => {
    if (i >= list.length) { duAfter(false); return; }
    const s = list[i];
    if (s.done || (only != null && i !== only)) { go(i + 1); return; }
    s.done = true;
    s.run(() => { if (only != null) duAfter(false); else go(i + 1); });
  };
  duSnap();
  go(only != null ? only : 0);
}
function duMod(c, k, d, set, temp) {
  c.mod = c.mod || {}; const m = c.mod[k] = c.mod[k] || {};
  if (set != null) { if (temp) m.tset = set; else { m.set = set; m.d = 0; } m.t = 0; }
  else if (temp) m.t = (m.t || 0) + d; else m.d = (m.d || 0) + d;
  duLog(`「${duName(c)}」: ${{ atk: '공격력', def: '수비력', lv: '레벨' }[k]} ${set != null ? '= ' + set : (d >= 0 ? '+' : '') + d}${temp ? ' (턴 종료시까지)' : ''} → ${k === 'lv' ? duLv(c) : duStat(c, k)}.`);
}
function duToken(p, name, atk, def, pos) {
  const i = duFree(p, 'mz'); if (i < 0) { duMsg('err', '몬스터 존에 빈 곳이 없어 토큰을 특수 소환할 수 없습니다.'); return; }
  const c = duMk(null, p, { token: true, name, atk0: atk, def0: def, pos: pos || 'atk', turn: DU.turnNo });
  DU.p[p].mz[i] = c; duLog(`${duPN(p)}: ${name} 특수 소환.`);
}
function duControl(id, p) { const f = duFind(id); if (!f || !(f.z === 'mz' || f.z === 'emz')) return; const nm = duName(f.c); if (duMove(id, 'mz', { p })) { duLog(`「${nm}」의 컨트롤이 ${duPN(p)}에게 넘어갔습니다.`); duEv('control', f.c, {}); } }
// 효과로 특수 소환: 표시 형식을 고른 뒤 소환
function duSpecial(id, p, next) {
  const f = duFind(id); if (!f) { next && next(); return; }
  DUI.modal = { type: 'choice', title: `「${duName(f.c)}」 특수 소환`, opts: duIsLink(f.c) ? [['atk', '공격 표시']] : [['atk', '앞면 공격 표시'], ['def', '앞면 수비 표시']], done: (v) => {
    const c = f.c, fromExtra = f.z === 'extra';
    if (duMove(id, 'mz', { p, face: 'up', pos: v })) {
      c.sum = 'ss'; c.sumTurn = DU.turnNo;
      duLog(`${duPN(p)}: 「${duName(c)}」을(를) 특수 소환.`);
      duEv('summon', c, { sub: 'special', as: fromExtra ? duTypes(c).find(t => ['융합', '싱크로', '엑시즈', '링크'].includes(t)) : null, by: duCtrl(p) });
      if (!DU.chain.length && !DU.res) DU.ev = { type: 'summoned', sub: 'special', ctrl: duCtrl(p), kid: c.kid };
    }
    next ? next() : duAfter();
  } };
  renderDuel();
}
// 덱 · 묘지 · 제외 · 엑스트라 덱 · 패에서 카드 고르기 (목록이 없으면 검색해서 만든다)
function duPickPile(p, zones, title, done, n) {
  DUI.modal = { type: 'pile', title, p, zones, n: n || 99, sel: [], q: '', done };
  renderDuel();
}

// ---------- 카드별 행동 ----------
function duActs(x) {
  const c = x.c, A = [], row = duRow(c.kid) || {}, mon = duIsMon(c), onF = duOnField(x.z), p = onF ? c.ctrl : c.own;
  const a = (k, label, icon, cls) => A.push({ k, label, icon, cls });
  if (!c.kid && !c.token) { a('ident', '카드 지정 (무슨 카드인지 고르기)', 'fa-magnifying-glass', 'pri'); a('deck', '덱으로 되돌리기', 'fa-layer-group'); a('del', '보드에서 지우기', 'fa-trash'); return A; }
  const effs = duEffs(c);
  const effBtns = () => effs.forEach((e, i) => { if (e.isAct ? (!mon && (x.z === 'hand' || (onF && c.face === 'down'))) : true) a('eff:' + i, e.isAct ? '카드의 발동' : `${e.label} 발동 · ${KIND_KO[e.kind] || ''}`, 'fa-bolt', 'pri'); });
  if (x.z === 'hand') {
    if (mon) { a('ns', `일반 소환${duTributes(c) ? ' (릴리스 ' + duTributes(c) + '장)' : ''}`, 'fa-arrow-up', 'pri'); a('mset', '세트 (뒷면 수비)', 'fa-arrow-down'); if (duTributes(c)) a('nsfree', '릴리스 없이 일반 소환', 'fa-arrow-up'); a('ss', '특수 소환', 'fa-star'); }
    else { a('stset', '세트', 'fa-arrow-down'); }
    effBtns();
    a('discard', '버리기 (묘지로)', 'fa-hand'); a('banish', '제외', 'fa-ban'); a('deck', '덱 맨 위로', 'fa-layer-group'); a('deckB', '덱 맨 아래로', 'fa-layer-group'); a('give', '상대 패로 옮기기 (입력 정정)', 'fa-right-left');
  } else if (onF) {
    if (mon) {
      if (c.face === 'down') a('flip', '반전 소환', 'fa-rotate', 'pri');
      else { effBtns(); a('attack', '공격', 'fa-hand-fist', 'pri'); }
      if (!duIsLink(c)) a('pos', c.face === 'down' ? '앞면 수비로 (리버스)' : c.pos === 'atk' ? '수비 표시로 변경' : '공격 표시로 변경', 'fa-rotate-right');
      if (c.face !== 'down') { a('stat', '공격력 · 수비력 · 레벨 · 카운터 변경', 'fa-sliders'); a('facedown', '뒷면 수비 표시로', 'fa-eye-slash'); }
      if (duIsXyz(c)) { a('mat', `엑시즈 소재 겹치기 (지금 ${(c.mats || []).length}개)`, 'fa-layer-group'); if ((c.mats || []).length) a('detach', '엑시즈 소재 1개 제거', 'fa-minus'); }
      a('release', '릴리스', 'fa-arrow-right-from-bracket'); a('destroy', '파괴', 'fa-burst'); a('send', '묘지로 보내기', 'fa-skull'); a('banish', '제외', 'fa-ban'); a('hand', duIsExtra(c) ? '엑스트라 덱으로 되돌리기' : '패로 되돌리기', 'fa-hand'); a('deck', duIsExtra(c) ? '엑스트라 덱으로' : '덱으로 되돌리기', 'fa-layer-group');
      a('ctrl', '컨트롤 변경 (상대 필드로)', 'fa-right-left');
      if (!c.token) a('asEq', '장착 카드로 취급해 장착', 'fa-link');
    } else {
      effBtns();
      if (c.face !== 'down') { a('equipTo', c.eq ? '장착 대상 바꾸기' : '장착 대상 지정', 'fa-link'); a('stat', '카운터 변경', 'fa-sliders'); a('keep', c.keep ? '처리 후 묘지로 보내기' : '처리 후에도 필드에 남기기', 'fa-thumbtack'); }
      a('destroy', '파괴', 'fa-burst'); a('send', '묘지로 보내기', 'fa-skull'); a('banish', '제외', 'fa-ban'); a('hand', '패로 되돌리기', 'fa-hand'); a('deck', '덱으로 되돌리기', 'fa-layer-group');
      if (c.face !== 'down') a('facedown', '다시 세트 (뒷면으로)', 'fa-eye-slash');
    }
  } else {
    effBtns();
    if (mon) a('ss', '특수 소환', 'fa-star', 'pri'); else a('stset', '필드에 세트', 'fa-arrow-down');
    if (x.z !== 'hand') a('hand', duIsExtra(c) ? '엑스트라 덱으로' : '패에 넣기', 'fa-hand');
    if (x.z !== 'gy') a('send', '묘지로 보내기', 'fa-skull');
    if (x.z !== 'ban') { a('banish', '제외', 'fa-ban'); a('banishD', '뒷면으로 제외', 'fa-ban'); }
    if (x.z !== 'deck' && x.z !== 'extra') a('deck', duIsExtra(c) ? '엑스트라 덱으로' : '덱으로 되돌리기', 'fa-layer-group');
    if (x.z === 'gy' || x.z === 'ban') a('asMat', '엑시즈 소재로 겹치기', 'fa-layer-group');
  }
  a('info', '카드 상세 · FAQ 보기', 'fa-circle-info');
  return A;
}
function duAct(k, id, arg) {
  const x = duFind(id); if (!x) return;
  const c = x.c, onF = duOnField(x.z), p = onF ? c.ctrl : c.own;
  DUI.sheet = null;
  if (k.startsWith('eff:')) { duActivate(id, Number(k.slice(4))); return; }
  const simple = { discard: 'discard', destroy: 'destroy', release: 'release', send: 'send', banish: 'banish', hand: 'hand', deck: 'deck', deckB: 'deckB' };
  switch (k) {
    case 'ident': DUI.modal = { type: 'search', title: '이 카드는 무엇인가요?', q: '', done: (kid) => { duSnap(); c.kid = kid; duLog(`${duPN(p)}의 카드가 「${duName(c)}」(으)로 확인되었습니다.`); DUI.sheet = { id }; duAfter(false); } }; renderDuel(); return;
    case 'del': duSnap(); duRemove(id); duAfter(false); return;
    case 'ns': duSummon(id, 'ns'); return;
    case 'nsfree': duSummon(id, 'ns', { noTrib: true }); return;
    case 'mset': duSummon(id, 'mset'); return;
    case 'flip': {
      const chk = { err: [], warn: [] };
      if (p !== DU.turn || !duMain()) chk.err.push('반전 소환은 자신의 메인 페이즈에만 할 수 있습니다.');
      if (c.turn === DU.turnNo) chk.err.push('세트한 턴에는 반전 소환할 수 없습니다.');
      duConfirm(chk, () => { duSnap(); c.face = 'up'; c.pos = 'atk'; DU.posd[c.id] = 1; duLog(`${duPN(p)}: 「${duName(c)}」을(를) 반전 소환.`); duEv('summon', c, { sub: 'flip', by: duCtrl(p) }); DU.ev = { type: 'summoned', sub: 'flip', ctrl: duCtrl(p), kid: c.kid }; duAfter(); });
      return;
    }
    case 'ss': { const chk = duCheckSummon(c, p, 'ss'); duConfirm(chk, () => { duSnap(); duSpecial(id, p, null); }); return; }
    case 'stset': {
      const chk = { err: [], warn: [] };
      if (x.z === 'hand' && (p !== DU.turn || !duMain())) chk.err.push('마법 · 함정의 세트는 자신의 메인 페이즈에만 할 수 있습니다.');
      duConfirm(chk, () => { duSnap(); const row = duRow(c.kid) || {}; if (duMove(id, row.prop === 'field' ? 'fz' : 'st', { p, face: 'down' })) duLog(`${duPN(p)}: 마법 / 함정 카드 1장 세트.`); duAfter(false); });
      return;
    }
    case 'attack': duAttack(id); return;
    case 'pos': {
      const chk = { err: [], warn: [] };
      if (p !== DU.turn || !duMain()) chk.err.push('표시 형식 변경은 자신의 메인 페이즈에만 할 수 있습니다.');
      if (c.turn === DU.turnNo && c.sumTurn === DU.turnNo) chk.err.push('소환 · 세트한 턴에는 표시 형식을 변경할 수 없습니다.');
      if (DU.posd[c.id]) chk.err.push('이 몬스터는 이번 턴에 이미 표시 형식을 변경했습니다 (1턴에 1번).');
      if (DU.atkd[c.id]) chk.err.push('이번 턴에 공격한 몬스터는 표시 형식을 변경할 수 없습니다.');
      duConfirm(chk, () => { duSnap(); DU.posd[c.id] = 1; if (c.face === 'down') { c.face = 'up'; c.pos = 'def'; duLog(`「${duName(c)}」: 리버스 (앞면 수비 표시).`); duEv('summon', c, { sub: 'flip', flipOnly: true }); } else { c.pos = c.pos === 'atk' ? 'def' : 'atk'; duLog(`「${duName(c)}」: ${c.pos === 'atk' ? '공격' : '수비'} 표시로 변경.`); } duAfter(); });
      return;
    }
    case 'facedown': duSnap(); c.face = 'down'; if (duIsMon(c)) c.pos = 'def'; delete c.mod; duLog(`「${duName(c)}」: 뒷면 표시로.`); duEv('facedown', c, {}); duAfter(); return;
    case 'stat': DUI.modal = { type: 'stat', id }; renderDuel(); return;
    case 'keep': c.keep = !c.keep; duAfter(false); return;
    case 'ctrl': duSnap(); duControl(id, duOther(p)); duAfter(); return;
    case 'give': duSnap(); duRemove(id); c.own = c.ctrl = duOther(p); DU.p[c.own].hand.push(c); duAfter(false); return;
    case 'banishD': duSnap(); duSend(id, 'banish', { face: 'down' }); duAfter(); return;
    case 'detach': { duSnap(); const mc = c.mats.pop(); DU.p[mc.own].gy.push(mc); duLog(`「${duName(c)}」의 엑시즈 소재 「${duName(mc)}」 제거.`); duEv('gy', mc, { fromField: false }); duAfter(); return; }
    case 'mat': DUI.pick = { title: `「${duName(c)}」 아래에 겹칠 카드를 고르세요`, max: 9, min: 1, sel: [], ok: (y) => y.c.id !== id && y.z !== 'deck' && y.z !== 'extra' && !!y.c.kid, piles: ['gy', 'ban'], done: (ids) => { duSnap(); ids.forEach(t => { const y = duRemove(t); if (!y) return; (y.c.mats || []).forEach(mc => (c.mats = c.mats || []).push(mc)); (c.mats = c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); }); duLog(`「${duName(c)}」: 엑시즈 소재 ${ids.length}장 겹침.`); duAfter(false); } }; renderDuel(); return;
    case 'asMat': DUI.pick = { title: '어느 엑시즈 몬스터의 소재로 할까요?', max: 1, min: 1, sel: [], ok: (y) => (y.z === 'mz' || y.z === 'emz') && duIsXyz(y.c), done: (ids) => { duSnap(); const h = duFind(ids[0]), y = duRemove(id); if (h && y) { (h.c.mats = h.c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); duLog(`「${duName(h.c)}」: 「${duName(c)}」을(를) 엑시즈 소재로.`); } duAfter(false); } }; renderDuel(); return;
    case 'equipTo': case 'asEq': DUI.pick = { title: '장착할 몬스터를 고르세요', max: 1, min: 1, sel: [], ok: (y) => (y.z === 'mz' || y.z === 'emz') && y.c.face !== 'down' && y.c.id !== id, done: (ids) => { duSnap(); if (k === 'asEq') { if (!duMove(id, 'st', { p, face: 'up' })) { duAfter(false); return; } } c.eq = ids[0]; const h = duFind(ids[0]); duLog(`「${duName(c)}」을(를) 「${h ? duName(h.c) : ''}」에 장착.`); duAfter(false); } }; renderDuel(); return;
    case 'info': goCard(c.kid); return;
    default: if (simple[k]) { duSnap(); duSend(id, simple[k], { by: arg != null ? arg : undefined }); duAfter(); }
  }
}

// ---------- 화면 ----------
const duSearch = (q) => {
  q = String(q || '').trim(); if (!q || !DK.db) return [];
  const choOnly = /^[ㄱ-ㅎ]+$/.test(q.replace(/\s/g, '')), nq = choOnly ? q.replace(/\s/g, '') : norm(q);
  return DK.db.filter(c => choOnly ? c.cho.includes(nq) : c.nk.includes(nq)).sort((a, b) => (a.nk.startsWith(nq) ? 0 : 1) - (b.nk.startsWith(nq) ? 0 : 1) || a.name.length - b.name.length).slice(0, 24);
};
function duCardHtml(c, x, opt = {}) {
  const row = duRow(c.kid), img = row ? dkImg(row) : '', hidden = DU.hide && (duOnField(x.z) ? c.ctrl : c.own) !== DU.pov && (x.z === 'hand' || c.face === 'down');
  const down = c.face === 'down' && duOnField(x.z), mon = duIsMon(c), def = mon && c.pos === 'def' && duOnField(x.z);
  const pk = DUI.pick, can = pk && pk.ok(x), sel = pk && pk.sel.includes(c.id), cl = DU.chain.findIndex(l => l.cid === c.id), tg = DU.chain.some(l => (l.tg || []).includes(c.id));
  const bt = DU.battle && (DU.battle.a === c.id || DU.battle.d === c.id);
  const ring = sel ? 'ring-2 ring-amber-400' : can ? 'ring-2 ring-emerald-400 animate-pulse' : bt ? 'ring-2 ring-rose-500' : tg ? 'ring-2 ring-sky-400' : cl >= 0 ? 'ring-2 ring-amber-500' : (DUI.sheet && DUI.sheet.id === c.id ? 'ring-2 ring-white' : '');
  const face = hidden || (!c.kid && !c.token)
    ? `<div class="w-full h-full rounded bg-gradient-to-br from-amber-900 to-stone-800 border border-amber-700/60 flex items-center justify-center text-amber-200/70 text-lg font-black">${c.kid || hidden ? '' : '?'}</div>`
    : c.token ? `<div class="w-full h-full rounded bg-slate-600 border border-slate-400 flex items-center justify-center text-[9px] text-center text-white font-bold leading-tight p-0.5">${esc(c.name || '토큰')}</div>`
    : img ? `<img src="${img}" alt="${esc(duName(c))}" loading="lazy" class="w-full h-full object-cover rounded ${down ? 'opacity-40' : ''}" onerror="this.outerHTML='<div class=&quot;w-full h-full rounded bg-slate-700 text-[9px] text-white p-0.5 leading-tight overflow-hidden&quot;>${esc(duName(c)).replace(/'/g, '')}</div>'">`
    : `<div class="w-full h-full rounded bg-slate-700 text-[9px] text-white p-0.5 leading-tight overflow-hidden ${down ? 'opacity-40' : ''}">${esc(duName(c))}</div>`;
  const badge = [];
  if (duOnField(x.z) && mon && !down && !hidden) badge.push(`<span class="absolute bottom-0 inset-x-0 text-center text-[9px] font-black leading-3 bg-black/75 ${c.mod && (c.mod.atk || c.mod.def) ? 'text-amber-300' : 'text-white'} rounded-b">${duStat(c, 'atk')}${duIsLink(c) ? '' : '/' + duStat(c, 'def')}</span>`);
  if (down && !hidden) badge.push('<span class="absolute top-0 left-0 text-[8px] font-bold px-0.5 bg-black/80 text-slate-300 rounded">뒷면</span>');
  if (cl >= 0) badge.push(`<span class="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-ink-900 text-[10px] font-black leading-4 text-center">${cl + 1}</span>`);
  if ((c.mats || []).length) badge.push(`<span class="absolute top-0 right-0 text-[8px] font-bold px-0.5 bg-slate-950/90 text-white rounded">소재 ${c.mats.length}</span>`);
  if (c.ctr) badge.push(`<span class="absolute top-3 left-0 text-[8px] font-bold px-0.5 bg-violet-600 text-white rounded">C${c.ctr}</span>`);
  if (c.eq) badge.push('<span class="absolute top-3 right-0 text-[8px] px-0.5 bg-emerald-700 text-white rounded"><i class="fa-solid fa-link"></i></span>');
  return `<button type="button" data-du="card" data-id="${c.id}" class="relative block ${opt.cls || 'w-full h-full md:w-auto md:aspect-[3/4]'} ${ring} rounded ${def ? 'rotate-90 scale-[0.8]' : ''}" title="${hidden ? '' : esc(duName(c))}">${face}${badge.join('')}</button>`;
}
function duZoneHtml(p, z, i) {
  const c = z === 'emz' ? DU.emz[i] : z === 'fz' ? DU.p[p].fz : DU.p[p][z][i];
  const lab = z === 'fz' ? '필드' : z === 'emz' ? 'EX' : '';
  const bg = z === 'mz' || z === 'emz' ? 'bg-orange-950/30 border-orange-900/50' : z === 'fz' ? 'bg-emerald-950/40 border-emerald-900/50' : 'bg-teal-950/30 border-teal-900/50';
  return `<div class="relative aspect-[3/4] md:aspect-square rounded border ${bg} flex items-center justify-center">${c ? duCardHtml(c, { c, p: z === 'emz' ? c.ctrl : p, z, i }) : `<button type="button" data-du="zone" data-p="${p}" data-z="${z}" data-i="${i}" class="w-full h-full text-[9px] text-slate-700 font-bold">${lab}</button>`}</div>`;
}
function duSideHtml(p) {
  const P = DU.p[p], isTurn = DU.turn === p, top = p !== DU.pov;
  const pile = (z, n, icon) => `<button type="button" data-du="pile" data-p="${p}" data-z="${z}" class="flex-1 min-w-0 px-1 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-300 font-bold"><i class="fa-solid ${icon} mr-0.5 text-slate-500"></i>${DU_ZKO[z].replace('엑스트라 덱', '엑덱')} <span class="text-white">${n}</span></button>`;
  const hand = `<div class="flex flex-wrap gap-1 ${top ? 'justify-center' : ''} min-h-[40px]">${P.hand.map((c, i) => duCardHtml(c, { c, p, z: 'hand', i }, { cls: 'w-10 h-14 md:w-[52px] md:h-[72px] shrink-0' })).join('') || '<span class="text-[10px] text-slate-600 self-center">패 없음</span>'}</div>`;
  const info = `<div class="flex items-center gap-1.5">
    <span class="text-[11px] font-black px-1.5 py-0.5 rounded ${isTurn ? 'bg-amber-500 text-ink-900' : 'bg-slate-700 text-slate-300'}">${esc(P.name)}${isTurn ? ' · 턴' : ''}</span>
    <button type="button" data-du="lp" data-p="${p}" class="text-sm font-black text-white px-2 py-0.5 rounded bg-slate-800 border border-slate-600">LP ${P.lp}</button>
    <span class="text-[10px] text-slate-400">패 ${P.hand.length}</span>
    <span class="flex-1"></span>
    <button type="button" data-du="draw" data-p="${p}" class="text-[10px] font-bold px-1.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-200">드로우</button>
    <button type="button" data-du="add" data-p="${p}" class="text-[10px] font-bold px-1.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-200"><i class="fa-solid fa-plus"></i> 카드</button>
  </div>`;
  const piles = `<div class="flex gap-1">${pile('deck', P.noList ? '?' : P.deck.length, 'fa-layer-group')}${pile('gy', P.gy.length, 'fa-skull')}${pile('ban', P.ban.length, 'fa-ban')}${pile('extra', P.noList && !P.extra.length ? '?' : P.extra.length, 'fa-star')}</div>`;
  return `<div class="flex flex-col gap-1">${top ? info + hand + piles : piles + hand + info}</div>`;
}
function duBoardHtml() {
  const me = DU.pov, op = duOther(me), rev = [4, 3, 2, 1, 0];
  const row = (cells) => `<div class="grid grid-cols-5 gap-1">${cells.join('')}</div>`;
  return `<div class="flex flex-col gap-1">
    ${row(rev.map(i => duZoneHtml(op, 'st', i)))}
    ${row(rev.map(i => duZoneHtml(op, 'mz', i)))}
    ${row([duZoneHtml(me, 'fz', 0), duZoneHtml(me, 'emz', me === 0 ? 0 : 1), '<div class="flex items-center justify-center text-[9px] text-slate-600 font-bold text-center leading-tight">' + esc(PHASE_KO[DU.phase]) + '</div>', duZoneHtml(me, 'emz', me === 0 ? 1 : 0), duZoneHtml(op, 'fz', 0)])}
    ${row([0, 1, 2, 3, 4].map(i => duZoneHtml(me, 'mz', i)))}
    ${row([0, 1, 2, 3, 4].map(i => duZoneHtml(me, 'st', i)))}
  </div>`;
}
function duChainHtml() {
  const out = [];
  if (DU.battle && !DU.chain.length && !DU.res) {
    const a = duFind(DU.battle.a), d = DU.battle.d ? duFind(DU.battle.d) : null;
    out.push(`<div class="rounded-xl border border-rose-800 bg-[#2a0f17] p-2.5 flex items-center gap-2"><i class="fa-solid fa-hand-fist text-rose-400"></i><span class="text-xs text-slate-100 flex-1 break-keep">공격: 「${a ? esc(duName(a.c)) : '?'}」 → ${d ? '「' + esc(d.c.face === 'down' ? '뒷면 몬스터' : duName(d.c)) + '」' : '직접 공격'}</span>
      <button type="button" data-du="calc" class="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black">데미지 계산</button><button type="button" data-du="noatk" class="px-2 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs font-bold">공격 취소</button></div>`);
  }
  if (DU.chain.length) {
    const R = DU.res;
    const links = DU.chain.map((l, k) => {
      const cur = R && R.i === k, past = R && k > R.i, S = R ? R.st[k] : null;
      return `<div class="flex items-start gap-2 px-2 py-1.5 rounded-lg ${cur ? 'bg-amber-500/15 border border-amber-500/60' : 'bg-slate-800/70 border border-slate-700'} ${past ? 'opacity-50' : ''}">
        <span class="shrink-0 w-6 h-6 rounded-full bg-amber-500 text-ink-900 text-xs font-black flex items-center justify-center">${k + 1}</span>
        <div class="flex-1 min-w-0"><p class="text-xs font-bold text-white break-keep">「${esc(l.name)}」 <span class="text-slate-400 font-normal">${esc(l.label)} · ${esc(duPN(l.p))}${l.segoc ? ' · 동시 유발' : ''}</span></p>
        ${l.tg.length ? `<p class="text-[11px] text-sky-300">대상: ${l.tg.map(t => { const x = duFind(t); return x ? '「' + esc(duName(x.c)) + '」' : '?'; }).join(' · ')}</p>` : ''}
        ${S && (cur || past) ? `<p class="text-[11px] ${S.s === 'ok' ? 'text-emerald-300' : 'text-rose-300'} font-bold">${DU_S_KO[S.s] || S.s}</p>${S.notes.map(n => `<p class="text-[11px] text-slate-300 break-keep">${esc(n)}</p>`).join('')}` : ''}</div></div>`;
    }).join('');
    let ctl;
    if (!R) ctl = `<div class="flex items-center gap-2 mt-2"><span class="text-xs text-amber-300 font-bold flex-1 break-keep">${DUI.trig.some(t => !t.respond && !t.missed) ? '같은 타이밍에 유발된 효과가 남아 있습니다. 아래 순서대로 모두 체인에 올린 뒤에 우선권이 넘어갑니다.' : '우선권: ' + esc(duPN(DU.prio)) + ' — 대응할 카드를 탭해 발동하거나 패스'}</span>
      <button type="button" data-du="pass" class="px-3 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-black">${esc(duPN(DU.prio))} 패스</button>
      <button type="button" data-du="resolve" class="px-3 py-1.5 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">체인 처리</button></div>`;
    else {
      const l = DU.chain[R.i], steps = duSteps(), f = duFind(l.cid), e = f ? duEffs(f.c)[l.eff] : null;
      ctl = `<div class="mt-2 rounded-lg bg-slate-900/80 border border-amber-600/50 p-2.5">
        <p class="text-xs font-black text-amber-300 mb-1">체인 ${R.i + 1} 처리: 「${esc(l.name)}」 ${esc(l.label)}</p>
        ${e ? `<p class="text-[11px] text-slate-300 leading-relaxed break-keep mb-1.5">${esc(e.text)}</p>` : ''}
        ${R.st[R.i].s !== 'ok' ? '<p class="text-[11px] text-rose-300 mb-1.5">이 효과는 적용되지 않습니다. 필요한 처리가 있으면 보드에서 직접 옮기세요.</p>' : ''}
        ${steps.choose ? '<p class="text-[11px] text-amber-200 mb-1">여러 효과 중 하나를 고르는 카드입니다. 고른 효과에 해당하는 단계만 누르세요.</p>' : ''}
        ${steps.length ? `<div class="flex flex-col gap-1 mb-2">${steps.map((s, i) => `<button type="button" data-du="step" data-i="${i}" ${s.done ? 'disabled' : ''} class="text-left px-2 py-1.5 rounded text-[11px] font-bold ${s.done ? 'bg-slate-800 text-slate-500 line-through' : 'bg-emerald-900/60 text-emerald-100 border border-emerald-700'}"><i class="fa-solid ${s.done ? 'fa-check' : s.auto ? 'fa-play' : 'fa-hand-pointer'} mr-1"></i>${esc(s.label)}</button>`).join('')}</div>` : (R.st[R.i].s === 'ok' ? '<p class="text-[11px] text-slate-400 mb-2">자동으로 처리할 수 있는 부분을 찾지 못했습니다. 효과 텍스트대로 보드의 카드를 직접 옮긴 뒤 다음으로 넘어가세요.</p>' : '')}
        <div class="flex gap-2">${steps.choose ? '' : steps.some(s => !s.done) ? '<button type="button" data-du="stepall" class="flex-1 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-black">제안대로 처리</button>' : ''}<button type="button" data-du="resnext" class="flex-1 px-3 py-2 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">${R.i > 0 ? '다음 (체인 ' + R.i + ')' : '체인 처리 끝'}</button></div></div>`;
    }
    out.push(`<div class="rounded-xl border border-amber-700/60 bg-ink-800 p-2.5"><p class="text-xs font-black text-amber-400 mb-1.5"><i class="fa-solid fa-link mr-1"></i>체인 ${R ? '처리 중' : '(발동 순서)'}</p>${R ? ctl.replace('class="mt-2 ', 'class="mb-2 ') : ''}<div class="flex flex-col gap-1">${links}</div>${R ? '' : ctl}</div>`);
  }
  if (DUI.trig.length && !DU.res) {
    const G = ['턴 플레이어의 강제 효과', '비턴 플레이어의 강제 효과', '턴 플레이어의 임의 효과', '비턴 플레이어의 임의 효과', '대응해서 발동할 수 있는 카드'];
    let last = -1;
    const rows = DUI.trig.map((t, i) => {
      const x = duFind(t.cid); if (!x) return '';
      const head = t.g !== last ? `<p class="text-[10px] font-black text-violet-300 mt-1">${t.g < 4 ? (t.g + 1) + '. ' : ''}${G[t.g]}</p>` : ''; last = t.g;
      return `${head}<div class="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-slate-800/70 border border-slate-700"><div class="flex-1 min-w-0"><p class="text-xs font-bold text-white break-keep">「${esc(duName(x.c))}」 <span class="text-slate-400 font-normal">${esc(t.label)} · ${esc(duPN(t.p))} · ${t.respond ? '대응' : t.opt ? '임의' : '강제'}</span></p>
        ${t.missed ? `<p class="text-[11px] text-rose-300 break-keep">타이밍을 놓쳐 발동할 수 없습니다: ${esc(t.reason)}</p>` : ''}</div>
        ${t.missed ? '' : `<button type="button" data-du="trig" data-i="${i}" class="px-2.5 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-black">발동</button>`}<button type="button" data-du="trigskip" data-i="${i}" class="px-2 py-1.5 rounded-lg bg-slate-700 text-slate-300 text-xs font-bold">${t.opt || t.respond || t.missed ? '안 함' : '지우기'}</button></div>`;
    }).join('');
    out.push(`<div class="rounded-xl border border-violet-700/60 bg-[#1a1433] p-2.5"><p class="text-xs font-black text-violet-300"><i class="fa-solid fa-list-ol mr-1"></i>유발된 효과 · 체인을 쌓는 순서</p>
      <p class="text-[11px] text-slate-400 break-keep mb-1">같은 타이밍에 유발된 효과는 위에서부터 순서대로 체인에 올립니다. 같은 묶음 안에서는 그 플레이어가 순서를 정합니다. 처리는 체인의 역순이므로, 나중에 올린 효과가 먼저 처리됩니다.</p>${rows}</div>`);
  }
  return out.join('');
}

function duSetupHtml() {
  const s = DUI.setup = DUI.setup || { n0: '나', n1: '상대', d0: '', d1: '', first: 0, draw5: true };
  const opts = (v) => `<option value="">덱 리스트 없음 (카드를 그때그때 지정)</option>` + DK.decks.map((d, i) => { const n = Object.values(d.main || {}).reduce((a, b) => a + b, 0); return n ? `<option value="${i}" ${String(v) === String(i) ? 'selected' : ''}>${esc(d.name)} (메인 ${n}장)</option>` : ''; }).join('');
  const pl = (k, t) => `<div class="rounded-xl border border-slate-700 bg-ink-800/70 p-3 flex flex-col gap-2"><p class="text-xs font-black text-slate-300">${t}</p>
    <input data-dus="n${k}" value="${esc(s['n' + k])}" class="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white" placeholder="이름">
    <select data-dus="d${k}" class="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white">${opts(s['d' + k])}</select></div>`;
  return `<div class="flex flex-col gap-3">
    <div><h2 class="text-xl font-black text-white"><i class="fa-solid fa-chess-board text-amber-400 mr-2"></i>듀얼 보드</h2>
    <p class="text-sm text-slate-400 mt-1 break-keep">처음부터 듀얼을 진행하며 판정을 받습니다. 실제 듀얼을 옮겨 적거나, 혼자 연습하거나, 특정 상황을 재현할 수 있습니다. 덱 리스트가 없어도 카드를 검색해 놓으면 됩니다.</p></div>
    ${pl(0, '플레이어 1 (아래쪽)')}${pl(1, '플레이어 2 (위쪽)')}
    <div class="rounded-xl border border-slate-700 bg-ink-800/70 p-3 flex flex-col gap-2">
      <div class="flex items-center gap-2"><span class="text-xs font-black text-slate-300 w-12">선공</span>
        <button type="button" data-du="first" data-v="0" class="flex-1 px-2 py-2 rounded-lg text-xs font-black ${s.first === 0 ? 'bg-amber-500 text-ink-900' : 'bg-slate-800 text-slate-300'}">플레이어 1</button>
        <button type="button" data-du="first" data-v="1" class="flex-1 px-2 py-2 rounded-lg text-xs font-black ${s.first === 1 ? 'bg-amber-500 text-ink-900' : 'bg-slate-800 text-slate-300'}">플레이어 2</button></div>
      <label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" data-dus="draw5" ${s.draw5 ? 'checked' : ''}> 첫 패 5장을 뽑고 시작 (덱 리스트가 없으면 「?」 카드 5장)</label>
    </div>
    <button type="button" data-du="start" class="px-4 py-3 rounded-xl bg-amber-500 text-ink-900 text-sm font-black">듀얼 시작</button>
    ${DU ? '<button type="button" data-du="resume" class="px-4 py-2.5 rounded-xl bg-slate-700 text-white text-sm font-bold">진행 중인 듀얼로 돌아가기</button>' : ''}
  </div>`;
}
function duSheetHtml() {
  const sh = DUI.sheet; if (!sh) return '';
  const x = duFind(sh.id); if (!x) { DUI.sheet = null; return ''; }
  const c = x.c, row = duRow(c.kid), acts = duActs(x);
  const head = c.token ? esc(c.name) : row ? `${esc(row.name)} <span class="text-[11px] text-slate-400 font-normal">${esc(dkType(row))}${row.ct === 'monster' ? ' · ' + (row.atk ?? '?') + (row.def != null && !duIsLink(c) ? '/' + row.def : '') : ''}</span>` : '모르는 카드';
  return `<div data-du="sheetbg" class="fixed inset-0 z-50 bg-black/50 flex items-end justify-center"><div class="w-full max-w-2xl max-h-[78vh] overflow-y-auto rounded-t-2xl bg-ink-800 border-t border-slate-600 p-3 pb-6" data-du="noop">
    <div class="flex items-start gap-2 mb-2"><p class="flex-1 text-sm font-black text-white break-keep">${head}<br><span class="text-[11px] text-slate-400 font-normal">${esc(duPN(duOnField(x.z) ? c.ctrl : c.own))}의 ${DU_ZKO[x.z]}</span></p><button type="button" data-du="sheetx" class="w-8 h-8 rounded-full bg-slate-700 text-slate-200"><i class="fa-solid fa-xmark"></i></button></div>
    ${row && row.text ? `<details class="mb-2"><summary class="text-[11px] text-amber-300 font-bold cursor-pointer">효과 텍스트 보기</summary><p class="text-[12px] text-slate-200 leading-relaxed break-keep mt-1 whitespace-pre-line">${esc(row.text)}</p></details>` : ''}
    ${(c.mats || []).length ? `<p class="text-[11px] text-slate-300 mb-2">엑시즈 소재: ${c.mats.map(m => '「' + esc(duName(m)) + '」').join(' · ')}</p>` : ''}
    <div class="grid grid-cols-2 gap-1.5">${acts.map(a => `<button type="button" data-du="act" data-k="${a.k}" data-id="${c.id}" class="text-left px-2.5 py-2.5 rounded-lg text-xs font-bold break-keep ${a.cls === 'pri' ? 'bg-amber-500 text-ink-900 col-span-2' : 'bg-slate-700 text-slate-100'}"><i class="fa-solid ${a.icon} mr-1.5"></i>${esc(a.label)}</button>`).join('')}</div>
  </div></div>`;
}
function duModalHtml() {
  const m = DUI.modal; if (!m) return '';
  let body = '';
  const wrap = (title, inner, foot) => `<div class="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-3"><div class="w-full max-w-lg max-h-[86vh] flex flex-col rounded-2xl bg-ink-800 border border-slate-600">
    <div class="flex items-center gap-2 p-3 border-b border-slate-700"><p class="flex-1 text-sm font-black text-white break-keep">${esc(title)}</p><button type="button" data-du="mx" class="w-8 h-8 rounded-full bg-slate-700 text-slate-200"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="p-3 overflow-y-auto flex-1">${inner}</div>${foot ? `<div class="p-3 border-t border-slate-700 flex gap-2">${foot}</div>` : ''}</div></div>`;
  const cardRow = (name, sub, attrs, on) => `<button type="button" ${attrs} class="w-full text-left px-2.5 py-2 rounded-lg ${on ? 'bg-amber-500/20 border border-amber-500' : 'bg-slate-800 border border-slate-700'}"><p class="text-xs font-bold text-white break-keep">${name}</p><p class="text-[10px] text-slate-400">${sub}</p></button>`;
  if (m.type === 'confirm') return wrap(m.title, m.lines.map(l => `<p class="text-xs text-rose-200 leading-relaxed break-keep mb-1.5"><i class="fa-solid fa-triangle-exclamation text-rose-400 mr-1"></i>${esc(l)}</p>`).join('') + '<p class="text-[11px] text-slate-400 mt-2 break-keep">카드의 효과로 허용되는 경우라면 그대로 진행할 수 있습니다.</p>',
    '<button type="button" data-du="mx" class="flex-1 px-3 py-2.5 rounded-lg bg-slate-700 text-white text-xs font-black">취소</button><button type="button" data-du="mgo" class="flex-1 px-3 py-2.5 rounded-lg bg-rose-600 text-white text-xs font-black">그래도 진행</button>');
  if (m.type === 'choice') return wrap(m.title, `<div class="flex flex-col gap-1.5">${m.opts.map(o => `<button type="button" data-du="mopt" data-v="${o[0]}" class="px-3 py-3 rounded-lg bg-slate-700 text-white text-sm font-bold">${esc(o[1])}</button>`).join('')}</div>`);
  if (m.type === 'search') {
    const res = duSearch(m.q);
    return wrap(m.title, `<input data-dum="q" value="${esc(m.q || '')}" placeholder="카드명 · 초성" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2" autocomplete="off">
      <div class="flex flex-col gap-1" id="duRes">${res.map(c => cardRow(esc(c.name), esc(dkType(c)), `data-du="mkid" data-kid="${c.kid}"`)).join('') || '<p class="text-xs text-slate-500">카드 이름을 입력하세요.</p>'}</div>`);
  }
  if (m.type === 'pile') {
    const items = (m.both ? [0, 1] : [m.p]).flatMap(pp => m.zones.flatMap(z => DU.p[pp][z].map(c => ({ c, z })))).filter(x => !m.q || !x.c.kid || norm(duName(x.c)).includes(norm(m.q)));
    const res = m.q ? duSearch(m.q) : [];
    const canAdd = !m.browse || true;
    return wrap(`${m.title} · ${duPN(m.p)}`, `<input data-dum="q" value="${esc(m.q || '')}" placeholder="이름으로 찾기 · 목록에 없으면 검색해서 추가" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2" autocomplete="off">
      <div class="flex flex-col gap-1" id="duRes">${items.map(x => cardRow(esc(duName(x.c)), DU_ZKO[x.z] + (x.c.face === 'down' ? ' · 뒷면' : ''), `data-du="mcard" data-id="${x.c.id}"`, m.sel.includes(x.c.id))).join('') || '<p class="text-xs text-slate-500">카드가 없습니다.</p>'}
      ${canAdd && res.length ? `<p class="text-[10px] font-black text-amber-300 mt-2">목록에 없는 카드 추가 (${DU_ZKO[m.zones[0]]}에 있던 것으로 처리)</p>` + res.map(c => cardRow(esc(c.name), esc(dkType(c)), `data-du="mnew" data-kid="${c.kid}"`)).join('') : ''}</div>`,
      m.browse ? (m.zones[0] === 'deck' ? '<button type="button" data-du="shuffle" class="flex-1 px-3 py-2.5 rounded-lg bg-slate-700 text-white text-xs font-black">덱 섞기</button>' : '') : `<button type="button" data-du="mdone" class="flex-1 px-3 py-2.5 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">고르기 완료 (${m.sel.length}장)</button>`);
  }
  if (m.type === 'lp') {
    const b = (v, t, cls) => `<button type="button" data-du="lpd" data-v="${v}" class="px-2 py-2.5 rounded-lg ${cls} text-xs font-black">${t}</button>`;
    return wrap(`${duPN(m.p)} · LP ${DU.p[m.p].lp}`, `<input data-dum="n" type="number" inputmode="numeric" value="${esc(m.n || '')}" placeholder="수치 입력" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2">
      <div class="grid grid-cols-2 gap-1.5 mb-2">${b('dmg', '입력한 만큼 데미지', 'bg-rose-600 text-white')}${b('heal', '입력한 만큼 회복', 'bg-emerald-600 text-white')}${b('half', 'LP 절반으로', 'bg-slate-700 text-white')}${b('set', '입력한 수치로 설정', 'bg-slate-700 text-white')}</div>
      <div class="grid grid-cols-4 gap-1.5">${[100, 500, 1000, 2000].map(n => b('-' + n, '-' + n, 'bg-rose-900/70 text-rose-100')).join('')}${[100, 500, 1000, 2000].map(n => b('+' + n, '+' + n, 'bg-emerald-900/70 text-emerald-100')).join('')}</div>
      <div class="grid grid-cols-2 gap-1.5 mt-3">${b('coin', '코인 토스', 'bg-slate-700 text-white')}${b('dice', '주사위', 'bg-slate-700 text-white')}</div>`);
  }
  if (m.type === 'stat') {
    const x = duFind(m.id); if (!x) return '';
    const c = x.c, b = (k, v, t) => `<button type="button" data-du="sd" data-k="${k}" data-v="${v}" class="px-1 py-2.5 rounded-lg bg-slate-700 text-white text-xs font-black">${t}</button>`;
    const line = (k, ko, cur) => `<p class="text-xs font-black text-slate-200 mt-2 mb-1">${ko} <span class="text-amber-300">${cur}</span></p><div class="grid grid-cols-6 gap-1">${[-1000, -500, -100, 100, 500, 1000].map(n => b(k, n, (n > 0 ? '+' : '') + n)).join('')}</div><div class="grid grid-cols-4 gap-1 mt-1">${b(k, 'half', '절반')}${b(k, 'dbl', '2배')}${b(k, 'zero', '0으로')}${b(k, 'reset', '원래대로')}</div>`;
    return wrap(`「${duName(c)}」 수치 변경`, (duIsMon(c) ? `<label class="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" data-dum="temp" ${m.temp ? 'checked' : ''}> 턴 종료시까지만 적용</label>` + line('atk', '공격력', duStat(c, 'atk')) + (duIsLink(c) ? '' : line('def', '수비력', duStat(c, 'def')))
      + `<p class="text-xs font-black text-slate-200 mt-2 mb-1">레벨 / 랭크 <span class="text-amber-300">${duLv(c)}</span></p><div class="grid grid-cols-4 gap-1">${b('lv', -1, '-1')}${b('lv', 1, '+1')}${b('lv', 'reset', '원래대로')}</div>` : '')
      + `<p class="text-xs font-black text-slate-200 mt-2 mb-1">카운터 <span class="text-amber-300">${c.ctr || 0}</span></p><div class="grid grid-cols-4 gap-1">${b('ctr', -1, '-1')}${b('ctr', 1, '+1')}${b('ctr', 'reset', '0으로')}</div>`,
      '<button type="button" data-du="mx" class="flex-1 px-3 py-2.5 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">닫기</button>');
  }
  if (m.type === 'log') return wrap('듀얼 기록', `<div class="flex flex-col gap-0.5">${DU.log.map(l => `<p class="text-[11px] ${/────/.test(l) ? 'text-amber-300 font-black mt-1' : 'text-slate-300'} break-keep">${esc(l)}</p>`).join('')}</div>`, '<button type="button" data-du="copylog" class="flex-1 px-3 py-2.5 rounded-lg bg-slate-700 text-white text-xs font-black">기록 복사</button>');
  if (m.type === 'token') return wrap('토큰 만들기', `<input data-dum="name" value="${esc(m.name || '토큰')}" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2" placeholder="이름">
    <div class="grid grid-cols-2 gap-2"><input data-dum="atk" type="number" value="${esc(m.atk || 0)}" class="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white" placeholder="공격력"><input data-dum="def" type="number" value="${esc(m.def || 0)}" class="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white" placeholder="수비력"></div>`,
    '<button type="button" data-du="tokgo" class="flex-1 px-3 py-2.5 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">몬스터 존에 놓기</button>');
  return body;
}
function renderDuel() {
  
  if (!DK.db) { root.innerHTML = '<p class="text-sm text-slate-400 py-10 text-center"><i class="fa-solid fa-circle-notch spin mr-2"></i>카드 목록을 불러오는 중…</p>'; dkLoad().then(() => { if (state.view === 'duel') renderDuel(); }).catch(() => { root.innerHTML = '<p class="text-sm text-rose-300 py-10 text-center">카드 목록을 불러오지 못했습니다.</p>'; }); return; }
  if (!DU || DUI.setup) { root.innerHTML = duSetupHtml(); return; }
  const pk = DUI.pick, me = DU.pov, op = duOther(me);
  const phases = DU_PH.map(([k, ko]) => `<button type="button" data-du="ph" data-v="${k}" class="flex-1 px-0.5 py-1.5 rounded text-[10px] font-black ${DU.phase === k ? 'bg-amber-500 text-ink-900' : 'bg-slate-800 text-slate-400'}">${ko}</button>`).join('');
  const msgs = DUI.msgs.slice(-6).map(m => `<p class="text-[11px] leading-relaxed break-keep ${m.t === 'err' ? 'text-rose-300' : m.t === 'warn' ? 'text-amber-300' : 'text-slate-300'}"><i class="fa-solid ${m.t === 'err' ? 'fa-circle-xmark' : m.t === 'warn' ? 'fa-triangle-exclamation' : 'fa-scale-balanced'} mr-1"></i>${esc(m.x)}</p>`).join('');
  const locks = DU.locks.map((k, i) => `<p class="text-[11px] text-amber-200 break-keep flex gap-1"><span class="flex-1"><b>${esc(duPN(k.p))}</b> · ${esc(k.text)} <span class="text-slate-500">(${esc(k.src || '')})</span></span><button type="button" data-du="unlock" data-i="${i}" class="text-slate-500"><i class="fa-solid fa-xmark"></i></button></p>`).join('');
  root.innerHTML = `<div class="flex flex-col gap-2 md:grid md:grid-cols-[clamp(300px,min(calc(100vh-450px),56vw),640px)_minmax(0,1fr)] xl:grid-cols-[clamp(300px,min(calc((100vh-450px)/1.15),48vw),640px)_minmax(0,1fr)] md:gap-4 md:items-start xl:[zoom:1.15]">
    <div class="contents md:flex flex-col gap-2 min-w-0">
    ${pk ? `<div class="sticky top-0 z-30 rounded-xl border border-emerald-500 bg-emerald-950 p-2.5 flex flex-wrap items-center gap-2"><span class="text-xs text-emerald-100 font-bold flex-1 break-keep">${esc(pk.title)} <span class="text-emerald-300">(${pk.sel.length}/${pk.max})</span></span>
      ${(pk.piles || []).map(z => `<button type="button" data-du="pkpile" data-z="${z}" class="px-2 py-1.5 rounded-lg bg-slate-700 text-white text-[11px] font-bold">${DU_ZKO[z]}에서</button>`).join('')}
      ${pk.extra ? `<button type="button" data-du="pkextra" class="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black">${esc(pk.extra.label)}</button>` : ''}
      <button type="button" data-du="pkok" ${pk.sel.length >= pk.min ? '' : 'disabled'} class="px-2.5 py-1.5 rounded-lg ${pk.sel.length >= pk.min ? 'bg-emerald-500 text-ink-900' : 'bg-slate-700 text-slate-500'} text-xs font-black">확인</button><button type="button" data-du="pkx" class="px-2.5 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-bold">취소</button></div>` : ''}
    ${duSideHtml(op)}
    ${duBoardHtml()}
    ${duSideHtml(me)}
    </div>
    <div class="contents md:flex flex-col gap-2 min-w-0 md:sticky md:top-3 md:max-h-[calc(100vh-100px)] xl:max-h-[calc((100vh-100px)/1.15)] md:overflow-y-auto">
    <div class="order-first md:order-none flex items-center gap-1.5">
      <span class="text-xs font-black text-white">${DU.turnNo}턴 · <span class="text-amber-400">${esc(duPN(DU.turn))}</span></span><span class="flex-1"></span>
      <button type="button" data-du="undo" class="px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-200" ${DUI.undo.length ? '' : 'disabled'}><i class="fa-solid fa-rotate-left mr-1"></i>되돌리기</button>
      <button type="button" data-du="showlog" class="px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-200"><i class="fa-solid fa-scroll mr-1"></i>기록</button>
      <button type="button" data-du="more" class="px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-bold text-slate-200"><i class="fa-solid fa-ellipsis"></i></button>
    </div>
    ${DUI.more ? `<div class="order-first md:order-none grid grid-cols-2 gap-1.5"><button type="button" data-du="pov" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">시점 바꾸기 (위아래 뒤집기)</button><button type="button" data-du="hide" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">${DU.hide ? '상대 패 · 세트 카드 보이기' : '상대 패 · 세트 카드 가리기'}</button><button type="button" data-du="token" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">토큰 만들기</button><button type="button" data-du="newduel" class="px-2 py-2 rounded-lg bg-rose-800 text-white text-[11px] font-bold">새 듀얼</button></div>` : ''}
    <div class="order-first md:order-none flex gap-1">${phases}<button type="button" data-du="endturn" class="px-2 py-1.5 rounded bg-sky-700 text-white text-[10px] font-black whitespace-nowrap">턴 종료</button></div>
    ${(() => { const h = duChainHtml(); if (!h) return ''; const n = DUI.trig.filter(t => !t.missed).length;
      return `<div class="${pk ? 'hidden md:flex' : 'flex'} sticky bottom-[68px] md:static z-20 flex-col gap-1 rounded-xl shadow-2xl shadow-black md:shadow-none"><button type="button" data-du="dock" class="md:hidden self-end px-2.5 py-1 rounded-full bg-slate-700 border border-slate-500 text-[10px] font-black text-white"><i class="fa-solid ${DUI.dockMin ? 'fa-chevron-up' : 'fa-chevron-down'} mr-1"></i>${DUI.dockMin ? `펼치기 · 체인 ${DU.chain.length}${n ? ' · 유발 ' + n : ''}${DU.battle ? ' · 전투' : ''}` : '접고 필드 보기'}</button><div class="${DUI.dockMin ? 'hidden md:flex' : 'flex'} max-h-[44vh] md:max-h-none overflow-y-auto flex-col gap-2">${h}</div></div>`; })()}
    <div class="rounded-xl border border-slate-700 bg-ink-800/70 p-2.5"><div class="flex items-center mb-1"><p class="text-xs font-black text-slate-200 flex-1"><i class="fa-solid fa-gavel text-amber-400 mr-1"></i>심판</p>${msgs ? '<button type="button" data-du="clrmsg" class="text-[10px] text-slate-500">지우기</button>' : ''}</div>${msgs || '<p class="text-[11px] text-slate-400 leading-relaxed break-keep">카드를 누르면 할 수 있는 행동이 나옵니다. 「?」 카드는 눌러서 무슨 카드인지 지정하고, 빈 존을 누르면 카드를 바로 놓을 수 있습니다. 룰에 맞지 않는 행동과 효과가 유발되는 순서는 여기에 안내됩니다.</p>'}</div>
    ${locks ? `<div class="rounded-xl border border-amber-800/60 bg-amber-950/20 p-2.5"><p class="text-xs font-black text-amber-300 mb-1">적용 중인 제한</p>${locks}</div>` : ''}
    <div class="rounded-xl border border-slate-800 bg-ink-800/40 p-2.5"><p class="text-[10px] font-black text-slate-500 mb-1">최근 기록</p>${DU.log.slice(-5).map(l => `<p class="text-[10px] text-slate-400 break-keep">${esc(l)}</p>`).join('')}</div>
    </div>
  </div>${duSheetHtml()}${duModalHtml()}`;
}
// ---------- 조작 ----------
function duClick(ev) {
  const t = ev.target.closest('[data-du]'); if (!t) return;
  const k = t.dataset.du, d = t.dataset, m = DUI.modal, s = DUI.setup;
  const num = (v) => Number(v);
  switch (k) {
    case 'noop': return;
    case 'first': s.first = num(d.v); renderDuel(); return;
    case 'start': duStart({ n0: s.n0, n1: s.n1, d0: s.d0 !== '' ? DK.decks[num(s.d0)] : null, d1: s.d1 !== '' ? DK.decks[num(s.d1)] : null, first: s.first, draw5: s.draw5 }); return;
    case 'resume': DUI.setup = null; renderDuel(); return;
    case 'newduel': DUI.more = false; DUI.setup = DUI.setup || { n0: DU.p[0].name, n1: DU.p[1].name, d0: '', d1: '', first: 0, draw5: true }; renderDuel(); return;
    case 'more': DUI.more = !DUI.more; renderDuel(); return;
    case 'undo': duUndo(); return;
    case 'showlog': DUI.modal = { type: 'log' }; renderDuel(); return;
    case 'copylog': navigator.clipboard && navigator.clipboard.writeText(DU.log.join('\n')); return;
    case 'pov': DU.pov = duOther(DU.pov); duAfter(false); return;
    case 'hide': DU.hide = !DU.hide; duAfter(false); return;
    case 'token': DUI.more = false; DUI.modal = { type: 'token', name: '토큰', atk: 0, def: 0, p: DU.turn }; renderDuel(); return;
    case 'tokgo': duSnap(); duToken(m.p, m.name || '토큰', num(m.atk) || 0, num(m.def) || 0, 'def'); DUI.modal = null; duAfter(false); return;
    case 'ph': duSetPhase(d.v); return;
    case 'endturn': duEndTurn(); return;
    case 'clrmsg': DUI.msgs = []; renderDuel(); return;
    case 'unlock': DU.locks.splice(num(d.i), 1); duAfter(false); return;
    case 'lp': DUI.modal = { type: 'lp', p: num(d.p), n: '' }; renderDuel(); return;
    case 'lpd': {
      const P = DU.p[m.p], n = Math.abs(Number(m.n) || 0), v = d.v;
      if (v === 'coin' || v === 'dice') { const r = v === 'coin' ? (Math.random() < 0.5 ? '앞' : '뒤') : 1 + Math.floor(Math.random() * 6); duLog(`${v === 'coin' ? '코인 토스' : '주사위'}: ${r}`); duMsg('info', `${v === 'coin' ? '코인 토스' : '주사위'} 결과: ${r}`); DUI.modal = null; duAfter(false); return; }
      duSnap();
      if (v === 'dmg') duLP(m.p, -n); else if (v === 'heal') duLP(m.p, n); else if (v === 'half') duLP(m.p, -Math.floor(P.lp / 2), '절반'); else if (v === 'set') { P.lp = n; duLog(`${duPN(m.p)}: LP = ${n}.`); } else duLP(m.p, Number(v));
      duAfter(false); return;
    }
    case 'draw': duSnap(); duDraw(num(d.p), 1); duAfter(false); return;
    case 'add': { const p = num(d.p); DUI.modal = { type: 'search', title: `${duPN(p)}의 패에 카드 추가`, q: '', done: (kid) => { duSnap(); const c = duMk(kid, p); const u = DU.p[p].hand.findIndex(x => !x.kid && !x.token); if (u >= 0) DU.p[p].hand.splice(u, 1); DU.p[p].hand.push(c); DUI.modal = null; DUI.sheet = { id: c.id }; duAfter(false); } }; renderDuel(); return; }
    case 'zone': { const p = num(d.p), z = d.z, i = num(d.i); if (DUI.pick) return; DUI.modal = { type: 'search', title: `${duPN(p)}의 ${DU_ZKO[z]}에 카드 놓기 (상황 재현)`, q: '', done: (kid) => { duSnap(); const c = duMk(kid, p, { turn: DU.turnNo - 1 }); if (z === 'emz') DU.emz[i] = c; else if (z === 'fz') DU.p[p].fz = c; else DU.p[p][z][i] = c; duLog(`${duPN(p)}의 ${DU_ZKO[z]}에 「${duName(c)}」을(를) 놓았습니다 (직접 배치).`); DUI.modal = null; duAfter(false); } }; renderDuel(); return; }
    case 'pile': DUI.modal = { type: 'pile', browse: true, title: DU_ZKO[d.z], p: num(d.p), zones: [d.z], sel: [], q: '' }; renderDuel(); return;
    case 'shuffle': duSnap(); duShuffle(DU.p[m.p].deck); duLog(`${duPN(m.p)}: 덱을 섞었습니다.`); DUI.modal = null; duAfter(false); return;
    case 'card': {
      const id = num(d.id), x = duFind(id); if (!x) return;
      const pk = DUI.pick;
      if (pk) { if (!pk.ok(x)) return; const i = pk.sel.indexOf(id); if (i >= 0) pk.sel.splice(i, 1); else { if (pk.sel.length >= pk.max) pk.sel.shift(); pk.sel.push(id); } if (pk.max === 1 && pk.min === 1 && pk.sel.length === 1) { DUI.pick = null; pk.done(pk.sel); return; } renderDuel(); return; }
      DUI.sheet = { id }; renderDuel(); return;
    }
    case 'sheetbg': if (ev.target === t) { DUI.sheet = null; renderDuel(); } return;
    case 'sheetx': DUI.sheet = null; renderDuel(); return;
    case 'act': duAct(d.k, num(d.id)); return;
    case 'pkok': { const pk = DUI.pick; DUI.pick = null; pk.done(pk.sel); return; }
    case 'pkx': DUI.pick = null; duAfter(false); return;
    case 'pkextra': { const pk = DUI.pick; DUI.pick = null; pk.extra.go(); return; }
    case 'pkpile': { const pk = DUI.pick; DUI.modal = { type: 'pile', title: pk.title, p: DU.pov, zones: [d.z], both: true, sel: [], q: '', pickFor: true, done: (ids) => { ids.forEach(id => { if (!pk.sel.includes(id)) pk.sel.push(id); }); while (pk.sel.length > pk.max) pk.sel.shift(); renderDuel(); } }; renderDuel(); return; }
    case 'mx': DUI.modal = null; renderDuel(); return;
    case 'mgo': { const go = m.go; DUI.modal = null; go(); return; }
    case 'mopt': { const f = m.done; DUI.modal = null; f(d.v); return; }
    case 'mkid': { const f = m.done; f(num(d.kid)); return; }
    case 'mnew': { duSnap(); const c = duMk(num(d.kid), m.p); DU.p[m.p][m.zones[0]].push(c); if (m.browse) { DUI.modal = null; DUI.sheet = { id: c.id }; } else m.sel.push(c.id); m.q = ''; duAfter(false); return; }
    case 'mcard': { const id = num(d.id); if (m.browse) { DUI.modal = null; DUI.sheet = { id }; renderDuel(); return; } const i = m.sel.indexOf(id); if (i >= 0) m.sel.splice(i, 1); else m.sel.push(id); renderDuel(); return; }
    case 'mdone': { const f = m.done, ids = m.sel.slice(); DUI.modal = null; f(ids); if (DUI.modal == null && !DU.res) duAfter(); else renderDuel(); return; }
    case 'sd': {
      const x = duFind(m.id); if (!x) return; const c = x.c, kk = d.k, v = d.v;
      duSnap();
      if (kk === 'ctr') c.ctr = v === 'reset' ? 0 : Math.max(0, (c.ctr || 0) + Number(v));
      else if (v === 'reset') { if (c.mod) delete c.mod[kk]; }
      else if (kk === 'lv') duMod(c, 'lv', Number(v), null, false);
      else if (v === 'half') duMod(c, kk, null, Math.ceil(duStat(c, kk) / 2), false);
      else if (v === 'dbl') duMod(c, kk, null, duStat(c, kk) * 2, false);
      else if (v === 'zero') duMod(c, kk, null, 0, false);
      else duMod(c, kk, Number(v), null, !!m.temp);
      duAfter(false); return;
    }
    case 'dock': DUI.dockMin = !DUI.dockMin; renderDuel(); return;
    case 'pass': duPass(); return;
    case 'resolve': duResolveStart(); return;
    case 'resnext': duResNext(); return;
    case 'step': duRunSteps(num(d.i)); return;
    case 'stepall': duRunSteps(null); return;
    case 'calc': duBattleCalc(); return;
    case 'noatk': duSnap(); DU.battle = null; DU.ev = null; duLog('공격을 취소했습니다.'); duAfter(false); return;
    case 'trig': { const tr = DUI.trig[num(d.i)]; if (!tr) return; const before = DUI.trig.slice(0, num(d.i)).filter(x => !x.missed && !x.opt && !x.respond && x.g < tr.g); if (before.length) duMsg('warn', '먼저 체인에 올려야 하는 강제 효과가 남아 있습니다. 강제 효과를 먼저 발동하는 것이 올바른 순서입니다.'); duActivate(tr.cid, tr.eff, { segoc: !tr.respond, trig: true }); return; }
    case 'trigskip': DUI.trig.splice(num(d.i), 1); renderDuel(); return;
  }
}
function duInput(ev) {
  const t = ev.target;
  if (t.dataset.dus && DUI.setup) { DUI.setup[t.dataset.dus] = t.type === 'checkbox' ? t.checked : t.value; return; }
  if (t.dataset.dum && DUI.modal) {
    const m = DUI.modal; m[t.dataset.dum] = t.type === 'checkbox' ? t.checked : t.value;
    if (t.dataset.dum === 'q') { clearTimeout(duInput.tm); duInput.tm = setTimeout(() => { renderDuel(); const el = $('#viewDuel [data-dum="q"]'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 250); }
  }
}
duLoadSaved();
root.addEventListener('click', duClick);
root.addEventListener('input', duInput);
root.addEventListener('change', duInput);
return { version: VERSION, render: renderDuel, get DU() { return DU; }, DUI, duStart, duFind, duAll, duActivate, duSummon, duAct, duJudge, duSteps, renderDuel, duRunSteps, duEndTurn, duSetPhase, duPass, duResolveStart, duResNext, duLP, duDraw, duStat, duLv, duOptKey, duEffs, resolvePart };

}
global.YGODuel = { version: VERSION, requires: REQUIRES, init };
})(window);
