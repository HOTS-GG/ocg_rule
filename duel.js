// YGO 저지 봇 — 듀얼 보드 모듈
// 코어(index.html)와는 init(core, root)로 넘겨받는 이름만으로 연결된다.
//  - REQUIRES: 코어가 넘겨줘야 하는 이름. 하나라도 없으면 init 이 오류를 던지고, 코어는 안내문만 보여준다.
//  - 반환값: { version, render(), ... } — 코어는 render() 만 부른다.
//  - 저장 형식(localStorage 'ygo_duel_v1')이 바뀌면 SAVE_VERSION 을 올린다.
(function (global) {
const VERSION = 1;
const REQUIRES = ["$", "CH", "DK", "KIND_KO", "PHASE_KO", "actZone", "analyze", "cardCache", "cardName", "costSpec", "dkImg", "dkLoad", "dkType", "effectsOf", "esc", "go", "goCard", "loadCard", "norm", "postTriggers", "resolvePart", "simulate", "state", "store", "targetSpec", "validateChain", "validateOut"];
function init(core, root) {
const missing = REQUIRES.filter(k => core[k] === undefined);
if (missing.length) throw new Error('듀얼 보드: 코어에 필요한 기능이 없습니다 — ' + missing.join(', '));
const { $, CH, DK, KIND_KO, PHASE_KO, actZone, analyze, cardCache, cardName, costSpec, dkImg, dkLoad, dkType, effectsOf, esc, go, goCard, loadCard, norm, postTriggers, resolvePart, simulate, state, store, targetSpec, validateChain, validateOut } = core;
// 듀얼 보드: 처음부터 진행하는 듀얼 (실제 듀얼 기록 · 혼자 연습 · 상황 재현)
//  - 덱 리스트가 없어도 동작: 카드를 검색해 어느 존에든 놓을 수 있고, 모르는 카드는 「?」로 둔다
//  - 판정은 체인 빌더의 엔진(validateChain · simulate · postTriggers)을 그대로 쓴다
// ======================================================================
const DU_KEY = 'ygo_duel_v1';
const DU_PH = [['draw', '드로우'], ['standby', '스탠바이'], ['main1', '메인 1'], ['battle', '배틀'], ['main2', '메인 2'], ['end', '엔드']];
const DU_ZKO = { hand: '패', deck: '덱', gy: '묘지', ban: '제외', extra: '엑스트라 덱', mz: '몬스터 존', st: '마법 & 함정 존', fz: '필드 존', emz: '엑스트라 몬스터 존' };
const duP = (name) => ({ name, lp: 8000, deck: [], hand: [], gy: [], ban: [], extra: [], mz: [null, null, null, null, null], st: [null, null, null, null, null], fz: null, noList: true });
let DU = null;
const DUI = { sheet: null, pick: null, modal: null, msgs: [], undo: [], setup: null, trig: [], rules: [] };
const duPN = (p) => DU.p[p].name;
const duOther = (p) => 1 - p;
const duCtrl = (p) => p === 0 ? 'me' : 'opp';

// 「유발된 효과」 목록과 아직 따지지 않은 사건도 듀얼 상태와 함께 저장한다 (되돌리기 · 새로고침 뒤에도 유발된 효과가 남도록)
const duPack = () => JSON.stringify(Object.assign({}, DU, { _trig: DUI.trig || [], _evq: DUI.evq || [], _rules: DUI.rules || [] }));
function duUnpack(s) { DUI.trig = s._trig || []; DUI.evq = s._evq || []; DUI.rules = s._rules || []; delete s._trig; delete s._evq; delete s._rules; return s; }
function duSave() {
  if (!DU) { store.set(DU_KEY, ''); return; }
  store.set(DU_KEY, duPack());
}
function duLoadSaved() {
  try { const s = JSON.parse(store.get(DU_KEY) || 'null'); if (s && s.p && s.p.length === 2) DU = duUnpack(s); } catch {}
}
function duSnap() { DUI.undo.push(duPack()); if (DUI.undo.length > 40) DUI.undo.shift(); }
function duUndo() { const s = DUI.undo.pop(); if (!s) return; DU = duUnpack(JSON.parse(s)); DUI.steps = null; DUI.sheet = DUI.pick = DUI.modal = null; DUI.msgs = [{ t: 'info', x: '한 단계 되돌렸습니다.' }]; duAfter(false); }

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
const duIsExtra = (c) => duTypes(c).some(t => ['융합', '싱크로', '엑시즈', '링크'].includes(t));
const duIsLink = (c) => duTypes(c).includes('링크');
const duIsXyz = (c) => duTypes(c).includes('엑시즈');
const duBase = (c, k) => c.token ? (c[k + '0'] || 0) : Number((duRow(c.kid) || {})[k]) || 0;
const duStat = (c, k) => {
  const b = duBase(c, k), m = (c.mod && c.mod[k]) || {}, a = duAuraOf(c);
  const base = m.tset != null ? m.tset : m.set != null ? m.set : (a && a.set[k] != null ? a.set[k] : b);
  return Math.max(0, Math.round(base * (a && a.mul[k] != null ? a.mul[k] : 1)) + (m.d || 0) + (m.t || 0) + (a ? a[k] : 0));
};
const duLv = (c) => { const a = duAuraOf(c); return Math.max(0, (a && a.set.lv != null ? a.set.lv : duBase(c, 'lv')) + ((c.mod && c.mod.lv && (c.mod.lv.d || 0)) || 0) + (a ? a.lv : 0)); };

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
  duAuraClear();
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
  if (zz === 'ban') DU.tb = (DU.tb || 0) + 1;
  if (!duOnField(zz)) {
    // 엑시즈 소재는 주인의 묘지로
    (c.mats || []).forEach(mc => { DU.p[mc.own].gy.push(Object.assign(mc, { face: 'up' })); });
    if (fromField && c.eq && duMiscHas(c, 'hostDies')) (DU.pend = DU.pend || []).push(c.eq);
    if (fromField && c.face !== 'down' && !c.token && zz !== 'ban' && duMiscHas(c, 'banLeave')) { zz = 'ban'; duLog(`「${duName(c)}」: 필드에서 벗어나므로 제외됩니다.`); }
    // 펜듈럼 몬스터는 필드에서 묘지로 가는 대신 엑스트라 덱에 앞면 표시로 들어간다
    const toExtra = fromField && zz === 'gy' && !c.token && duIsPend(c);
    if (toExtra) zz = 'extra';
    const keep = { id: c.id, kid: c.kid, own: c.own, ctrl: c.own, face: zz === 'deck' || zz === 'extra' || zz === 'hand' ? 'up' : (opt.face || 'up'), pos: 'atk' };
    if ((zz === 'gy' || zz === 'ban') && c.proper) keep.proper = true;   // 정규 소환된 적이 있는지는 묘지 · 제외 상태에서도 기억한다
    if (toExtra) { keep.fu = true; duLog(`「${duName(c)}」: 펜듈럼 몬스터이므로 묘지 대신 엑스트라 덱에 앞면 표시로 들어갑니다.`); }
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
    if (!fromField) { c.turn = DU.turnNo; c.fromZ = f.z; delete c.eq; delete c.fu; delete c.pz; }
    if (zz === 'emz') DU.emz[idx] = c;
    else if (zz === 'fz') { const old = DU.p[p].fz; DU.p[p].fz = c; if (old) { DU.p[old.own].gy.push({ id: old.id, kid: old.kid, own: old.own, ctrl: old.own, face: 'up', pos: 'atk' }); duLog(`${duPN(p)}의 필드 존에 있던 「${duName(old)}」은(는) 묘지로 보내졌습니다.`); } }
    else DU.p[p][zz][idx] = c;
  }
  return true;
}
// 장착 대상이 필드를 벗어났거나 뒷면이 된 장착 카드는 룰에 의해 파괴
function duCleanup() {
  let again = true, guard = 0;
  while (again) {
    again = false;
    for (const x of duAll()) {
      if (!duOnField(x.z) || !x.c.eq) continue;
      const h = duFind(x.c.eq);
      if (!h || !(h.z === 'mz' || h.z === 'emz') || h.c.face === 'down') { const nm = duName(x.c); duMove(x.c.id, 'gy'); duLog(`「${nm}」: 장착 대상이 없어져 룰에 의해 파괴되었습니다.`); again = true; break; }
    }
    if (!again && guard++ < 30 && duMaintain()) { duAuraClear(); again = true; }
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
  DUI.rules = []; DUI.trig = [];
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
  return duAll().filter(x => x.c.kid && x.z !== 'deck' && (x.z !== 'extra' || x.c.fu) && duM(x.c.kid)).map(x => ({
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
function duEv(type, c, x) {
  if (c && c.kid && DU) {
    const AS = { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link', '의식': 'ritual', '펜듈럼': 'pendulum' };
    const base = { cid: c.id, kid: c.kid, own: c.own, ctrl: c.ctrl, up: c.face !== 'down', pos: c.pos };
    if (type === 'summon') { const sub = x && x.sub, kinds = x && x.flipOnly ? ['flipped'] : sub === 'special' ? ['ss'].concat(AS[x.as] ? [AS[x.as]] : []) : sub === 'flip' ? ['flip', 'flipped'] : ['ns'].concat(c.adv ? ['adv'] : []); duFact(Object.assign({ k: 'summon', kinds, from: c.fromZ || null }, base)); }
    else if (type === 'attackDecl') duFact(Object.assign({ k: 'attack', direct: !!(x && x.direct) }, base));
    else if (type === 'battleWin') duFact(Object.assign({ k: 'battleDestroy', cause: 'battle' }, base));
    else if (type === 'battleDmg' && !(x && x.effect)) duFact(Object.assign({ k: 'battleDamage', cause: 'battle' }, base));
  }
  if (c && c.kid && type === 'summon' && DU && !(x && x.flipOnly)) { const sub = x && x.sub; (DU.slog = DU.slog || []).push({ cid: c.id, kid: c.kid, p: c.ctrl, kind: sub === 'special' ? 'ss' : sub === 'flip' ? 'flip' : 'ns', from: c.fromZ || null, turn: DU.turnNo }); }
  if (c && c.kid && type === 'summon') { try { duRuleEv({ ev: 'summon', cid: c.id, flip: !!(x && (x.sub === 'flip' || x.flipOnly)) }); } catch (e) {} } if (!c || !c.kid) return; (DUI.evq = DUI.evq || []).push(Object.assign({ type, cid: c.id }, x || {})); }
function duTrigScan(phaseOnly) {
  const evq = DUI.evq || []; DUI.evq = [];
  const nf = (DU.facts || []).slice(DU.factsSeen || 0); DU.factsSeen = (DU.facts || []).length;
  if (!evq.length && !phaseOnly && !nf.length) return;
  const before = new Set(DUI.trig.map(x => x.cid + ':' + x.eff));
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
  // 효과 정리 파일로 정할 수 있는 유발 효과는 파일의 판정을 따른다: 맞으면 올리고, 아니면 이번에 코어가 올린 것을 내린다
  let ft = new Map(); try { ft = duFileTrig(nf); } catch (er) { ft = new Map(); }
  for (const [key, r] of ft) {
    const has = DUI.trig.some(x => x.cid + ':' + x.eff === key);
    if (r.yes && !has && !used.has(key)) { const k2 = duOptKey(duFind(r.cid).c, r.e); if (k2 && DU.used[k2]) continue; DUI.trig.push({ cid: r.cid, eff: r.eff, p: r.p, opt: !!r.d.opt, missed: false, respond: false, reason: '', label: r.e.label, text: r.e.text, src: 'file' }); }
    else if (r.yes && has) { const x = DUI.trig.find(y => y.cid + ':' + y.eff === key); if (x) x.src = 'file'; }
    else if (!r.yes && has && !before.has(key)) DUI.trig = DUI.trig.filter(x => x.cid + ':' + x.eff !== key);
  }
  // 턴 플레이어 강제 → 비턴 플레이어 강제 → 턴 플레이어 임의 → 비턴 플레이어 임의
  const g = (t) => (t.respond ? 4 : (t.opt ? 2 : 0) + (t.p === DU.turn ? 0 : 1));
  DUI.trig.sort((a, b) => g(a) - g(b));
  DUI.trig.forEach(t => { t.g = g(t); });
}

// ---------- 룰 점검 ----------
const duMain = () => DU.phase === 'main1' || DU.phase === 'main2';
const duLockHit = (p, re) => DU.locks.concat(duAuras().locks).filter(k => k.p === p && re.test(k.text));
function duCheckSummon(c, p, kind, ctx) {
  const r = { err: [], warn: [], proper: false };
  if (kind === 'ns' || kind === 'mset') {
    if (p !== DU.turn) r.err.push('일반 소환 / 세트는 자신의 턴에만 할 수 있습니다.');
    if (!duMain()) r.err.push('일반 소환 / 세트는 메인 페이즈에만 할 수 있습니다.');
    if (DU.chain.length) r.err.push('체인 처리 중에는 일반 소환할 수 없습니다.');
    if (DU.ns >= 1 && !duExtraNS(c, p, false)) r.err.push('이번 턴에는 이미 일반 소환 / 세트를 했습니다 (1턴에 1번). 추가 일반 소환 효과가 적용 중이라면 그대로 진행하세요.');
    if (kind === 'ns') r.err.push(...duLimitCheck(c, p));
    r.err.push(...duSumCheck(c, p, { how: 'ns' }).err, ...duLockCheck(p, 'ns', c, 'hand'));
    r.proper = true;
  } else {
    const f = duFind(c.id), cx = Object.assign({ how: 'effect', from: f ? f.z : null, src: duResSrc(), ignore: /소환 조건을 무시/.test(duResText()) }, ctx || {});
    const sc = duSumCheck(c, p, cx);
    r.err.push(...sc.err, ...duLockCheck(p, 'ss', c, cx.from), ...duLimitCheck(c, p)); r.warn.push(...sc.warn); r.proper = sc.proper;
    if (cx.how === 'effect' && !cx.ignore && !sc.err.length) duMisc(c).filter(y => y.kind === 'sumCond').forEach(y => r.warn.push(`「${duName(c)}」의 소환 조건을 직접 확인하세요: ${y.text}`));
  }
  return r;
}
const duTributes = (c) => { const lv = duLv(c); return lv >= 7 ? 2 : lv >= 5 ? 1 : 0; };

// ---------- 행동 ----------
// 기본 규칙: 융합 · 싱크로 · 엑시즈 · 링크 몬스터는 패 · 메인 덱에 있을 수 없고, 그 밖의 카드는 엑스트라 덱에 뒷면으로 있을 수 없다
function duZoneFix() {
  if (!DU) return;
  DU.p.forEach((P, p) => {
    for (const z of ['hand', 'deck']) for (let i = P[z].length - 1; i >= 0; i--) { const c = P[z][i]; if (!c.kid || c.token || !duM(c.kid) || !duIsExtra(c)) continue; P[z].splice(i, 1); c.face = 'up'; delete c.fu; DU.p[c.own].extra.push(c); duMsg('warn', `「${duName(c)}」은(는) ${DU_EXKO[duExKind(c)] || '엑스트라 덱'} 몬스터이므로 ${z === 'hand' ? '패' : '메인 덱'}에 둘 수 없습니다. 엑스트라 덱으로 옮겼습니다.`); }
    for (let i = P.extra.length - 1; i >= 0; i--) { const c = P.extra[i]; if (!c.kid || !duM(c.kid) || duIsExtra(c) || (c.fu && duIsPend(c))) continue; P.extra.splice(i, 1); delete c.fu; DU.p[c.own].deck.push(c); duMsg('warn', `「${duName(c)}」은(는) 엑스트라 덱에 넣을 수 없는 카드입니다. 메인 덱으로 옮겼습니다.`); }
  });
}
function duNeedIdent() {
  if (!DU || (DUI.modal && DUI.modal.type === 'search')) return;
  const u = duAll().find(y => !y.c.kid && !y.c.token && (y.z === 'gy' || (y.z === 'ban' && y.c.face !== 'down') || (duOnField(y.z) && y.c.face !== 'down') || (y.z === 'extra' && y.c.fu)));
  if (!u) return;
  const prev = DUI.modal;
  DUI.modal = { type: 'search', must: true, title: `${duPN(u.c.own)}의 ${DU_ZKO[u.z] || '필드'}에 공개된 카드가 무엇인지 지정하세요 (지정할 때까지 진행할 수 없습니다)`, q: '', done: (kid) => { u.c.kid = kid; DUI.modal = prev || null; duLog(`${duPN(u.c.own)}의 카드가 「${duName(u.c)}」(으)로 확인되었습니다.`); duAfter(); } };
}
function duAfter(scan) {
  duAuraClear();
  duZoneFix();
  duNeedIdent();
  if (DU && DU.locks.some(k => k.until === 'resp') && !(DU.ev && DU.ev.type === 'summoned' && !DU.chain.length && !DU.res)) DU.locks = DU.locks.filter(k => k.until !== 'resp');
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
  if (opt.noTrib && duTributes(c)) {
    const fr = duSumRule(c).freeNs;
    if (!fr.length) chk.err.push(`「${duName(c)}」에는 릴리스 없이 일반 소환할 수 있다는 효과가 없습니다. 다른 카드의 효과로 가능한 경우만 진행하세요.`);
    else if (!fr.some(x => !x.cond || (x.fn && x.fn(p, c)))) { const u = fr.find(x => x.cond && !x.fn); if (u) chk.warn.push(`릴리스 없이 일반 소환하는 조건을 직접 확인하세요: ${u.cond}`); else chk.err.push(`릴리스 없이 일반 소환하는 조건을 만족하지 않습니다: ${fr.map(x => x.cond).join(' / ')}`); }
  }
  const go = () => {
    duSnap();
    const need = (kind === 'ns' || kind === 'mset') && !opt.noTrib ? duTributes(c) : 0;
    const fin = (tribs) => {
      if ((tribs || []).length) { c.adv = true; c.trib = tribs.map(t => ((duFind(t) || { c: {} }).c.kid)).filter(Boolean); }
      (tribs || []).forEach(tid => { const t = duFind(tid); if (t) { const nm = duName(t.c); duEv('release', t.c, { fromField: true, by: duCtrl(p) }); duMove(tid, 'gy'); duEv('gy', t.c, { fromField: true }); duLog(`${duPN(p)}: 「${nm}」을(를) 릴리스.`); } });
      const down = kind === 'mset';
      duZoneAsk(c, p, 'mz', (zn) => {
      if (!duMove(id, zn ? zn.z : 'mz', { p, i: zn ? zn.i : undefined, face: down ? 'down' : 'up', pos: down || opt.pos === 'def' ? 'def' : 'atk' })) { duAfter(false); return; }
      if (duIsLink(c)) c.pos = 'atk';
      if (kind === 'ns' || kind === 'mset') { if (DU.ns >= 1) duExtraNS(c, p, true); DU.ns++; }
      c.sum = kind; c.sumTurn = DU.turnNo; c.proper = true;
      const ko = { ns: '일반 소환', mset: '세트', ss: '특수 소환', flip: '반전 소환' }[kind];
      duLog(`${duPN(p)}: 「${down ? '몬스터' : duName(c)}」을(를) ${ko}${need ? ' (어드밴스 소환)' : ''}.`);
      if (!down) {
        const as = kind === 'ss' && f.z === 'extra' ? duTypes(c).find(t => ['융합', '싱크로', '엑시즈', '링크'].includes(t)) : null;
        duEv('summon', c, { sub: kind === 'ns' ? 'normal' : kind === 'flip' ? 'flip' : 'special', as, by: duCtrl(p) });
        DU.ev = { type: 'summoned', sub: kind === 'ns' ? 'normal' : kind === 'flip' ? 'flip' : 'special', ctrl: duCtrl(p), kid: c.kid };
        if (kind === 'ns' && duMiscHas(c, 'nsNoTrap')) [0, 1].forEach(q => DU.locks.push({ p: q, text: '이 카드가 일반 소환에 성공했을 때, 함정 카드를 발동할 수 없다.', turn: DU.turnNo, until: 'resp', src: duName(c) }));
        duMsg('info', `「${duName(c)}」의 ${ko}에 성공했습니다. 소환에 성공했을 때 발동하는 효과와 스펠 스피드 2 이상의 효과를 발동할 수 있습니다. 턴 플레이어부터 우선권을 가집니다.`);
      }
      DU.prio = DU.turn; DU.passes = 0;
      duAfter();
      });
    };
    if (need) {
      const wt0 = (y) => Math.max(1, ...(duMiscHas(y, 'dblTrib') || []).filter(r => duPred(r.ph)(c)).map(r => r.n));
      const have = duMons(p).reduce((a, x) => a + wt0(x.c), 0);
      if (have < need) { duMsg('err', `레벨 ${duLv(c)} 몬스터의 일반 소환에는 릴리스가 ${need}장 필요합니다. (릴리스 없이 내는 효과라면 「릴리스 없이」를 고르세요)`); DUI.undo.pop(); duAfter(false); return; }
      // 「~ 몬스터를 어드밴스 소환할 경우, 이 카드는 2장만큼의 릴리스로 할 수 있다」
      const wt = (y) => Math.max(1, ...(duMiscHas(y, 'dblTrib') || []).filter(r => duPred(r.ph)(c)).map(r => r.n));
      const dbl = need > 1 && duMons(p).some(x => wt(x.c) > 1);
      DUI.pick = { title: `릴리스할 몬스터 ${need}장을 고르세요 (레벨 ${duLv(c)})${dbl ? ' — 2장만큼으로 쓸 수 있는 몬스터가 있습니다' : ''}`, max: need, min: dbl ? 1 : need, sel: [], many: true, ok: (x) => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl === p && !duMiscHas(x.c, 'noRelease'),
        done: (ids) => { const ws = ids.map(id => wt(duFind(id).c)), sum = ws.reduce((a, b) => a + b, 0); if (sum < need) { duMsg('err', `릴리스가 부족합니다 (필요 ${need}장분, 고른 것 ${sum}장분).`); duAfter(false); return; } if (ids.length > 1 && ws.some(v => sum - v >= need)) { duMsg('err', '필요 이상으로 릴리스하고 있습니다. 다시 고르세요.'); duAfter(false); return; } fin(ids); } };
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
// ---------- 일어난 일의 기록 (facts) ----------
// 카드의 이동 · 소환 · 공격 · 전투 결과를 「누가 · 어디서 → 어디로 · 어떤 방법으로 · 무엇 때문에 · 무엇에 쓰여서」까지 남긴다.
// 효과 정리 파일의 사건 조건(when 의 event / happened)은 이 기록에 대어 판정한다. 최근 두 턴 분을 보관한다.
//   cause: 'battle' | 'effect' | 'cost' | 'material' | 없음(직접 옮김 — 모르는 것으로 보고 조건에 걸리지 않게 한다)
function duFact(o) {
  if (!DU) return;
  DU.facts = DU.facts || [];
  const l = DU.res ? DU.chain[DU.res.i] : null, f = { turn: DU.turnNo };
  if (l && !o.cause) { f.cause = 'effect'; f.byCid = l.cid; f.byKid = l.kid; f.byP = l.p; }
  DU.facts.push(Object.assign(f, o));
}
function duSend(id, how, opt = {}) {
  const f = duFind(id); if (!f) return;
  const c = f.c, nm = c.face === 'down' && duOnField(f.z) ? duName(c) : duName(c), fromField = duOnField(f.z);
  const z = how === 'banish' ? 'ban' : how === 'hand' ? 'hand' : how === 'deck' || how === 'deckB' ? 'deck' : how === 'extra' ? 'extra' : 'gy';
  const by = opt.by != null ? duCtrl(opt.by) : undefined;
  const ko = { destroy: '파괴', release: '릴리스', discard: '버림', send: '묘지로 보냄', banish: '제외', hand: '패로', deck: '덱으로', deckB: '덱 맨 아래로', extra: '엑스트라 덱으로' }[how];
  const ctrlWas = c.ctrl, kidWas = c.kid, upWas = c.face !== 'down';
  if (!duMove(id, z, { bottom: how === 'deckB', face: opt.face })) return;
  if (kidWas) (DU.tlog = DU.tlog || []).push({ how, to: z, from: f.z, cid: c.id, kid: kidWas, ctrl: ctrlWas, own: c.own, fromField, up: upWas, turn: DU.turnNo });
  if (kidWas) { const now = duFind(id); duFact(Object.assign({ k: 'move', cid: c.id, kid: kidWas, own: c.own, ctrl: ctrlWas, from: f.z, fromField, to: now ? now.z : null, how, up: upWas }, opt.battle ? { cause: 'battle' } : opt.cause ? { cause: opt.cause } : {}, opt.as ? { as: opt.as } : {}, opt.by != null && !DU.res ? { byP: opt.by } : {})); }
  duLog(`「${nm}」: ${DU_ZKO[f.z]} → ${ko}.`);
  if (how === 'destroy') duEv('destroy', c, { fromField, by, battle: !!opt.battle });
  if (how === 'release') duEv('release', c, { fromField, by });
  if (how === 'discard') duEv('discard', c, { fromField: false, by });
  if (z === 'gy') duEv('gy', c, { fromField, by });
  if (z === 'ban') duEv('banish', c, { fromField, by });
  if (z === 'hand') duEv(f.z === 'deck' ? 'search' : 'hand', c, { fromField, by });
  if (z === 'deck' || z === 'extra') duEv('deck', c, { fromField, by });
  if (fromField) { try { duRuleEv({ ev: 'leave', cid: id, how: how === 'send' ? 'gy' : how === 'discard' ? 'gy' : how === 'deckB' ? 'deck' : how, card: c }); } catch (e) {} }
  if (fromField && !DU.chain.length && !DU.res) DU.ev = null;
  return ctrlWas;
}
function duDraw(p, n = 1) {
  const P = DU.p[p], got = [];
  for (let i = 0; i < n; i++) {
    if (P.noList) { const c = duMk(null, p); P.hand.push(c); got.push(c); }
    else if (P.deck.length) { const c = P.deck.shift(); P.hand.push(c); got.push(c); if (c.kid) duFact({ k: 'move', cid: c.id, kid: c.kid, own: c.own, ctrl: c.own, from: 'deck', fromField: false, to: 'hand', how: 'draw', up: false }); }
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
  { const bl = ph === 'battle' ? DU.locks.find(k => k.p === DU.turn && k.lk && k.lk.what.includes('battlePhase')) : null; if (bl) { duMsg('err', `배틀 페이즈를 실행할 수 없습니다 (${bl.src || '효과'}): ${bl.text}`); duAfter(false); return; } }
  if (ph === 'main2' && DU.phase !== 'battle') { duMsg('err', '메인 페이즈 2는 배틀 페이즈를 실행한 턴에만 있습니다.'); duAfter(false); return; }
  duSnap();
  if (DU.phase === 'battle' && ph !== 'battle') duBattleEnd();
  DU.phase = ph; DU.battle = null; DU.ev = { type: 'phase' }; DU.prio = DU.turn; DU.passes = 0; DUI.trig = [];
  duLog(`${PHASE_KO[ph]} 시작.`);
  if (ph === 'standby' || ph === 'end') duAccum({ ev: 'phase', ph });
  if (ph === 'standby') duUpkeep();
  if (ph === 'standby' || ph === 'end') duPhaseLP(ph);
  duRuleEv({ ev: 'phase', ph });
  if (ph === 'draw') {
    if (DU.turnNo === 1) duMsg('info', '선공 첫 턴에는 드로우 페이즈의 일반 드로우를 하지 않습니다.');
    else duDraw(DU.turn, 1);
  }
  // 「엔드 페이즈까지 컨트롤을 얻는다」: 엔드 페이즈에 원래 컨트롤러에게 돌아간다
  if (ph === 'end' && (DU.ctlBack || []).length) { DU.ctlBack.filter(b => b.turn === DU.turnNo).forEach(b => { const y = duFind(b.cid); if (y && (y.z === 'mz' || y.z === 'emz') && y.c.ctrl !== b.to) { duControl(b.cid, b.to); duMsg('info', `「${duName(y.c)}」의 컨트롤이 ${duPN(b.to)}에게 돌아갑니다 (엔드 페이즈까지의 컨트롤).`); } }); DU.ctlBack = DU.ctlBack.filter(b => b.turn !== DU.turnNo); }
  if (ph === 'end') { const n = DU.p[DU.turn].hand.length; if (n > 6) duMsg('warn', `엔드 페이즈: ${duPN(DU.turn)}의 패가 ${n}장입니다. 턴을 끝낼 때 6장이 되도록 ${n - 6}장을 버려야 합니다.`); }
  duTrigScan(true);
  duAfter(false);
}
function duEndTurn() {
  if (DU.chain.length || DU.res) { duMsg('err', '체인 처리가 끝나야 턴을 넘길 수 있습니다.'); duAfter(false); return; }
  const n = DU.p[DU.turn].hand.length;
  if (n > 6 && !duEndTurn.skip) {
    const tp = DU.turn;
    DUI.pick = { title: `${duPN(tp)}의 패가 ${n}장입니다. 6장이 되도록 버릴 카드 ${n - 6}장을 고르세요`, max: n - 6, min: n - 6, sel: [], many: true, ok: (y) => y.z === 'hand' && y.c.own === tp,
      done: (ids) => { duSnap(); ids.forEach(id => duSend(id, 'discard', { by: tp, rule: true })); duLog(`${duPN(tp)}: 패 매수 제한으로 ${ids.length}장을 버렸습니다.`); duEndTurn(); },
      extra: { label: '버리지 않고 넘기기', go: () => { duEndTurn.skip = true; duEndTurn(); duEndTurn.skip = false; } } };
    renderDuel(); return;
  }
  duSnap();
  // 「턴 종료시까지」 적용되던 수치·제한을 되돌린다
  for (const x of duAll()) { const m = x.c.mod; if (m) for (const k of Object.keys(m)) { m[k].t = 0; delete m[k].tset; } }
  DU.locks = DU.locks.filter(k => k.until === 'duel' || (k.until === 'next' && k.turn === DU.turnNo));
  if (DU.phase === 'battle') duBattleEnd();
  DU.tb = 0; DU.atkN = 0; DU.atkT = {}; DUI.rules = [];
  DU.turn = duOther(DU.turn); DU.turnNo++; DU.tlog = []; DU.slog = []; DU.facts = (DU.facts || []).filter(t => t.turn >= DU.turnNo - 1); DU.factsSeen = DU.facts.length; DU.ns = 0; DU.used = {}; DU.atkd = {}; DU.posd = {}; DU.battle = null; DU.ev = null; DUI.trig = [];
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
  if (a.face === 'down' || (a.pos !== 'atk' && !duMiscHas(a, 'defAtk'))) chk.err.push('앞면 공격 표시 몬스터만 공격할 수 있습니다.');
  const allA = duMiscHas(a, 'allAtk'), nst = duMiscHas(a, 'noAtkSumTurn');
  if (nst && nst.some(r => (a.sumTurn === DU.turnNo && (a.sum === 'ns' ? r.ns : (a.sum && a.sum !== 'mset' ? r.ss : false))) || (a.flipT === DU.turnNo && r.flip))) chk.err.push(`「${duName(a)}」은(는) 소환한 턴에는 공격할 수 없습니다.`);
  if (allA && DU.atkd[a.id] && !duMons(duOther(p)).length) chk.err.push(`「${duName(a)}」은(는) 상대 몬스터 전부에 공격할 수 있을 뿐, 이미 공격한 뒤에 직접 공격할 수는 없습니다.`);
  const multi = duProp(a, 'multi'), maxAtk = multi ? Math.max(...multi.map(x => x.n || 2)) : 1;
  if (!allA && (DU.atkd[a.id] || 0) >= maxAtk) chk.err.push(maxAtk > 1 ? `이 몬스터는 1번의 배틀 페이즈에 ${maxAtk}회까지 공격할 수 있고, 이미 ${DU.atkd[a.id]}회 공격했습니다.` : '이 몬스터는 이번 턴에 이미 공격했습니다. 여러 번 공격할 수 있는 효과가 적용 중이라면 그대로 진행하세요.');
  if (a.noAtkT === DU.turnNo) chk.err.push(`「${duName(a)}」은(는) 이번 턴에 발동한 효과 때문에 공격할 수 없습니다.`);
  if (duProp(a, 'noATK')) chk.err.push(`「${duName(a)}」은(는) 공격할 수 없습니다 (${duProp(a, 'noATK').map(x => x.src).join(' · ')}).`);
  if (DU.chain.length) chk.err.push('체인 처리 중에는 공격 선언을 할 수 없습니다.');
  chk.err.push(...duLockCheck(p, 'attack', a, f.z)); chk.warn.push(...duRuleWarn(a, 'attack'));
  duConfirm(chk, () => {
    const opp = duMons(duOther(p));
    const decl = (tid) => {
      duSnap();
      const t = tid ? duFind(tid) : null;
      (duMiscHas(a, 'atkCost') || []).forEach(u => duLP(p, -u.n, `「${duName(a)}」의 공격 선언`));
      DU.atkd[a.id] = (DU.atkd[a.id] || 0) + 1; DU.atkN = (DU.atkN || 0) + 1; duAccum({ ev: 'attack' }); duCtrAcc({ ev: 'attack' });
      if (t) { DU.atkT = DU.atkT || {}; (DU.atkT[a.id] = DU.atkT[a.id] || {})[t.c.id] = (DU.atkT[a.id][t.c.id] || 0) + 1; }
      DU.battle = { a: a.id, d: t ? t.c.id : null, step: 'decl' };
      DU.ev = { type: 'attack', ctrl: duCtrl(p), kid: a.kid };
      duEv('attackDecl', a, { by: duCtrl(p), direct: !t });
      duRuleEv({ ev: 'attack', a: a.id, d: t ? t.c.id : null });
      duLog(`${duPN(p)}: 「${duName(a)}」(으)로 ${t ? '「' + (t.c.face === 'down' ? '뒷면 몬스터' : duName(t.c)) + '」을(를)' : '직접'} 공격 선언.`);
      duMsg('info', '공격 선언시입니다. 공격 선언에 대응하는 카드·효과가 있으면 지금 발동합니다. 없으면 「데미지 계산」으로 진행하세요.');
      DU.prio = DU.turn; DU.passes = 0;
      duAfter();
    };
    if (!opp.length) { duConfirm({ err: duMiscHas(a, 'noDirect') ? [`「${duName(a)}」은(는) 직접 공격할 수 없습니다.`] : [], warn: [] }, () => decl(null)); return; }
    DUI.pick = { title: '공격 대상을 고르세요', max: 1, min: 1, sel: [], ok: (x) => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl !== p,
      done: (ids) => {
        const t = duFind(ids[0]), e = [];
        if (t && duProp(t.c, 'noAT')) e.push(`「${duName(t.c)}」은(는) 공격 대상으로 할 수 없습니다 (${duProp(t.c, 'noAT').map(x => x.src).join(' · ')}).`);
        (duProp(a, 'atkOnly') || []).forEach(y => { if (t && y.ph && !duPred(y.ph)(t.c)) e.push(`「${duName(a)}」은(는) 상대 필드에 ${y.ph}가 있는 동안 ${y.ph}만 공격할 수 있습니다.`); });
        if (allA && t && (((DU.atkT || {})[a.id] || {})[t.c.id] || 0) >= allA[0].n) e.push(`「${duName(a)}」은(는) 상대 몬스터 각각에 ${allA[0].n}회씩만 공격할 수 있습니다. 「${duName(t.c)}」에는 이미 공격했습니다.`);
        const only = opp.filter(x => duProp(x.c, 'onlyAT'));
        if (t && only.length && !only.some(x => x.c.id === t.c.id)) e.push(`${only.map(x => '「' + duName(x.c) + '」').join(' · ')}의 효과로, 그 몬스터 이외에는 공격 대상으로 할 수 없습니다.`);
        duConfirm({ err: e, warn: [] }, () => decl(ids[0]));
      },
      extra: duProp(a, 'direct') ? { label: '직접 공격', go: () => { duLog(`「${duName(a)}」: 효과로 직접 공격할 수 있습니다.`); decl(null); } } : { label: '직접 공격 (효과로 가능할 때)', go: () => { duMsg('warn', '상대 필드에 몬스터가 있으면 직접 공격할 수 없습니다. 직접 공격할 수 있는 효과가 적용 중일 때만 맞는 행동입니다.'); decl(null); } } };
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
  const notes = [];
  const safe = (c) => { const l = duProp(c, 'noBD'); if (!l) return false; if (l.every(x => x.once)) { if (c.bdT === DU.turnNo) return false; c.bdT = DU.turnNo; } notes.push(`「${duName(c)}」은(는) 전투로 파괴되지 않습니다 (${[...new Set(l.map(x => x.src))].join(' · ')}${l.every(x => x.once) ? ', 1턴에 1번' : ''}).`); return true; };
  const deaths = [], lp0 = [DU.p[0].lp, DU.p[1].lp];
  const kill = (c, by) => { if (!safe(c)) deaths.push([c.id, by]); };
  const atkVal = () => a.pos === 'def' && duMiscHas(a, 'defAsAtk') ? duStat(a, 'def') : duStat(a, 'atk');
  const dmg = (pl, n, own, why) => { if (n <= 0) return; if (pl === pd && duMiscHas(a, 'noDmgOpp')) { notes.push(`「${duName(a)}」의 전투로 상대가 받는 전투 데미지는 0이 됩니다.`); return; } if (own && duProp(own, 'reflect')) { notes.push(`「${duName(own)}」의 효과로 ${duPN(pl)} 대신 ${duPN(duOther(pl))}이(가) 전투 데미지를 받습니다.`); pl = duOther(pl); own = null; } if (own && duProp(own, 'noBDmg')) { notes.push(`「${duName(own)}」의 효과로 ${duPN(pl)}이(가) 받는 전투 데미지는 0이 됩니다.`); return; } duLP(pl, -n, why || '전투 데미지'); duEv('battleDmg', a, { by: duCtrl(pa) }); };
  if (!fd) dmg(pd, Math.round(atkVal() * (duMiscHas(a, 'directHalf') && duMons(pd).length ? 0.5 : 1)), null, '직접 공격');
  else {
    const d = fd.c;
    if (d.face === 'down') { d.face = 'up'; duAuraClear(); duLog(`「${duName(d)}」이(가) 공격받아 앞면이 되었습니다 (리버스).`); duEv('summon', d, { sub: 'flip', flipOnly: true }); }
    const A2 = atkVal();
    if (d.pos === 'atk') {
      const D = duStat(d, 'atk');
      if (A2 > D) { dmg(pd, A2 - D, d); kill(d, pa); duEv('battleWin', a, {}); }
      else if (A2 < D) { dmg(pa, D - A2, a); kill(a, pd); duEv('battleWin', d, {}); }
      else if (A2 === 0) duLog('공격력 0끼리의 전투: 어느 쪽도 파괴되지 않습니다.');
      else { kill(a, pd); kill(d, pa); }
      duMsg('info', `전투 결과: 「${duName(a)}」 공격력 ${A2} vs 「${duName(d)}」 공격력 ${D}.`);
    } else {
      const D = duStat(d, 'def');
      if (A2 > D) { if (duProp(a, 'pierce')) { notes.push(`「${duName(a)}」의 관통 효과: 수비력을 넘은 ${A2 - D}만큼 전투 데미지를 줍니다.`); dmg(pd, (A2 - D) * (duProp(a, 'pierce').some(y => /배의 수치/.test(y.text || '')) ? 2 : 1), d); } kill(d, pa); duEv('battleWin', a, {}); }
      else if (A2 < D) dmg(pa, D - A2, a);
      duMsg('info', `전투 결과: 「${duName(a)}」 공격력 ${A2} vs 「${duName(d)}」 수비력 ${D}.${A2 > D && !duProp(a, 'pierce') ? ' 수비 표시 몬스터와의 전투이므로 상대에게 전투 데미지는 없습니다.' : ''}`);
    }
  }
  const finish = () => { duRuleEv({ ev: 'battle', a: b.a, d: b.d, dead: deaths.map(y => y[0]).filter(id => { const z = duFind(id); return !z || !duOnField(z.z); }), dmg: [lp0[0] - DU.p[0].lp, lp0[1] - DU.p[1].lp] }); { const fa2 = duFind(b.a); if (fa2 && (fa2.z === 'mz' || fa2.z === 'emz') && fa2.c.pos === 'atk' && duMiscHas(fa2.c, 'toDefNow')) { fa2.c.pos = 'def'; notes.push(`「${duName(fa2.c)}」: 공격했으므로 데미지 스텝 종료시에 수비 표시가 됩니다.`); } } duAfterBattle(b.a, b.d); notes.forEach(n => { duLog(n); duMsg('info', n); }); DU.battle = null; DU.ev = { type: 'battle' }; duAfter(); };
  const run = (i) => { if (i >= deaths.length) finish(); else duDestroy(deaths[i][0], deaths[i][1], 'battle', () => run(i + 1)); };
  run(0);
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
const DU_AZKO = { field: '필드', hand: '패', gy: '묘지', banished: '제외 상태', deck: '덱', extra: '엑스트라 덱' };
// 발동하기 전에 따지는 것: 발동하는 위치, 유발 여부, 패의 마법 · 함정, 1턴에 1번, 적용 중인 제한
function duActPre(c, f, p, e, effIdx, opt = {}) {
  const chk = { err: [], warn: [] }, row = duRow(c.kid) || {}, onF = duOnField(f.z);
  if (DU.res) chk.err.push('체인을 처리하는 중에는 새 효과를 발동할 수 없습니다. 처리가 끝난 뒤에 발동하세요.');
  if (e.isAct) {
    if (f.z === 'hand') {
      const fieldSp = row.prop === 'field';
      if (!fieldSp && duFree(p, 'st') < 0) chk.err.push('마법 & 함정 존에 빈 곳이 없어 패에서 발동할 수 없습니다.');
      if (row.ct === 'trap') chk.err.push('함정 카드는 패에서 바로 발동할 수 없습니다. 세트한 다음 턴부터 발동합니다. (패에서 발동할 수 있는 효과가 적용 중이라면 그대로 진행하세요)');
      if (row.ct === 'spell' && row.prop === 'quickplay' && p !== DU.turn) chk.err.push('속공 마법은 상대 턴에는 패에서 발동할 수 없습니다. 세트해 두어야 합니다.');
    } else if (onF && c.face !== 'down') chk.err.push('이미 앞면 표시로 발동되어 있는 카드입니다. 「카드의 발동」은 패에서 낼 때나 세트된 카드를 뒤집을 때 합니다.');
    else if (!onF) chk.err.push(`${DU_ZKO[f.z]}에 있는 카드는 발동할 수 없습니다.`);
  } else {
    // 그 효과가 발동되는 위치에 카드가 있어야 한다
    // 발동 위치: 공식 FAQ 에서 읽은 값이 있으면 그것, 없으면 효과 정리 파일, 그것도 없으면 카드 문장
    // 문장에서 읽은 위치가 「필드」(달리 적힌 게 없을 때의 기본값)이면 정리 파일의 위치를 쓴다. 둘이 서로 다른 위치를 가리키면
    // 「묘지로 보내졌을 경우 또는 제외되었을 경우」처럼 위치가 둘인 효과일 수 있으므로 어느 쪽이든 받아들인다.
    const dz = duDef(c, e), tz = actZone(duM(c.kid), e), z = e.faqLoc || !dz || tz === dz.zone ? tz : tz === 'field' || tz === 'unknown' ? dz.zone : tz, cur = { hand: 'hand', gy: 'gy', ban: 'banished', deck: 'deck', extra: 'extra' }[f.z] || 'field';
    const okz = e.faqLoc === 'handgy' ? ['hand', 'gy'] : dz && !e.faqLoc && tz !== dz.zone && tz !== 'field' && tz !== 'unknown' ? [tz, dz.zone] : [z];
    if (z !== 'unknown' && !okz.includes(cur)) chk.err.push(`이 효과는 ${okz.map(y => DU_AZKO[y] || y).join(' / ')}에서 발동하는 효과입니다. 지금 이 카드는 ${DU_ZKO[f.z]}에 있습니다.`);
    else if (onF && c.face === 'down') chk.err.push('뒷면 표시 카드의 효과는 발동할 수 없습니다.');
    else if (onF && f.z === 'st' && row.ct === 'monster' && !c.pz) chk.err.push('마법 & 함정 존에 놓여 있는 몬스터 카드입니다. 몬스터 효과는 몬스터 존에 있을 때 발동합니다.');
    // 유발 효과: 조건이 되는 일이 일어나야 한다 (페이즈에 발동하는 효과는 페이즈로 판정)
    if (e.kind === 'trigger' && !opt.trig && !DUI.trig.some(t => t.cid === c.id && t.eff === effIdx && !t.missed) && !/페이즈/.test(String(e.text).split(/발동(?:할 수 있다|한다)/)[0])) chk.err.push('이 효과는 조건이 되는 일이 일어났을 때 유발되는 효과입니다. 지금은 유발되지 않았습니다. (유발되면 「유발된 효과」에 표시됩니다)');
  }
  const key = duOptKey(c, e);
  if (key && DU.used[key]) chk.err.push(key[0] === 'S' ? '이 효과는 1턴에 1번만 쓸 수 있고, 이번 턴에 이미 사용했습니다.' : `「${duName(c)}」의 이 효과는 같은 이름의 카드 전체에서 1턴에 1번만 쓸 수 있고, 이번 턴에 이미 사용했습니다.`);
  chk.err.push(...duLockCheck(p, 'act', c, f.z));
  if (e.isAct) chk.err.push(...duLimitCheck(c, p));
  chk.warn.push(...duRuleWarn(c, 'act'));
  return chk;
}
const duFixMsg = (x) => x.replace(/\s*위(?:의)? 「체인 0 · 상황」[^.]*\./g, '').replace('아래 「동시 유발 정리」 순서대로', '「유발된 효과」에 표시된 순서대로').replace(/\s*상단의 「[^」]*」을 켜세요\./, '').replace(/\s*상단에서 페이즈를 바꾸세요\./, '').trim();
// 지금 이 효과를 발동할 수 있는가 (누르기 전에 미리 판정)
function duTurnCond(c, e, p) {
  const head = (String(e.text || '').replace(/^[\u2460-\u2473]\s*[:：]\s*/, '').match(/^([\s\S]*?)(?:발동할 수 있다|발동한다)/) || [])[1] || '';
  const m = head.match(/([^.。]*?)(?:가|이) (패로 되돌아간|파괴된|묘지로 보내진|제외된|릴리스된) (?:자신 \/ 상대 |자신 |상대 )?턴에/);
  if (!m) return null;
  const how = { '패로 되돌아간': ['hand'], '파괴된': ['destroy'], '묘지로 보내진': ['send', 'destroy', 'release', 'discard'], '제외된': ['banish'], '릴리스된': ['release'] }[m[2]];
  const obj = m[1].split(/[,，]/).pop(), pr = duObjPred(obj.replace(/이 카드 이외의/, ' ')), mine = /자신/.test(obj) && !/상대/.test(obj), theirs = /상대/.test(obj) && !/자신/.test(obj), ff = /필드/.test(obj), up = /앞면 표시/.test(obj), mon = /몬스터/.test(obj.replace(/"[^"]*"/g, ''));
  const hit = (DU.tlog || []).some(t => t.turn === DU.turnNo && how.includes(t.how) && (!ff || t.fromField) && (!up || t.up) && (!mine || (t.fromField ? t.ctrl : t.own) === p) && (!theirs || (t.fromField ? t.ctrl : t.own) !== p) && (!mon || duIsMon({ id: -1, kid: t.kid })) && (!pr.n || pr({ id: -1, kid: t.kid })));
  return hit ? null : `이 턴에 아직 조건이 되는 일이 일어나지 않았습니다: ${m[0].trim()}`;
}
// ---------- 카드 효과 정리 파일 (data/effects.json) ----------
// tools/build_effects.py 가 만든다. 효과마다 횟수 제한 · 발동 조건 · 코스트 · 처리 동작이 구조로 적혀 있고, 보드는 이것으로 판정한다.
// 구조로 읽지 못한 부분(ok: false)은 예전처럼 카드 문장으로 따진다.
let DFX = null;
const duFxLoad = () => fetch('data/effects.json').then(r => r.ok ? r.json() : null).then(j => { if (j && j.cards) { DFX = j.cards; duActMemo = new Map(); if (state.view === 'duel' && DU) renderDuel(); } return !!DFX; }).catch(() => false);
const duFxReady = duFxLoad();
const duDef = (c, e) => { const d = DFX && c && c.kid ? DFX[c.kid] : null; if (!d || !e) return null; const k = e.isAct ? 'act' : (e.key || e.num || 'M'); return d.effs.find(x => x.key === k) || null; };
const duJa = (kid) => (DFX && DFX[kid] ? DFX[kid].ja : '') || '';
// 명사구(누구의 · 어디의 · 어떤 카드)에 카드가 맞는가. x: { c, z }, p: 효과를 쓰는 플레이어, src: 그 효과의 카드. 판단할 수 없으면 null
function duNpOk(q, x, p, src) {
  if (!q) return true;
  if (q.anyOf) { const rs = q.anyOf.map(y => duNpOk(y, x, p, src)); return rs.includes(true) ? true : rs.includes(null) ? null : false; }
  const c = x.c, onF = duOnField(x.z);
  if (q.self && (!src || c.id !== src.id)) return false;
  if (q.other && src && c.id === src.id) return false;
  if (q.whose === 'self' && (onF ? c.ctrl : c.own) !== p) return false;
  if (q.whose === 'opp' && (onF ? c.ctrl : c.own) === p) return false;
  if (q.zones && !q.zones.some(z => z === 'field' ? onF : z === 'pz' ? (x.z === 'st' && !!c.pz) : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === x.z)) return false;
  if (q.face && onF && (c.face === 'down' ? 'down' : 'up') !== q.face) return false;
  if (q.pos && onF && c.pos !== q.pos) return false;
  if (q.self) return true;
  if (!c.kid && !c.token && onF && (x.z === 'st' || x.z === 'fz') && !q.names && q.types && q.types.every(t => t === '마법 / 함정' || t === '카드')) return true;   // 무슨 카드인지 몰라도 마법 & 함정 존의 카드
  if (!c.kid) return c.token ? !(q.names || q.races || q.attrs) && (!q.types || q.types.every(t => t === '몬스터' || t === '토큰' || t === '카드')) : null;   // 무슨 카드인지 모르면 판단하지 않는다
  const row = duRow(c.kid) || {}, ja = duJa(c.kid), ty = duTypes(c), mon = duIsMon(c) && !(onF && (x.z === 'st' || x.z === 'fz') && !c.pz);
  if (q.exceptNames && q.exceptNames.includes(ja)) return false;
  if (q.names) { if (!ja) return null; if (!q.names.some(n => n.set ? ja.includes(n.ja) : ja === n.ja)) return false; }
  if (q.races && !(mon && q.races.includes(row.race))) return false;
  if (q.attrs && !(mon && q.attrs.includes(row.attr))) return false;
  for (const t of q.types || []) {
    if (t === '카드') continue;
    if (t === '몬스터') { if (!mon) return false; }
    else if (t === '마법 / 함정') { if (!(row.ct === 'spell' || row.ct === 'trap' || (!mon && onF))) return false; }
    else if (t === '마법' || t === '함정') { if (row.ct !== (t === '마법' ? 'spell' : 'trap')) return false; }
    else if (/ (마법|함정|카드)$/.test(t)) { const pr = { '장착': 'equip', '지속': 'continuous', '필드': 'field', '속공': 'quickplay', '의식': 'ritual', '일반': '', '카운터': 'counter' }[t.split(' ')[0]]; if (t === '장착 카드') { if (!(onF && !mon && (row.prop === 'equip' || !!c.eq))) return false; } else if (row.ct !== (/마법$/.test(t) ? 'spell' : 'trap') || row.prop !== pr) return false; }
    else if (!(mon && ty.includes(t))) return false;
  }
  const cmp = (v, r) => r[0] === '<=' ? v <= r[1] : r[0] === '>=' ? v >= r[1] : v === r[1];
  if (q.lv && !(mon && duHasLv(c) && cmp(duLv(c), q.lv))) return false;
  if (q.rank && !(mon && duIsXyz(c) && cmp(duLv(c), q.rank))) return false;
  if (q.atk && !(mon && cmp(onF ? duStat(c, 'atk') : duBase(c, 'atk'), q.atk))) return false;
  if (q.def && !(mon && cmp(onF ? duStat(c, 'def') : duBase(c, 'def'), q.def))) return false;
  return true;
}
// 정리 파일의 발동 조건 하나를 지금 보드에 대어 본다. 만족하지 않으면 사유, 만족하거나 여기서 따지지 않는 조건이면 null
function duWhenTest(w, c, p) {
  if (!w || !w.ok) return null;
  if (w.t === 'state') {
    if (w.has === 'equip' && !w.of) return duAll().some(x => duOnField(x.z) && x.c.eq === c.id && x.c.face !== 'down') ? null : '이 카드가 장착 카드를 장착하고 있어야 합니다.';
    if (w.is === 'equipped' && !w.host) return c.eq ? null : '이 카드가 장착되어 있어야 합니다.';
    if (w.has === 'material' && !w.of) return ((c.mats || []).length > 0) === (w.exists !== false) ? null : (w.exists === false ? '이 카드에 엑시즈 소재가 없어야 합니다.' : '이 카드가 엑시즈 소재를 가지고 있어야 합니다.');
    if (w.in && w.subj && !w.subj.self && !w.has && !w.is) {
      // 「…에 …가 존재할 / 존재하지 않을 경우」
      const q = Object.assign({}, w.subj, { zones: w.in }, w.whose ? { whose: w.whose } : {}), rs = duAll().filter(x => w.in.some(z => z === 'field' ? duOnField(x.z) : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === 'pz' ? x.z === 'st' : z === x.z)).map(x => duNpOk(q, x, p, c));
      const need = w.subj.n || 1, yes = rs.filter(r => r === true).length, unk = rs.filter(r => r === null).length;
      if (w.exists === false) return yes ? '조건에 맞는 카드가 존재하면 발동할 수 없습니다.' : null;
      return yes >= need || unk ? null : '조건에 맞는 카드가 존재하지 않습니다.';
    }
    return null;
  }
  if (w.t === 'compare') {
    // LP · 패의 장수 비교
    const val = (k) => { if (typeof k === 'number') return k; const [what, who] = k.split('.'), q = who === 'opp' ? duOther(p) : p; return what === 'lp' ? DU.p[q].lp : DU.p[q].hand.length; };
    const a = val(w.a), b = val(w.b), okc = w.op === '<' ? a < b : w.op === '>' ? a > b : w.op === '<=' ? a <= b : w.op === '>=' ? a >= b : a === b;
    const nm = (k) => typeof k === 'number' ? String(k) : `${k.endsWith('.opp') ? '상대' : '자신'}의 ${k.startsWith('lp') ? 'LP' : '패의 장수'}`;
    return okc ? null : `${nm(w.a)}(${a})이(가) ${nm(w.b)}${typeof w.b === 'number' ? '' : `(${b})`}${{ '<': '보다 적어야', '>': '보다 많아야', '<=': ' 이하여야', '>=': ' 이상이어야', '=': '(이)어야' }[w.op]} 합니다.`;
  }
  if (w.t === 'happened' && (w.window === 'thisTurn' || w.window === 'nextTurn' || !w.window) && DU_FILE_EVS.includes(w.ev)) {
    // 「…가 …된 턴에」「…된 다음 턴의 스탠바이 페이즈에」: 자격(window) 안에 그 일이 기록되어 있는지 + 발동 시점(at)
    if (w.at) { const ph = { main: ['main1', 'main2'] }[w.at.phase] || [w.at.phase]; if (!ph.includes(DU.phase)) return `${PHASE_KO[ph[0]] || w.at.phase}에 발동하는 효과입니다.`; if (w.at.turn === 'self' && DU.turn !== p) return '자신 턴에만 발동할 수 있습니다.'; if (w.at.turn === 'opp' && DU.turn === p) return '상대 턴에만 발동할 수 있습니다.'; }
    if (w.turn === 'self' && DU.turn !== p) return '자신 턴에만 발동할 수 있습니다.';
    if (w.turn === 'opp' && DU.turn === p) return '상대 턴에만 발동할 수 있습니다.';
    const turn = w.window === 'nextTurn' ? DU.turnNo - 1 : DU.turnNo;
    let unknown = false; const hit = (DU.facts || []).some(t => { if (t.turn !== turn) return false; const r = duFactMatch(w, t, c, p); if (r === null) unknown = true; return r === true; });
    return hit || unknown ? null : (w.window === 'nextTurn' ? '지난 턴에 조건이 되는 일이 일어나지 않았습니다.' : '이 턴에 아직 조건이 되는 일이 일어나지 않았습니다.');
  }
  return null;
}
// 발동하는 턴 전체에 걸리는 제약 (「이 효과를 발동하는 턴에, 자신은 …할 수 없다」)
const duActLocks = (d) => (d && d.steps || []).flatMap(st => st.acts).map(a => a.lock).filter(lk => lk && lk.ok && lk.since === 'actTurn' && lk.who !== 'card');
// 사건 조건 하나(w)가 기록 하나(t)에 맞는가. c: 그 효과의 카드, p: 그 효과의 플레이어. 맞으면 true, 아니면 false, 여기서 판정하지 않는 사건이면 null
function duFactMatch(w, t, c, p) {
  const pseudo = (z) => ({ c: { id: t.cid, kid: t.kid, own: t.own, ctrl: t.ctrl, face: t.up === false ? 'down' : 'up', pos: t.pos || 'atk' }, z });
  const subj = (z) => { const q = w.subj; if (!q) return true; if (q.self && t.cid !== c.id) return false; return duNpOk(Object.assign({}, q, { self: false }), pseudo(z), p, c) !== false; };
  const causeOk = () => { if (!w.cause) return true; if (!t.cause) return true;   // 직접 옮긴 것: 원인을 모르므로 걸러 내지 않는다
    return w.cause.some(k => k === 'battle' ? t.cause === 'battle' : k === 'effect' ? t.cause === 'effect' : k === 'oppEffect' ? t.cause === 'effect' && t.byP != null && t.byP !== p : k === 'opp' ? t.byP != null && t.byP !== p && (t.cause === 'effect' || t.cause === 'battle') : false); };
  const byOk = () => !w.byEffectOf || t.byKid == null || duNpOk(w.byEffectOf, { c: { id: t.byCid, kid: t.byKid, own: t.byP, ctrl: t.byP, face: 'up', pos: 'atk' }, z: 'mz' }, p, c) !== false;
  if (w.ev === 'summon') {
    if (t.k !== 'summon' || !w.how.some(h => t.kinds.includes(h))) return false;
    if (w.from && t.from && !w.from.some(z => z === 'field' ? duOnField(t.from) : z === t.from)) return false;
    return subj('mz') && causeOk() && byOk();
  }
  if (w.ev === 'flip') return t.k === 'summon' && t.kinds.includes('flipped') && subj('mz');
  if (w.ev === 'move') {
    if (t.k !== 'move') return false;
    const how = w.how === 'send' ? t.to === 'gy' : w.how === 'destroy' ? t.how === 'destroy' : w.how === 'banish' ? t.to === 'ban' : w.how === 'bounce' ? t.to === 'hand' && t.fromField : w.how === 'add' ? t.to === 'hand'
      : w.how === 'todeck' ? (t.to === 'deck' || (t.to === 'extra' && t.how !== 'send')) : w.how === 'release' ? t.how === 'release' : w.how === 'discard' ? t.how === 'discard' : w.how === 'leave' ? !!t.fromField : w.how === 'toExtra' ? t.to === 'extra' : null;
    if (how === null) return null; if (!how) return false;
    if (w.to && t.to !== w.to) return false;
    if (w.from && !w.from.some(z => z === 'field' ? t.fromField : z === 'mz' ? (t.from === 'mz' || t.from === 'emz') : z === t.from)) return false;
    if (w.as && t.as !== w.as) return false;
    if (w.exceptHow && w.exceptHow.includes(t.how)) return false;
    return subj(t.from) && causeOk() && byOk();
  }
  if (w.ev === 'attack') return t.k === 'attack' && (!w.direct || t.direct) && subj('mz');
  if (w.ev === 'battleDestroy') return t.k === 'battleDestroy' && subj('mz');
  if (w.ev === 'battleDamage') return t.k === 'battleDamage' && subj('mz');
  return null;
}
const DU_FILE_EVS = ['summon', 'move', 'flip', 'attack', 'battleDestroy', 'battleDamage'];
// 새로 일어난 일(facts)에 대해, 효과 정리 파일로 유발 여부를 정할 수 있는 효과를 판정한다.
// 반환: Map('카드id:효과번호' → { yes, p, e, d }). 조건을 전부 구조로 읽은 유발 효과만 들어간다 — 나머지는 코어의 판정을 그대로 쓴다.
function duFileTrig(facts) {
  const res = new Map(); if (!DFX || !facts.length) return res;
  for (const x of duAll()) {
    const c = x.c; if (!c.kid || !DFX[c.kid]) continue;
    const onF = duOnField(x.z); if (onF && c.face === 'down') continue;
    const p = onF ? c.ctrl : c.own, cur = { hand: 'hand', gy: 'gy', ban: 'banished' }[x.z] || (onF ? 'field' : x.z);
    let effs; try { effs = duEffs(c); } catch (er) { continue; }
    effs.forEach((e, i) => {
      const d = duDef(c, e); if (!d || d.kind !== 'trigger' || d.zone !== cur) return;
      const ws = d.when || [], evs = ws.filter(w => w.t === 'event'); if (!evs.length || ws.some(w => !w.ok) || evs.some(w => !DU_FILE_EVS.includes(w.ev))) return;
      if (onF && (x.z === 'st' || x.z === 'fz') && duIsMon(c) && !c.pz) return;   // 마법 & 함정 존에 놓인 몬스터의 몬스터 효과는 유발되지 않는다 (코어에 맡김)
      let hit = null, unknown = false;
      for (const t of facts) for (const w of evs) { const r = duFactMatch(w, t, c, p); if (r === null) unknown = true; else if (r && !hit) hit = t; }
      if (unknown) return;
      const rest = ws.filter(w => w.t !== 'event' && w.t !== 'target' && w.t !== 'declare').every(w => { try { return !duWhenTest(w, c, p); } catch (er) { return true; } });
      res.set(c.id + ':' + i, { yes: !!hit && rest, p, e, d, cid: c.id, eff: i });
    });
  }
  return res;
}
// 듀얼 중 N번 제한의 기록 키 (턴이 바뀌어도 지워지지 않는다)
const duDuelKey = (c, e, d) => d.limit.scope === 'card' ? `D:${c.id}:${d.key}` : `D:${duName(c)}:${d.limit.group === '*' ? '*' : Array.isArray(d.limit.group) ? d.limit.group.join('') : d.key}`;
// 발동 조건 중 「지금 필드가 어떤 상태인가」를 따지는 것. 정리 파일에 있으면 그것으로, 없거나 읽지 못한 부분은 카드 문장으로 따진다
function duActCond(c, e, p) {
  const out = [], d = duDef(c, e), head = (String(e.text || '').replace(/^[①-⑳]\s*[:：]\s*/, '').match(/^([\s\S]*?)(?:발동할 수 있다|발동한다)/) || [])[1] || '';
  if (d) {
    for (const k of d.cost || []) if (k.act === 'detach' && (c.mats || []).length < (k.n || 1)) out.push(`코스트로 제거할 엑시즈 소재가 부족합니다 (필요 ${k.n || 1}개, 지금 ${(c.mats || []).length}개).`);
    for (const lk of duActLocks(d)) {
      const me = lk.who === 'opp' ? duOther(p) : p;
      const bad = (DU.slog || []).filter(t => t.turn === DU.turnNo && t.p === me && lk.what.includes(t.kind) && (!lk.from || lk.from === t.from) && (lk.only ? duNpOk(lk.only, { c: { id: t.cid, kid: t.kid, own: me, ctrl: me, face: 'up', pos: 'atk' }, z: 'mz' }, me, null) === false : lk.of ? duNpOk(lk.of, { c: { id: t.cid, kid: t.kid, own: me, ctrl: me, face: 'up', pos: 'atk' }, z: t.from || 'mz' }, me, c) === true : true));
      if (bad.length) out.push(`이 효과를 발동하는 턴에는 할 수 없는 행동을 이번 턴에 이미 했습니다: 「${duName({ kid: bad[0].kid })}」 ${bad[0].kind === 'ns' ? '일반 소환' : '특수 소환'}.`);
      if (lk.what.includes('battlePhase') && DU.turn === me && (DU.phase === 'battle' || DU.phase === 'main2' || DU.phase === 'end')) out.push('이 효과를 발동하는 턴에는 배틀 페이즈를 실행할 수 없는데, 이번 턴에 이미 배틀 페이즈를 실행했습니다.');
    }
    if (d.limit && d.limit.per === 'duel' && ((DU.usedD || {})[duDuelKey(c, e, d)] || 0) >= d.limit.n) out.push(`이 효과는 듀얼 중 ${d.limit.n}번만 쓸 수 있고, 이미 사용했습니다.`);
    for (const w of d.when || []) { let r = null; try { r = duWhenTest(w, c, p); } catch (er) {} if (r) out.push('발동 조건을 만족하지 않습니다: ' + r); }
    if (!(d.when || []).some(w => !w.ok)) return out;
  }
  if (!head) return out;
  const dm = !d && head.match(/이 카드의 엑시즈 소재를 (\d+)개 제거하고/);
  if (dm && (c.mats || []).length < +dm[1]) out.push(`코스트로 제거할 엑시즈 소재가 부족합니다 (필요 ${dm[1]}개, 지금 ${(c.mats || []).length}개).`);
  for (const cl0 of head.split(/[,，、]\s*/)) {
    const cl = cl0.trim().replace(/에$/, '');
    // 어디에 있는지는 발동 위치 검사에서 이미 따지므로, 여기서는 장착 · 엑시즈 소재 상태만 본다
    if (!/^이 카드가 [^.。]*(?:장착|엑시즈 소재)[^.。]*(?:있을|않을) 경우$/.test(cl)) continue;
    let fn = null; try { fn = duCondC(cl); } catch (er) {}
    if (!fn && /^이 카드가 [^,]*장착되어 있을 경우$/.test(cl)) fn = (src) => !!src.eq;
    if (!fn) continue;
    let ok = true; try { ok = !!fn(c, p); } catch (er) {}
    if (!ok && !out.length) out.push(`발동 조건을 만족하지 않습니다: ${cl}`);
  }
  return out;
}
// 선언할 값을 고르게 한다
const DU_DECL = { attr: ['속성', [['dark', '어둠'], ['light', '빛'], ['earth', '땅'], ['water', '물'], ['fire', '화염'], ['wind', '바람'], ['divine', '신']]], kind: ['카드의 종류', [['monster', '몬스터'], ['spell', '마법'], ['trap', '함정']]] };
const duDeclKo = (d) => d.what === 'name' ? `「${duName({ kid: d.value })}」` : d.what === 'level' ? `레벨 ${d.value}` : d.what === 'race' ? d.value : ((DU_DECL[d.what] || [0, []])[1].find(x => x[0] === d.value) || [0, d.value])[1];
function duDeclare(w, title, cb) {
  if (w.what === 'name') { DUI.modal = { type: 'search', title: `${title}: 카드명을 선언하세요`, q: '', done: (kid) => { DUI.modal = null; cb(kid); } }; renderDuel(); return; }
  const opts = w.what === 'race' ? [...new Set([...DK.byKid.values()].map(r => r.race).filter(Boolean))].sort().map(r => [r, r]) : w.what === 'level' ? Array.from({ length: (w.range ? w.range[1] - w.range[0] : 11) + 1 }, (_, i) => String((w.range ? w.range[0] : 1) + i)).map(v => [v, '레벨 ' + v]) : (DU_DECL[w.what] || [0, []])[1];
  DUI.modal = { type: 'choice', title: `${title}: ${w.what === 'race' ? '종족' : w.what === 'level' ? '레벨' : (DU_DECL[w.what] || ['값'])[0]}을(를) 선언하세요`, opts, done: (v) => cb(w.what === 'level' ? Number(v) : v) }; renderDuel();
}
const DU_WIN_RE = /소환에 성공한 직후에는/;
function duCanAct(c, effIdx) {
  const f = duFind(c.id); if (!f) return { ok: false, why: ['카드를 찾을 수 없습니다.'] };
  const p = duOnField(f.z) ? c.ctrl : c.own, e = duEffs(c)[effIdx]; if (!e) return { ok: false, why: [] };
  const chk = duActPre(c, f, p, e, effIdx, {});
  { let tc = null; const dd = duDef(c, e); try { if (!(dd && (dd.when || []).some(w => w.ok && w.t === 'happened' && w.ev === 'move' && (w.window || 'thisTurn') === 'thisTurn'))) tc = duTurnCond(c, e, p); } catch (er) {} if (tc) chk.err.push(tc); }
  try { chk.err.push(...duActCond(c, e, p)); } catch (er) {}
  if (chk.err.length) return { ok: false, why: chk.err };
  const l = { uid: -1, cid: c.id, kid: c.kid, p, eff: effIdx, isAct: !!e.isAct, tg: [], costB: [], costK: [], zone: { hand: 'hand', gy: 'gy', ban: 'banished' }[f.z] || 'field', wasSet: duOnField(f.z) && c.face === 'down', setTurn: duOnField(f.z) && c.face === 'down' && c.turn === DU.turnNo, label: e.label, name: duName(c) };
  const j = duJudge(l), r = j && j.v ? j.v[j.v.length - 1] : null, errs = r ? r.err.map(duFixMsg).filter(Boolean) : [];
  // 대응해서 발동하는 효과인데 체인이 비어 있고, 아직 체인에 올리지 않은 유발 효과가 기다리고 있는 경우: 무엇부터 해야 하는지 알려 준다
  // 소환 직후라서만 막힌 효과: 유발된 효과가 남아 있지 않으면 「대응 없음」을 확인하고 바로 쓸 수 있다
  if (errs.length && errs.every(w => DU_WIN_RE.test(w)) && !DUI.trig.some(t => !t.missed)) return { ok: true, why: [], win: true };
  if (!DU.chain.length && errs.some(x => /체인 1로는 발동할 수 없습니다/.test(x))) { const w = DUI.trig.filter(t => !t.missed).map(t => { const y = duFind(t.cid); return y ? `「${duName(y.c)}」 ${t.label}` : null; }).filter(Boolean); if (w.length) errs.unshift(`먼저 「유발된 효과」에서 ${w.join(' · ')}을(를) 체인에 올리세요. 그 효과가 발동된 뒤에 이 효과로 대응할 수 있습니다.`); }
  return { ok: !errs.length, why: errs };
}
function duActivate(id, effIdx, opt = {}) {
  const f = duFind(id); if (!f) return;
  const c = f.c, p = duOnField(f.z) ? c.ctrl : c.own, effs = duEffs(c), e = effs[effIdx];
  if (!e) { duMsg('err', `「${duName(c)}」에는 발동하는 효과가 없습니다.`); duAfter(false); return; }
  if (DU.ev && DU.ev.type === 'summoned' && !DU.chain.length && !DU.res && !opt.winOk) {
    let st0 = null; try { st0 = duCanAct(c, effIdx); } catch (er) {}
    if (st0 && st0.win) { DUI.modal = { type: 'confirm', title: '소환 성공 직후입니다', okLabel: '대응 없음 — 이어서 발동', lines: ['기동 효과 · 일반 마법 같은 스펠 스피드 1의 효과는 소환 성공 직후에 바로 발동할 수 없습니다 (공식 Q&A #10040).', '상대가 이 소환에 대응해 발동할 카드 · 효과가 없으면, 서로 아무것도 발동하지 않은 것으로 하고 이어서 발동합니다. 상대가 대응한다면 「취소」를 누르고 그 카드를 먼저 발동하세요.'], go: () => { duSnap(); duEvClose(); duActivate(id, effIdx, Object.assign({}, opt, { winOk: true })); } }; renderDuel(); return; }
  }
  const row = duRow(c.kid) || {}, isST = row.ct !== 'monster';
  const chk = duActPre(c, f, p, e, effIdx, opt), key = duOptKey(c, e);
  { let tc = null; const dd = duDef(c, e); try { if (!(dd && (dd.when || []).some(w => w.ok && w.t === 'happened' && w.ev === 'move' && (w.window || 'thisTurn') === 'thisTurn'))) tc = duTurnCond(c, e, p); } catch (er) {} if (tc) chk.err.push(tc); }
  try { chk.err.push(...duActCond(c, e, p)); } catch (er) {}
  const l = { uid: DU.seq++, cid: c.id, kid: c.kid, p, eff: effIdx, isAct: !!e.isAct, tg: [], costB: [], costK: [], zone: { hand: 'hand', gy: 'gy', ban: 'banished' }[f.z] || 'field',
    wasSet: duOnField(f.z) && c.face === 'down', setTurn: duOnField(f.z) && c.face === 'down' && c.turn === DU.turnNo, segoc: !!opt.segoc, label: e.label, name: duName(c) };
  const cost = costSpec(e), spec = targetSpec(e);
  const costNote = [];
  const commit = () => {
    const j = duJudge(l), r = j && j.v ? j.v[j.v.length - 1] : null;
    // 엔진 메시지 중 체인 탭 화면을 가리키는 문장은 보드에 맞게 고친다. 유발 목록에서 올린 효과는 타이밍이 이미 확인된 것.
    const fix = (a) => a.filter(x => !(opt.trig && /공격 선언시에 발동하는 효과입니다|체인 0의 상황에서 유발/.test(x))).map(x => x.replace(/\s*위(?:의)? 「체인 0 · 상황」[^.]*\./g, '').replace('아래 「동시 유발 정리」 순서대로', '「유발된 효과」에 표시된 순서대로').replace(/\s*상단의 「[^」]*」을 켜세요\./, '').replace(/\s*상단에서 페이즈를 바꾸세요\./, '').trim()).filter(Boolean);
    const chk2 = { err: chk.err.concat(fix(r ? r.err : [])), warn: chk.warn.concat(fix(r ? r.warn : [])) };
    for (const tid of l.tg) { const tx = duFind(tid), pr = tx && duOnField(tx.z) ? duProp(tx.c, 'noTG') : null; if (pr && pr.some(x => !x.oppOnly || tx.c.ctrl !== p)) chk2.err.push(`「${duName(tx.c)}」은(는) ${pr.every(x => x.oppOnly) ? '상대의 ' : ''}효과의 대상이 되지 않습니다 (${[...new Set(pr.map(x => x.src))].join(' · ')}).`); }
    duConfirm(chk2, () => {
      duSnap();
      if (!DU.chain.length || !DU.baseDirty) DU.base = duOut();
      // 발동: 패의 마법·함정은 존에 놓고, 세트된 카드는 앞면으로
      if (e.isAct && f.z === 'hand') duMove(c.id, row.prop === 'field' ? 'fz' : 'st', { p, i: l.zi != null ? l.zi : undefined, face: 'up' });
      else if (duOnField(f.z) && c.face === 'down' && isST) c.face = 'up';
      // 코스트는 발동할 때 지불
      if (cost) {
        if (cost.type === 'lp') { const n = /절반/.test(cost.text || '') ? Math.floor(DU.p[p].lp / 2) : Number(String(cost.text || '').replace(/[^\d]/g, '')) || 0; if (n) duLP(p, -n, '코스트'); }
        else if (cost.type === 'detach') {
          const host = (c.mats && c.mats.length) ? c : (duMons(p).map(x => x.c).find(x => (x.mats || []).length) || c);
          for (let i = 0; i < (cost.n || 1); i++) { const pi = (l.costM || []).length ? (host.mats || []).findIndex(y => y.id === l.costM[i]) : -1; const mc = pi >= 0 ? host.mats.splice(pi, 1)[0] : (host.mats || []).pop(); if (!mc) { duMsg('warn', '제거할 엑시즈 소재가 부족합니다.'); break; } DU.p[mc.own].gy.push(mc); duLog(`「${duName(host)}」의 엑시즈 소재 「${duName(mc)}」을(를) 제거.`); duEv('gy', mc, { fromField: false }); }
        } else if (cost.self) { duSend(c.id, { banish: 'banish', discard: 'discard', release: 'release', deck: 'deck', gy: 'send' }[cost.type] || 'send', { by: p, cause: 'cost' }); DU.baseDirty = true; }
        if (l.costMill) { for (let k = 0; k < l.costMill; k++) { const t = DU.p[p].deck[0]; if (!t) break; duSend(t.id, 'send', { by: p, cost: true }); } duLog(`코스트: 덱 위에서 ${l.costMill}장을 묘지로 보냄.`); DU.baseDirty = true; }
        if (l.costCtr) { const y = duFind(l.costCtr.id); if (y) { y.c.ctr = Math.max(0, (y.c.ctr || 0) - l.costCtr.n); duLog(`코스트: 「${duName(y.c)}」의 카운터 ${l.costCtr.n}개 제거.`); } }
        l.costB.forEach(cid => { duSend(cid, (l.costHow && l.costHow[cid]) || { banish: 'banish', discard: 'discard', release: 'release', deck: 'deck', gy: 'send' }[cost.type] || 'send', { by: p, cause: 'cost' }); DU.baseDirty = true; });
      }
      if (key) DU.used[key] = true;
      { const dd = duDef(c, e); for (const st of (dd && dd.steps) || []) for (const a of st.acts) { const lk = a.lock; if (lk && lk.ok && lk.since === 'actTurn' && lk.who !== 'card' && lk.until === 'eot') (lk.who === 'either' ? [0, 1] : [lk.who === 'opp' ? duOther(p) : p]).forEach(q => DU.locks.push({ p: q, text: st.ko || '이 효과를 발동하는 턴의 제약', turn: DU.turnNo, until: 'eot', src: duName(c), lk, cid: c.id })); } }
      { const dd = duDef(c, e); if (dd && dd.limit && dd.limit.per === 'duel') { DU.usedD = DU.usedD || {}; const dk = duDuelKey(c, e, dd); DU.usedD[dk] = (DU.usedD[dk] || 0) + 1; } }
      if (l.tg.length) c.tgt = l.tg.slice();
      if (/이 효과를 발동(?:할 경우|하는 턴)[^.]*이 카드는 공격(?: 선언)?할 수 없다/.test(e.text)) c.noAtkT = DU.turnNo;
      DU.chain.push(l);
      duAccum({ ev: 'act', p, ct: row.ct, prop: row.prop, cid: c.id }); duCtrAcc({ ev: 'act', p, ct: row.ct, cid: c.id });
      DUI.trig = DUI.trig.filter(t => !(t.cid === c.id && t.eff === effIdx));
      duLog(`체인 ${DU.chain.length} · ${duPN(p)}: 「${l.name}」 ${e.label} 발동${l.tg.length ? ' (대상: ' + l.tg.map(t => { const x = duFind(t); return x ? '「' + duName(x.c) + '」' : '?'; }).join(' · ') + ')' : ''}${(l.decl || []).length ? ' (선언: ' + l.decl.map(duDeclKo).join(' · ') + ')' : ''}.`);
      if ((l.decl || []).length) duMsg('info', `「${l.name}」: ${l.decl.map(duDeclKo).join(' · ')}을(를) 선언했습니다.`);
      duEv('activate', c, { by: duCtrl(p) }); duRuleEv({ ev: 'act', cid: c.id, p });
      if (r) fix(r.info).forEach(x => duMsg('info', x));
      DU.prio = duOther(p); DU.passes = 0;
      duMsg('info', `체인 ${DU.chain.length}: 「${l.name}」 ${e.label}. 우선권이 ${duPN(DU.prio)}에게 넘어갑니다. 대응할 카드를 발동하거나 「패스」를 누르세요.`);
      DUI.evq = (DUI.evq || []).filter(x => x.type !== 'activate');
      duAfter(false);
    });
  };
  const pickTargets = () => {
    // 효과 정리 파일에 대상이 구조로 적혀 있으면 그것으로 고른다: 누구의 · 어디의 · 어떤 카드 · 몇 장
    { const dT = duDef(c, e), q = dT && dT.target && dT.target.fx ? dT.target : null;
      if (q && !DUI.noFile) {
        const n = q.n || 1, zs = q.zones, zok = (x) => zs.some(z => z === 'field' ? duOnField(x.z) : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === 'pz' ? (x.z === 'st' && !!x.c.pz) : z === x.z);
        const okk = (x) => zok(x) && !(q.other && x.c.id === c.id) && !(l.isAct && x.c.id === c.id) && duNpOk(q, x, p, c) !== false;
        const cnt = duAll().filter(okk).length, piles = zs.filter(z => z === 'gy' || z === 'ban'), noList = piles.length > 0;
        if (cnt < (q.upto ? 1 : n) && !noList) { chk.err.push(`대상으로 할 수 있는 카드가 없습니다 (${(e.text || '').match(/[^.。]*대상으로/) ? (e.text.match(/([^.。,，]*)대상으로/) || [0, ''])[1].trim().slice(0, 50) : ''}).`); commit(); return; }
        l.tg = []; l.tgSrc = 'file';
        DUI.pick = { title: `「${duName(c)}」 ${e.label}: 대상을 고르세요 (${n}장${q.upto ? '까지' : ''})`, cond: true, max: n, min: q.upto ? 1 : Math.min(n, Math.max(cnt, 1)), many: n > 1, sel: [], ok: okk, piles, done: (ids) => { l.tg = ids.slice(); commit(); } };
        renderDuel(); return;
      } }
    if (!spec || !spec.targeting) { commit(); return; }
    const zok = (x) => spec.zones.some(z => z === 'field' ? duOnField(x.z) : z === 'gy' ? x.z === 'gy' : x.z === 'ban');
    // 대상 문구에 적힌 조건(카드군 · 종족 · 속성 · 레벨 · 마법/함정 종류 · 뒷면)을 그대로 적용한다
    const tmm = String(e.text || '').match(/([^.。]*?)\s*(?:(\d+)장(까지)?)?(?:을|를)?\s*대상으로 (?:하고|하여|해서|해)/);
    let tobj = tmm ? tmm[1].split(/[,，]/).pop().replace(/자신(?:의)? (?:또는|이나|\/) 상대(?:의)?|자신이나 상대(?:의)?/g, '서로의') : '', tpred = null, exact = !!(tmm && tmm[2] && !tmm[3]);
    let sameN = false;
    { const em = tobj.match(/^(.*?)([^ ]+족|"[^"]+"(?: 몬스터| 카드)?)(?:과|와) ([^ ]+족인?|"[^"]+"(?: (?:[가-힣]+ )?(?:몬스터|마법 카드|함정 카드|카드))?)\s*(몬스터|카드)?(?:를|을)?\s*(?:각각 )?(?:\d+장씩|같은 수만큼)?\s*$/);
      if (em && /장씩/.test(tobj)) tobj = `${em[1]}${em[2]} ${em[4] || ''} 1장과 ${em[1]}${em[3].replace(/인$/, '')} ${em[4] || ''}`;
      else if (em && /같은 수만큼/.test(tobj)) { sameN = true; tobj = `${em[1]}${em[2]} ${em[4] || ''} 1장과 ${em[1]}${em[3]} ${em[4] || ''}`; }
      else { const em2 = tobj.match(/^(.*?)(?:와|과) (.*?)(?:를|을)?\s*각각 같은 수만큼\s*$/); if (em2) { sameN = true; tobj = `${em2[1]} 1장과 ${em2[2]}`; } } }
    const asSp = /마법 카드 취급의 몬스터/.test(tobj);
    if (tobj && !asSp && !/\d+장(?:과|와|,)|각각/.test(tobj)) { try { const f = duObjPred(tobj.replace(/이 카드 이외의|^.*?(?:발동할 수 있다|경우|때)[,，]?\s*/g, ' ')); if (f.n) tpred = f; } catch (er) {} }
    const fdOnly = /뒷면 표시|세트된/.test(tobj) && !/앞면/.test(tobj);
    const pzOnly = /펜듈럼 존/.test(tobj);
    // 「자신 묘지의 A 1장과 상대 필드의 B 1장을 대상으로」: 부분마다 따로 고른다
    const pm = tobj.match(/^(.*?)(\d+)장(?:과|와)\s*(.+)$/);
    if (pm && !/각각 같은|장(?:과|와).*장(?:과|와)/.test(tobj)) {
      const part = (txt0, n, base) => { const txt = txt0.replace(/"[^"]*"/g, ' ');
        const zs = [/필드|앞면 표시|뒷면 표시|세트된|몬스터 존|마법 & 함정 존/.test(txt) ? 'field' : null, /묘지/.test(txt) ? 'gy' : null, /제외/.test(txt) ? 'ban' : null].filter(Boolean);
        const whose = /상대/.test(txt) && !/자신|서로/.test(txt) ? 'opp' : /자신/.test(txt) && !/상대/.test(txt) ? 'self' : (zs.length || !base ? 'both' : base.whose);
        let pr = null; try { const f = duObjPred(txt0.replace(/이 카드 이외의|그 몬스터가 장착 가능한|^.*?(?:발동할 수 있다|경우|때)[,，]?\s*/g, ' ')); if (f.n) pr = f; } catch (er) {}
        const hasM = /몬스터/.test(txt), hasST = /마법|함정/.test(txt);
        return { txt: txt0.trim(), n, zs: zs.length ? zs : (base ? base.zs : ['field']), whose, pr, cat: hasM && !hasST ? 'mon' : 'any', fu: /앞면 표시/.test(txt), fd: /뒷면 표시|세트된/.test(txt) && !/앞면/.test(txt), stz: /마법 & 함정 존/.test(txt) };
      };
      const p1 = part(pm[1], +pm[2], null), p2 = part(pm[3], tmm[2] ? +tmm[2] : 1, p1), parts = [p1, p2];
      if (sameN) { p1.n = 99; p1.min = 1; p2.same = true; }
      l.tg = [];
      const okP = (k) => (x) => (x.c.id !== c.id || !/이 카드 이외|다른/.test(k.txt)) && !l.tg.includes(x.c.id) && x.c.kid && k.zs.some(z => z === 'field' ? duOnField(x.z) && (!k.stz || x.z === 'st' || x.z === 'fz') : x.z === z)
        && (k.cat !== 'mon' || duIsMon(x.c)) && (k.whose === 'both' || (k.whose === 'self') === ((duOnField(x.z) ? x.c.ctrl : x.c.own) === p)) && (!k.fu || x.c.face !== 'down') && (!k.fd || !duOnField(x.z) || x.c.face === 'down') && (!k.pr || k.pr(x.c));
      const stepT = (i) => {
        if (i >= parts.length) { commit(); return; }
        const k = parts[i], okk = okP(k);
        if (k.same) k.n = l.tg.length;
        if (duAll().filter(okk).length < (k.min || k.n)) { chk.err.push(`대상으로 할 수 있는 카드가 없습니다 (${k.txt.slice(0, 50)}).`); commit(); return; }
        DUI.pick = { title: `「${duName(c)}」 ${e.label}: 대상 ${i + 1}/${parts.length} — ${k.txt.slice(0, 40)} ${k.n >= 99 ? '(원하는 만큼)' : k.n + '장'}`, cond: !!k.pr, max: k.n, min: k.min || k.n, many: k.n > 1, sel: [], ok: okk, piles: k.zs.filter(z => z !== 'field'), done: (ids) => { l.tg.push(...ids); stepT(i + 1); } };
        renderDuel();
      };
      stepT(0); return;
    }
    const ok = (x) => x.c.id !== c.id || !/이 카드 이외|다른/.test(e.text) ? (zok(x) && (x.c.kid || (duOnField(x.z) && x.c.face === 'down' && !x.c.token)) && (!x.c.kid || !tpred || tpred(x.c)) && (!fdOnly || !duOnField(x.z) || x.c.face === 'down') && (!pzOnly || !!x.c.pz) && (!asSp || (!!x.c.asSpell || (x.z === 'st' && duIsMon(x.c))))
      && (spec.cat === 'any' || (spec.cat === 'mon') === (x.c.kid ? duIsMon(x.c) : (x.z === 'mz' || x.z === 'emz')))
      && (spec.whose === 'both' || (spec.whose === 'self') === ((duOnField(x.z) ? x.c.ctrl : x.c.own) === p))
      && (!spec.faceup || x.c.face !== 'down')) : false;
    if (!duAll().some(ok)) { chk.err.push(`대상으로 할 수 있는 카드가 없습니다${tobj ? ' (' + tobj.trim().slice(0, 50) + ')' : ''}.`); commit(); return; }
    if (exact && spec.max > 1 && spec.max < 90 && duAll().filter(ok).length < spec.max) { chk.err.push(`대상으로 할 카드가 부족합니다 (${spec.max}장 필요).`); commit(); return; }
    DUI.pick = { title: `「${duName(c)}」 ${e.label}: 대상을 고르세요${spec.max > 1 ? ' (' + spec.max + (exact ? '장)' : '장까지)') : ''}`, cond: !!tpred || asSp, max: spec.max, min: exact && spec.max < 90 ? spec.max : 1, many: spec.max > 1, sel: [], ok, piles: spec.zones.filter(z => z !== 'field'), done: (ids) => { l.tg = ids; commit(); } };
    renderDuel();
  };
  const pickCost = () => {
    // 덱 위에서 카드를 N장(까지) 묘지로 보내는 코스트: 몇 장 보낼지 정한다 (정해진 장수면 묻지 않는다)
    { const hd = (String(e.text || '').replace(/^[\u2460-\u2473]\s*[:：]\s*/, '').match(/^([\s\S]*?)(?:발동할 수 있다|발동한다)/) || [])[1] || '';
      const mm = hd.match(/덱(?:의)?\s*(?:맨 )?위에서\s*(?:카드를?\s*)?(\d+)장(까지)?(?:을|를)?\s*묘지로 보내(?:고|어|서|며)/);
      if (mm && l.costMill == null) { const mx = Math.min(+mm[1], DU.p[p].deck.length);
        if (mx < 1 || (!mm[2] && mx < +mm[1])) { chk.err.push(`코스트로 덱 위에서 묘지로 보낼 카드가 부족합니다 (${mm[0].trim()}).`); l.costMill = 0; }
        else if (!mm[2] || mx === 1) l.costMill = mx;
        else { DUI.modal = { type: 'choice', title: `코스트: 덱 위에서 몇 장을 묘지로 보낼까요? (${mm[1]}장까지)`, opts: Array.from({ length: mx }, (_, k) => [k + 1, (k + 1) + '장']), done: (v) => { l.costMill = +v; pickCost(); } }; renderDuel(); return; } } }
    if (cost && cost.type === 'detach') {
      const host = (c.mats && c.mats.length) ? c : (duMons(p).map(y => y.c).find(y => (y.mats || []).length) || c), n = cost.n || 1;
      if ((host.mats || []).length > n) { duMatPick(host, n, '코스트로 제거할 엑시즈 소재', (ids) => { l.costM = ids; pickTargets(); }); return; }
    }
    if (cost && cost.type === 'counter') {
      // 카운터를 제거하는 코스트: 이 카드(또는 고른 카드)의 카운터를 실제로 줄인다
      const has = (y) => duOnField(y.z) && (y.c.ctr || 0) > 0 && (cost.own ? y.c.id === c.id : y.c.ctrl === p), cand = duAll().filter(has), n = cost.cn || 1;
      if (!cand.length || cand.reduce((a2, y) => a2 + y.c.ctr, 0) < n) { chk.err.push(`코스트로 제거할 카운터가 부족합니다 (${cost.text}).`); pickTargets(); return; }
      const take = (y) => { l.costCtr = { id: y.c.id, n: Math.min(n, y.c.ctr) }; pickTargets(); };
      if (cand.length === 1) { take(cand[0]); return; }
      DUI.pick = { title: `코스트: ${cost.text} — 카운터를 제거할 카드`, max: 1, min: 1, sel: [], ok: has, done: (ids) => take(duFind(ids[0])) }; renderDuel(); return;
    }
    // 효과 정리 파일에 코스트가 구조로 적혀 있으면 그것으로 고른다: 어디의 · 어떤 카드 · 몇 장을 · 어떻게 (버리기 / 묘지로 / 제외 / 릴리스 / 덱으로)
    { const dC = duDef(c, e), ks = dC && cost && !cost.self && !DUI.noFile ? (dC.cost || []).filter(k => !['detach', 'pay'].includes(k.act)) : [];
      if (ks.length && ks.every(k => k.fx)) {
        l.costB = []; l.costHow = {}; l.costSrc = 'file';
        const HOW = { discard: 'discard', send: 'send', banish: 'banish', release: 'release', todeck: 'deck', bounce: 'hand' }, KO = { discard: '버리기', send: '묘지로 보내기', banish: '제외', release: '릴리스', todeck: '덱으로 되돌리기', bounce: '패로 되돌리기' };
        const stepF = (i) => {
          if (i >= ks.length) { pickTargets(); return; }
          const k = ks[i], q = k.obj, n = q.n || 1, zs = q.zones, zok = (x) => zs.some(z => z === 'field' ? duOnField(x.z) : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === x.z);
          const okk = (x) => zok(x) && x.c.id !== c.id && !l.costB.includes(x.c.id) && (q.whose === 'opp' ? (duOnField(x.z) ? x.c.ctrl : x.c.own) !== p : (duOnField(x.z) ? x.c.ctrl : x.c.own) === p) && duNpOk(Object.assign({}, q, { whose: undefined }), x, p, c) !== false;
          const cnt = duAll().filter(okk).length;
          if (cnt < n) { chk.err.push(`코스트로 낼 수 있는 카드가 부족합니다 (${KO[k.act]} ${n}장, 낼 수 있는 카드 ${cnt}장).`); pickTargets(); return; }
          DUI.pick = { title: `코스트 — ${KO[k.act]} ${n}장`, cond: true, max: n, min: n, many: n > 1, sel: [], ok: okk, piles: zs.filter(z => z === 'gy' || z === 'ban'), done: (ids) => { ids.forEach(id => { l.costB.push(id); l.costHow[id] = HOW[k.act]; }); stepF(i + 1); } };
          renderDuel();
        };
        stepF(0); return;
      } }
    if (!cost || cost.self || ['lp', 'detach', 'reveal'].includes(cost.type) || !cost.n) { pickTargets(); return; }
    const head0 = (String(e.text || '').replace(/^[\u2460-\u2473]\s*[:：]\s*/, '').match(/^([\s\S]*?)(?:발동할 수 있다|발동한다)/) || [])[1] || '';
    let specs = []; try { specs = duCostParse(head0.split(/[.。]/).pop().replace(/^[^,、]*?(?:턴에|페이즈에|경우|때)[,、]\s*/, '')); } catch (er) {}
    const z = { field: 'field', '묘지': 'gy', '패': 'hand', '제외': 'ban' }[cost.zone];
    const ko = { banish: '제외', discard: '버리기', release: '릴리스', deck: '덱으로 되돌리기', gy: '묘지로 보내기' }[cost.type];
    if (!z) {
      // 덱 · 엑스트라 덱에서 내는 코스트
      const zone = cost.zone === '엑스트라 덱' ? 'extra' : 'deck';
      const dk = specs.find(k => k.kind === 'pick' && !k.zs.some(zz => ['hand', 'field', 'gy', 'ban'].includes(zz) && !/덱/.test(k.text)) && k.pred.n) || specs.find(k => k.kind === 'pick' && /덱/.test(k.text) && k.pred.n);
      DUI.modal = { type: 'pile', title: `코스트: ${cost.zone}에서 ${cost.n}장 ${ko}`, p, zones: [zone], n: cost.n, sel: [], ok: dk ? (cc) => !cc.kid || ((!dk.mon || duIsMon(cc)) && dk.pred(cc)) : null, done: (ids) => { ids.forEach(cid => duSend(cid, cost.type === 'banish' ? 'banish' : 'send', { by: p })); pickTargets(); } };
      renderDuel(); return;
    }
    // 코스트 문장에 적힌 조건(카드군 · 종류 · 위치 · 앞면/뒷면)에 맞는 카드만 고를 수 있다
    const zOk = (k, x, q) => k.zs.some(zz => zz === 'field' ? duOnField(x.z) && x.c.ctrl === q && (k.fd ? x.c.face === 'down' : !/앞면 표시/.test(k.text) || x.c.face !== 'down') : x.z === zz && x.c.own === q);
    const okOf = (k, taken) => (x) => { const q = k.whose === 'opp' ? duOther(p) : p; if (k.eqHost) return x.c.id === c.eq; if (x.c.id === c.id || taken.includes(x.c.id) || !zOk(k, x, q)) return false; if (!x.c.kid) return x.z === 'hand' || x.c.face === 'down'; if (k.mon && !duIsMon(x.c)) return false; if (k.ct && (duRow(x.c.kid) || {}).ct !== k.ct) return false; if (/마법 \/ 함정|마법 · 함정/.test(k.text) && !/몬스터/.test(k.text) && duIsMon(x.c) && !x.c.asSpell) return false; return !k.pred.n || k.pred(x.c); };
    const cps = specs.filter(k => k.kind === 'pick' && !k.sum && !k.zs.some(zz => !['hand', 'field', 'gy', 'ban'].includes(zz)));
    if (cps.length) {
      l.costB = []; l.costHow = {};
      const stepC = (i) => {
        if (i >= cps.length) { pickTargets(); return; }
        const k = cps[i], ok = okOf(k, l.costB), have = duAll().filter(ok).length;
        if (have < k.min) { chk.err.push(`코스트로 낼 수 있는 카드가 없습니다: ${k.text.trim()}`); pickTargets(); return; }
        if (k.all) { duAll().filter(ok).forEach(y => { l.costB.push(y.c.id); l.costHow[y.c.id] = k.act; }); stepC(i + 1); return; }
        const piles = k.zs.filter(zz => zz === 'gy' || zz === 'ban');
        DUI.pick = { title: `코스트: ${k.text.trim().slice(0, 60)}`, cond: true, max: k.n, min: k.min, sel: [], many: k.n > 1, ok, piles, done: (ids) => { ids.forEach(cid => { l.costB.push(cid); l.costHow[cid] = k.act; }); stepC(i + 1); } };
        renderDuel();
      };
      stepC(0); return;
    }
    const ok = (x) => x.c.id !== c.id && (z === 'field' ? duOnField(x.z) && x.c.ctrl === p : x.z === z && x.c.own === p);
    if (duAll().filter(ok).length < cost.n) { chk.err.push(`코스트로 ${ko}할 카드가 부족합니다 (${cost.zone} ${cost.n}장).`); pickTargets(); return; }
    DUI.pick = { title: `코스트: ${cost.zone === 'field' ? '필드' : cost.zone}의 카드 ${cost.n}장 ${ko}`, max: cost.n, min: cost.n, sel: [], ok, piles: z === 'field' || z === 'hand' ? [] : [z], done: (ids) => { l.costB = ids; pickTargets(); } };
    renderDuel();
  };
  // 발동 자체가 룰에 맞지 않으면 코스트·대상을 고르기 전에 먼저 알린다
  const pickZone0 = () => { if (e.isAct && f.z === 'hand' && (duRow(c.kid) || {}).prop !== 'field' && !DUI.dry) duZoneAsk(c, p, 'st', (zn) => { if (zn) l.zi = zn.i; pickCost(); }); else pickCost(); };
  // 선언: 「속성을 1개 선언하고」「카드명을 1개 선언하고」 — 발동할 때 정하고, 체인에 함께 기록한다 (상대도 볼 수 있는 정보)
  const pickZone = () => { const ds = ((duDef(c, e) || {}).when || []).filter(w => w.t === 'declare'); if (!ds.length || DUI.dry) { pickZone0(); return; } l.decl = []; const go = (i) => { if (i >= ds.length) { pickZone0(); return; } duDeclare(ds[i], `「${duName(c)}」 ${e.label}`, (v) => { l.decl.push({ what: ds[i].what, value: v }); go(i + 1); }); }; go(0); };
  if (chk.err.length) duConfirm({ err: chk.err.splice(0), warn: chk.warn.splice(0) }, pickZone); else pickZone();
}
// 소환 성공 직후의 시점을 닫는다 (서로 아무것도 발동하지 않음 → 턴 플레이어가 기동 효과 · 일반 마법 등을 쓸 수 있는 상태)
function duEvClose(say) {
  if (!(DU.ev && DU.ev.type === 'summoned') || DU.chain.length || DU.res) return false;
  DU.ev = null; DU.passes = 0; DU.prio = DU.turn; if (say !== false) duLog('소환 성공 시점: 서로 아무것도 발동하지 않았습니다.'); return true;
}
function duPass() {
  if (!DU.chain.length) { if (DU.ev && DU.ev.type === 'summoned' && !DU.res) { duSnap(); duEvClose(); duAfter(false); } return; }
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
  const e = l.synth ? { text: l.synth, label: l.label } : (c ? duEffs(c)[l.eff] : null), list = [];
  let curS = null, sIdx = -1, late = false; const cov = new Map();
  const add = (label, run, auto = true) => { if (curS != null) cov.set(curS, (cov.get(curS) || 0) + 1); if (!list.some(x => x.label === label)) list.push({ label, run, auto, done: false, ord: (sIdx < 0 ? -1 : sIdx * 10) + (late ? 5 : 0) }); };
  if (S.s === 'ok' && e) {
    const r = l.synth ? l.synth : (resolvePart(e.text) || '');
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
      const a = subjM(s); if (a.length) { a.filter(cc => cc.id === l.cid || !shield(cc)).forEach(fn); next(); return; }
      DUI.pick = { title: `${label} — 적용할 몬스터를 고르세요`, max: 5, min: 1, sel: [], ok: isMZ, done: (ids) => { ids.map(duFind).filter(Boolean).forEach(x => fn(x.c)); next(); } }; renderDuel();
    });
    const rc = duResCtx();
    // 효과를 받지 않는 카드 · 효과로 파괴되지 않는 카드에는 적용하지 않는다
    const shield = (cc, how) => {
      const f2 = duFind(cc.id); if (!f2 || !duOnField(f2.z) || cc.face === 'down') return false;
      const im = duPropHit(cc, 'immune', rc), nd = how === 'destroy' ? duPropHit(cc, 'noED', rc) : null, h = im || nd;
      if (!h) return false;
      const t = `「${duName(cc)}」은(는) ${im ? '이 효과를 받지 않습니다' : '효과로는 파괴되지 않습니다'} (${[...new Set(h.map(y => y.src))].join(' · ')}).`;
      duLog(t); duMsg('info', t); return true;
    };
    // ----- 효과 정리 파일로 처리하는 문장 -----
    // 파일의 처리 문장(steps) 가운데 fx 표시가 있는 것은 파일의 구조(무엇을 · 어디에서 · 몇 장 · 어디로)만으로 실행한다.
    // 그 밖의 문장은 아래에서 예전처럼 카드 문장을 읽어 처리한다.
    const fdef = !l.synth && c && !DUI.noFile ? duDef(c, e) : null, fnorm = (t) => String(t || '').replace(/[\s.。,，、]/g, '');
    const fmap = new Map(); if (fdef) for (const st of fdef.steps || []) if (st.fx && st.ko) fmap.set(fnorm(st.ko), st);
    const fLock = new Map(); if (fdef) for (const st of fdef.steps || []) if (st.ko) { const a = st.acts.find(y => y.lock && y.lock.ok); if (a && st.acts.length === 1) fLock.set(fnorm(st.ko), a.lock); }
    const rSents = r.split(/(?<=[가-힣)\]"][.。])\s+/), fUse = new Map(); for (const s0 of rSents) { const st = fmap.get(fnorm(s0)); if (st) fUse.set(s0, st); }
    const FX_MV = { destroy: 'destroy', discard: 'discard', send: 'gy', banish: 'banish', bounce: 'hand', add: 'hand', todeck: 'deck', ss: 'summon' }, fKinds = new Set();
    for (const st of fUse.values()) for (const a of st.acts) { if (a.passive) continue; if (a.ctl) fKinds.add('control'); else if (a.posTo) fKinds.add('facedown'); else if (!a.lp && !a.stat && a.obj && (a.obj.self || a.obj.ref)) fKinds.add(FX_MV[a.v]); }
    const FX_KO = { ss: '특수 소환', add: '패에 넣기', destroy: '파괴', banish: '제외', send: '묘지로 보내기', bounce: '패로 되돌리기', todeck: '덱으로 되돌리기', discard: '버리기', draw: '드로우' };
    const fileStep = (st, s0) => st.acts.filter(a => !a.passive).forEach((a, ai) => {
      const q = a.obj || {}, toP = a.toP === 'opp' ? op : p, n = q.all ? 99 : (q.n || 1), optional = !!a.opt || !!q.upto;
      const xk = a.lp ? `LP ${a.lp.delta > 0 ? '+' : ''}${a.lp.delta}` : a.stat ? `${a.stat.keys.map(k => k === 'atk' ? '공격력' : '수비력').join(' / ')} ${a.stat.delta > 0 ? '+' : ''}${a.stat.delta}` : a.ctl ? '컨트롤 얻기' : a.posTo ? '표시 형식 변경' : null;
      const label = `${xk || FX_KO[a.v]}${a.v === 'draw' ? ` ${a.n}장` : ''}: ${s0.trim().slice(0, 56)}${st.acts.length > 1 ? ` (${ai + 1})` : ''}`;
      add(label, (next) => {
        // 이동이 아닌 처리: LP · 공격력 / 수비력 · 컨트롤 · 표시 형식
        if (a.lp) { (a.lp.who === 'opp' ? [op] : a.lp.who === 'either' ? [p, op] : [p]).forEach(x => { if (a.lp.delta < 0) { const sh = duAll().find(y => duOnField(y.z) && y.c.ctrl === x && y.c.face !== 'down' && duMiscHas(y.c, 'noEffDmg')); if (sh) { duMsg('info', `「${duName(sh.c)}」의 효과로 ${duPN(x)}이(가) 받는 효과 데미지는 0이 됩니다.`); return; } } duLP(x, a.lp.delta, a.lp.delta < 0 ? '효과 데미지' : '회복'); }); next(); return; }
        if (a.stat || a.ctl || a.posTo) {
          const X = a.stat || a.ctl || a.posTo, run = (ids) => { ids.forEach(id => { const y = duFind(id); if (!y || !(y.z === 'mz' || y.z === 'emz')) return; if (y.c.id !== l.cid && shield(y.c)) return;
              if (a.stat) a.stat.keys.forEach(k => duMod(y.c, k, a.stat.delta, null, a.stat.until === 'eot'));
              else if (a.ctl) { const was = y.c.ctrl; duControl(id, p); if (a.ctl.until === 'eot' && was !== p) (DU.ctlBack = DU.ctlBack || []).push({ cid: id, to: was, turn: DU.turnNo }); }
              else { const to = a.posTo.to; if (to === 'set') { y.c.face = 'down'; y.c.pos = 'def'; delete y.c.mod; duEv('facedown', y.c, {}); } else if (!duIsLink(y.c)) { const np2 = to === 'toggle' ? (y.c.face === 'down' ? 'atk' : y.c.pos === 'atk' ? 'def' : 'atk') : to; const wasDown = y.c.face === 'down'; y.c.face = 'up'; y.c.pos = np2; if (wasDown) duEv('summon', y.c, { sub: 'flip', flipOnly: true }); } duLog(`「${duName(y.c)}」: 표시 형식 변경.`); } }); duAuraClear(); next(); };
          if (X.on === 'self') { run([l.cid]); return; }
          const ids = l.tg.length ? l.tg.slice() : (R.fxLast || []).slice(); if (ids.length) { run(ids); return; }
          DUI.pick = { title: `${xk} — 적용할 몬스터를 고르세요`, max: 5, min: 1, many: true, sel: [], ok: isMZ, done: run }; renderDuel(); return;
        }
        if (a.v === 'draw') { (q.whose === 'opp' ? [op] : q.whose === 'either' ? [p, op] : [p]).forEach(x => duDraw(x, a.n)); next(); return; }
        // 어디의 카드인지 적혀 있지 않으면: 덱 · 패 · 엑스트라 덱은 자신의 것, 필드 · 묘지 · 제외는 양쪽
        const zs = q.zones || [], own = (x) => duOnField(x.z) ? x.c.ctrl : x.c.own;
        const match = (x) => { if (!q.whose && ['deck', 'hand', 'extra'].includes(x.z) && own(x) !== p) return false; if (x.c.id === l.cid && !q.self && duOnField(x.z) && a.v !== 'destroy' && q.other) return false; return duNpOk(Object.assign({}, q, { self: false, ref: false }), x, p, c); };
        const apply = (ids) => {
          R.fxLast = ids.slice();
          const go = (i) => {
            if (i >= ids.length) { duAuraClear(); next(); return; }
            const y = duFind(ids[i]); if (!y) { go(i + 1); return; }
            if (a.v === 'ss') { if (duOnField(y.z)) { go(i + 1); return; } duSpecial(ids[i], toP, () => { const z = duFind(ids[i]); if (z && duOnField(z.z) && a.negated) z.c.neg = true; go(i + 1); }, a.pos === 'def' || a.pos === 'atk' ? { pos: a.pos } : undefined); return; }
            if (duOnField(y.z) && y.c.id !== l.cid && shield(y.c, a.v === 'destroy' ? 'destroy' : undefined)) { go(i + 1); return; }
            if (a.v === 'destroy') { duDestroy(ids[i], p, 'effect', () => go(i + 1)); return; }
            duSend(ids[i], { add: 'hand', bounce: 'hand', banish: 'banish', send: 'send', todeck: 'deck', discard: 'discard' }[a.v], { by: p }); go(i + 1);
          };
          go(0);
        };
        if (q.self) { apply([l.cid]); return; }
        if (q.ref) { const ids = l.tg.length ? l.tg.slice() : (R.fxLast || []).slice(); if (ids.length) { apply(ids); return; }
          DUI.pick = { title: `${FX_KO[a.v]} — 가리키는 카드를 고르세요: ${s0.trim().slice(0, 40)}`, cond: true, max: 5, min: 1, many: true, sel: [], ok: (x) => !!x.c.kid || duOnField(x.z), piles: ['gy', 'ban'], done: apply }; renderDuel(); return; }
        const zok = (x) => zs.some(z => z === 'field' ? duOnField(x.z) : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === 'pz' ? (x.z === 'st' && !!x.c.pz) : z === x.z);
        const cands = duAll().filter(x => zok(x) && match(x) !== false);
        if (q.all) { apply(cands.filter(x => match(x) === true || !x.c.kid).map(x => x.c.id)); return; }
        const pileOnly = zs.every(z => ['deck', 'extra', 'hand', 'gy', 'ban'].includes(z)), one = q.whose === 'opp' ? op : q.whose === 'self' || zs.every(z => ['deck', 'extra', 'hand'].includes(z)) ? p : null;
        const P0 = one != null ? DU.p[one] : null, noList = !!P0 && P0.noList && zs.some(z => (z === 'deck' || z === 'extra') && !P0[z].length);
        if (!cands.length && !noList) { duMsg('info', `조건에 맞는 카드가 없습니다: ${s0.trim().slice(0, 50)}`); next(); return; }
        if (pileOnly && one != null) {
          duPickPile(one, zs, `${FX_KO[a.v]}할 카드`, (ids) => apply(ids), null, { n, hint: s0.trim().slice(0, 50), ok: (cc) => { const x = duFind(cc.id); return !x || match(x) !== false; },
            check: (ids, avail) => ids.length > n ? `${n}장까지만 고를 수 있습니다.` : !optional && ids.length < Math.min(n, avail) ? `${Math.min(n, avail)}장을 골라야 합니다 (지금 ${ids.length}장).` : null });
          return;
        }
        DUI.pick = { title: `${FX_KO[a.v]}할 카드 ${n}장${q.upto ? '까지' : ''}: ${s0.trim().slice(0, 40)}`, cond: true, max: n, min: optional ? 0 : Math.min(n, cands.length), many: n > 1 || optional, sel: [], ok: (x) => zok(x) && match(x) !== false, piles: zs.filter(z => ['gy', 'ban', 'deck', 'extra'].includes(z)), done: apply }; renderDuel();
      }, !a.opt);
      list[list.length - 1].src = 'file';
    });
    const movedKinds = new Set();
    for (const mv of S.moves) {
      const x = duFind(mv.cid); if (!x) continue;
      const how = { destroy: 'destroy', discard: 'discard', gy: 'send', banish: 'banish', hand: 'hand', deck: 'deck', release: 'release' }[mv.type] || null;
      movedKinds.add(mv.type);
      if (fKinds.has(mv.type)) continue;   // 이 종류의 이동은 정리 파일의 처리 문장이 맡는다
      if (how) add(`「${duName(x.c)}」 → ${{ destroy: '파괴', discard: '버림', send: '묘지로', banish: '제외', hand: '패로', deck: '덱으로', release: '릴리스' }[how]}`, (next) => { const y = duFind(mv.cid); if (!y || shield(y.c, how)) { next(); return; } if (how === 'destroy') duDestroy(mv.cid, p, 'effect', () => next()); else { duSend(mv.cid, how, { by: p }); next(); } });
      else if (mv.type === 'summon') add(`「${duName(x.c)}」 특수 소환`, (next) => { const y = duFind(mv.cid); if (y && !duOnField(y.z)) duSpecial(mv.cid, p, next); else next(); });
      else if (mv.type === 'control') add(`「${duName(x.c)}」의 컨트롤을 얻음`, (next) => { duControl(mv.cid, p); next(); });
      else if (mv.type === 'facedown') add(`「${duName(x.c)}」 → 뒷면 수비 표시`, (next) => { x.c.face = 'down'; x.c.pos = 'def'; next(); });
    }
    const persistAct = l.isAct && duIsPersist(duRow(l.kid) || {}), pSkip = (s) => persistAct && !/턴 종료시까지|엔드 페이즈|이 턴/.test(s);
    const who = (s) => /서로|양쪽 플레이어/.test(s) ? [p, op] : /상대는|상대가|상대에게|상대의 LP/.test(s) && !/자신은/.test(s) ? [op] : [p];
    for (const s of rSents) {
      curS = s; sIdx++; if (!cov.has(s)) cov.set(s, 0);
      if (fUse.has(s)) { const n0 = list.length; fileStep(fUse.get(s), s); if (list.length > n0) continue; }
      let m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11;
      { // 엑시즈 소재로 한다
        const xv = s.match(/엑시즈 소재로 (?:한다|하고(?! 있)|할 수 있다|할 수도 있다)/);
        if (xv && !/엑시즈 소재로 하고 있|소재로 하여 엑시즈 소환|엑시즈 소재로 할 수 없/.test(s)) {
          const pre = s.slice(0, xv.index).replace(/\s*(?:아래에 )?(?:겹쳐|겹치고)\s*$/, '').trim();
          const HR = /(?:^|[\s,，])((?:필드의 |묘지의 )?이 카드|그 (?:엑시즈 )?몬스터|선택한 (?:자신(?:의)? )?(?:엑시즈 )?몬스터|(?:이 카드의 발동시에 )?대상(?:의|으로 한)? (?:엑시즈 )?몬스터|장착 몬스터|(?:이 효과로|그) 특수 소환한 (?:엑시즈 )?몬스터|자신(?:의)? 필드(?: 위)?의 [^,，]*?엑시즈 몬스터(?: \d+장)?|그)(?:의)?\s*(?:아래에|아래)?\s*((?:이 카드|그 몬스터|그 카드)(?:를|을))?\s*$/;
          const hm = pre.match(HR);
          let hostTxt = hm ? hm[1] : '', objTxt = hm ? (hm[2] ? hm[2] : pre.slice(0, hm.index)) : pre;
          const lateStep = /특수 소환(?:하고|한 후|하여)[,，]/.test(objTxt); objTxt = objTxt.split(/(?:하고|하여|한 후)[,，]\s*/).pop();
          objTxt = objTxt.replace(/\s*전부\s*$/, '').replace(/[,，]\s*$/, '').replace(/(?:를|을)\s*(?:고르고|골라|선택하고|선택하여)?[,，]?\s*$/, '').replace(/(?:를|을)\s*$/, '').trim();
          if (!hm && /^(?:.*[,，]\s*)?이 카드$/.test(objTxt)) { hostTxt = '대상'; }
          late = lateStep; if (objTxt) add(`엑시즈 소재로 겹치기: ${(objTxt + ' → ' + (hostTxt === '그' ? '그 엑시즈 몬스터' : hostTxt || '엑시즈 몬스터')).slice(0, 60)}`, (next) => {
            const isHost = (y) => y && (y.z === 'mz' || y.z === 'emz') && duIsXyz(y.c);
            const attach = (hid, ids) => { const h = duFind(hid); if (!h) { next(); return; } ids.forEach(t => { if (t === hid) return; const y = duRemove(t); if (!y) return; (y.c.mats || []).forEach(mc => (h.c.mats = h.c.mats || []).push(mc)); (h.c.mats = h.c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); duLog(`「${duName(h.c)}」: 「${duName(y.c)}」을(를) 엑시즈 소재로.`); }); duAuraClear(); next(); };
            const withHost = (ids) => {
              if (!ids.length) { next(); return; }
              let cand = R.lastSS && /^그$|특수 소환한/.test(hostTxt) && isHost(duFind(R.lastSS)) ? [duFind(R.lastSS)] : /이 카드/.test(hostTxt) ? [duFind(l.cid)].filter(isHost) : /장착 몬스터/.test(hostTxt) ? [duFind((duFind(l.cid) || { c: {} }).c.eq)].filter(isHost) : tgs().filter(isHost).filter(y => !ids.includes(y.c.id));
              if (!cand.length && !/이 카드|장착 몬스터/.test(hostTxt)) cand = duAll().filter(y => isHost(y) && !ids.includes(y.c.id) && (!/자신/.test(hostTxt) || y.c.ctrl === p));
              if (!cand.length) { duMsg('info', '소재를 겹칠 엑시즈 몬스터가 필드에 없습니다.'); next(); return; }
              if (cand.length === 1) { attach(cand[0].c.id, ids); return; }
              DUI.pick = { title: '어느 엑시즈 몬스터의 소재로 할까요?', max: 1, min: 1, sel: [], ok: (y) => cand.some(a2 => a2.c.id === y.c.id), done: (hid) => attach(hid[0], ids) }; renderDuel();
            };
            // 상대 필드의 엑시즈 소재를 옮기는 효과
            const sm = objTxt.match(/(상대|자신)? ?필드(?: 위)?의 엑시즈 소재(?:를)? ?(\d+)개|그 중의 (\d+)개/);
            if (sm) { const from = duAll().filter(y => isHost(y) && (y.c.mats || []).length && (sm[1] !== '자신' ? y.c.ctrl === op : y.c.ctrl === p)); if (!from.length) { duMsg('info', '옮길 엑시즈 소재가 없습니다.'); next(); return; }
              const src = from[0], n = Math.min(+(sm[2] || sm[3] || 1), src.c.mats.length), moved = src.c.mats.splice(0, n);
              let cand = /이 카드/.test(hostTxt) ? [duFind(l.cid)].filter(isHost) : tgs().filter(isHost).filter(y => y.c.id !== src.c.id); if (!cand.length) cand = duAll().filter(y => isHost(y) && y.c.ctrl === p && y.c.id !== src.c.id);
              if (!cand.length) { src.c.mats.unshift(...moved); duMsg('info', '소재를 겹칠 엑시즈 몬스터가 없습니다.'); next(); return; }
              moved.forEach(mc => (cand[0].c.mats = cand[0].c.mats || []).push(mc)); duLog(`「${duName(src.c)}」의 엑시즈 소재 ${n}개를 「${duName(cand[0].c)}」의 소재로.`); duAuraClear(); next(); return; }
            if (/이 카드 (?:및|와) 이 카드의 장착 카드/.test(objTxt)) { withHost([l.cid].concat(duAll().filter(y => y.c.eq === l.cid).map(y => y.c.id))); return; }
            if (/(?:^|[\s,，])이 카드$/.test(objTxt) || /^(?:필드의 |묘지의 )?이 카드$/.test(objTxt)) { withHost([l.cid]); return; }
            if (/^(?:그|대상|선택한)/.test(objTxt.split(/[,，]/).pop().trim())) { const tg2 = tgs().filter(y => !(isHost(y) && hostTxt && !/이 카드/.test(hostTxt))).map(y => y.c.id); const t3 = tg2.length ? tg2 : tgs().map(y => y.c.id); if (t3.length) { withHost(t3.filter(t => t !== l.cid || true)); return; } }
            const oz0 = objTxt.split(/[,，]/).pop(), oz = oz0.replace(/"[^"]*"/g, ' ');
            const cnt = oz.match(/(\d+)장(까지)?/), nn = cnt ? +cnt[1] : /임의의 수|전부/.test(oz) ? 99 : 1, zs = [/묘지/.test(oz) ? 'gy' : null, /패/.test(oz) ? 'hand' : null, /(?<!엑스트라 )덱/.test(oz) ? 'deck' : null, /엑스트라 덱/.test(oz) ? 'extra' : null, /제외/.test(oz) ? 'ban' : null, /필드/.test(oz) ? 'field' : null].filter(Boolean), pr = duObjPred(oz0.replace(/\d+장(?:까지)?|임의의 수만큼|다른|이 카드 이외의|\(앞면 표시\)/g, ' '));
            const who2 = /상대/.test(oz) && !/자신/.test(oz) ? op : /자신/.test(oz) && !/상대/.test(oz) ? p : null, mon = /몬스터/.test(oz.replace(/"[^"]*"/g, ''));
            const hostId = /이 카드/.test(hostTxt) ? l.cid : -1;
            const okk = (y) => y.c.id !== hostId && (zs.length ? zs.some(z => z === 'field' ? duOnField(y.z) && y.c.face !== 'down' : y.z === z) : (y.z !== 'extra' && y.z !== 'deck')) && (who2 == null || (duOnField(y.z) ? y.c.ctrl : y.c.own) === who2) && (!y.c.kid || ((!mon || duIsMon(y.c)) && (!pr.n || pr(y.c))));
            const av = duAll().filter(okk).length; if (!av) { duMsg('info', `소재로 할 카드가 없습니다 (${oz.trim().slice(0, 40)}).`); next(); return; }
            DUI.pick = { title: `엑시즈 소재로 할 카드${nn >= 99 ? '' : ' ' + nn + '장'}: ${oz.trim().slice(0, 44)}`, cond: true, max: Math.min(nn, av), min: nn >= 99 || (cnt && cnt[2]) ? 1 : Math.min(nn, av), many: nn > 1, sel: [], ok: okk, piles: zs.filter(z => z !== 'field' && z !== 'hand'), done: withHost }; renderDuel();
          }, false); late = false;
        }
        // 장착 카드로 취급하고 이 카드에 장착한다
        const qm = s.match(/([^,，.。]*?)(?:(\d+)장)?(?:를|을) 장착 (?:마법 )?카드로 취급(?:하고|하여|해|해서),? ?(이 카드|그 몬스터|자신 필드의 [^,，.。]*?몬스터(?: \d+장)?)에 장착(?:한다|할 수 있다|하고)/);
        if (qm && !list.some(y => /에 장착$/.test(y.label))) add(`장착 카드로 취급해 장착: ${qm[0].slice(0, 50)}`, (next) => {
          const hostOf = (done) => { if (/이 카드/.test(qm[3])) { done(l.cid); return; } const hs = tgs().filter(isMZ); if (hs.length === 1 && !/그 몬스터|대상/.test(qm[1])) { done(hs[0].c.id); return; } DUI.pick = { title: '어느 몬스터에 장착할까요?', max: 1, min: 1, sel: [], ok: (y) => isMZ(y) && y.c.face !== 'down' && y.c.ctrl === p, done: (ids) => done(ids[0]) }; renderDuel(); };
          const equip = (ids) => hostOf((hid) => { const h = duFind(hid); if (!h || !duOnField(h.z)) { duMsg('info', '장착할 몬스터가 필드에 없습니다.'); next(); return; } const go = (i) => { if (i >= ids.length) { duAuraClear(); next(); return; } const t = ids[i], y = duFind(t); if (t === hid || !y || (duOnField(y.z) && shield(y.c))) { go(i + 1); return; } duPutST(t, p, { face: 'up' }, (ok) => { if (ok) { y.c.eq = hid; y.c.asSpell = true; duLog(`「${duName(y.c)}」을(를) 장착 카드로 취급해 「${duName(h.c)}」에 장착.`); } go(i + 1); }); }; go(0); });
          if (/^(?:그|대상)/.test(qm[1].trim()) && l.tg.length) { equip(l.tg.filter(t => t !== l.cid)); return; }
          const qz1 = qm[1].replace(/"[^"]*"/g, ' ');
          const nn = +(qm[2] || 1), zs = [/묘지/.test(qz1) ? 'gy' : null, /패/.test(qz1) ? 'hand' : null, /(?<!엑스트라 )덱/.test(qz1) ? 'deck' : null, /엑스트라 덱/.test(qz1) ? 'extra' : null, /제외/.test(qz1) ? 'ban' : null].filter(Boolean), fld = /필드/.test(qz1) || !zs.length, pr = duObjPred(qm[1].replace(/다른|이 카드 이외의/g, ' '));
          const who2 = /상대/.test(qz1) && !/자신/.test(qz1) ? op : /자신/.test(qz1) && !/상대/.test(qz1) ? p : null, up = /앞면 표시/.test(qz1);
          const okk = (y) => y.c.id !== l.cid && ((fld && isMZ(y) && (!up || y.c.face !== 'down') && (who2 == null || y.c.ctrl === who2)) || (zs.includes(y.z) && (who2 == null || y.c.own === who2))) && (!y.c.kid || ((!/몬스터/.test(qz1) || duIsMon(y.c)) && (!pr.n || pr(y.c))));
          if (!duAll().some(okk)) { duMsg('info', '장착할 수 있는 카드가 없습니다.'); next(); return; }
          DUI.pick = { title: `장착 카드로 할 카드 ${nn}장: ${qm[1].trim().slice(0, 40)}`, cond: true, max: nn, min: Math.min(nn, duAll().filter(okk).length), many: nn > 1, sel: [], ok: okk, piles: zs.filter(z => z !== 'hand'), done: equip }; renderDuel();
        }, !/할 수 있다/.test(qm[0]));
        // 지속 마법 / 함정 카드로 취급하고 마법 & 함정 존에 놓는다
        const pm = /묘지로 보내지 않으며/.test(s) ? null : s.match(/([^,，.。]*?)(?:(\d+)장)?(?:를|을)?(?: ?(?:골라|고르고)[,，]?)? ?(?:지속 |장착 |일반 )?(?:마법|함정) 카드로 취급(?:하고|하여|해|해서)[,，]? ?((?:원래(?:의)? |그 )?주인의|자신(?:의)?|상대(?:의)?)? ?마법 & 함정 존에 (?:앞면 표시로 )?(?:놓는다|놓을 수 있다|놓고)/);
        if (pm) add(`마법 & 함정 존에 놓기: ${pm[0].trim().slice(0, 50)}`, (next) => {
          const obj = pm[1], nn = /임의의 수|가능한 한/.test(obj) ? 5 : +(pm[2] || 1), side = pm[3] || '';
          const place = (ids) => { const go = (i) => { if (i >= ids.length) { duAuraClear(); next(); return; } const y = duFind(ids[i]); if (!y || (duOnField(y.z) && y.c.id !== l.cid && shield(y.c))) { go(i + 1); return; } const q = /주인/.test(side) ? y.c.own : /상대/.test(side) ? op : p; duPutST(ids[i], q, { face: 'up' }, (ok) => { if (ok) { y.c.asSpell = true; delete y.c.eq; duLog(`「${duName(y.c)}」을(를) 마법 / 함정 카드로 취급해 ${duPN(q)}의 마법 & 함정 존에 앞면 표시로 놓음.`); } go(i + 1); }); }; go(0); };
          if (/이 카드/.test(obj) && !/이 카드 이외|이 카드의/.test(obj)) { place((/(?:몬스터|카드)(?:와|과) 이 카드/.test(obj) ? l.tg.slice() : []).concat([l.cid])); return; }
          if (/(?:^|\s)(?:그|대상(?:의|으로 한)?) ?(?:[가-힣]+ )?(?:몬스터|카드)\s*$/.test(obj) && l.tg.length) { place(l.tg.slice()); return; }
          const zs = [/묘지/.test(obj) ? 'gy' : null, /패/.test(obj) ? 'hand' : null, /(?<!엑스트라 )덱/.test(obj) ? 'deck' : null, /엑스트라 덱/.test(obj) ? 'extra' : null, /제외/.test(obj) ? 'ban' : null].filter(Boolean), fld = /필드|몬스터 존/.test(obj) || !zs.length;
          const who2 = /상대/.test(obj) && !/자신/.test(obj) ? op : /자신/.test(obj) && !/상대/.test(obj) ? p : null, up = /앞면 표시/.test(obj);
          let pr = null; try { const qq = duObjPred(obj.replace(/다른|이 카드 이외의/g, ' ')); if (qq.n) pr = qq; } catch (er) {}
          const okk = (y) => y.c.id !== l.cid && ((fld && isMZ(y) && (!up || y.c.face !== 'down') && (who2 == null || y.c.ctrl === who2)) || (zs.includes(y.z) && (who2 == null || y.c.own === who2))) && (!y.c.kid || ((!/몬스터/.test(obj.replace(/"[^"]*"/g, '')) || duIsMon(y.c)) && (!pr || pr(y.c))));
          const opt = /놓을 수 있다/.test(pm[0]), cnt = duAll().filter(okk).length;
          if (!cnt && !zs.some(z => z !== 'hand')) { duMsg('info', '마법 & 함정 존에 놓을 수 있는 카드가 없습니다.'); next(); return; }
          DUI.pick = { title: `마법 & 함정 존에 놓을 카드 ${nn}장: ${obj.trim().slice(0, 40)}`, cond: true, max: nn, min: opt ? 0 : Math.min(nn, cnt), many: nn > 1 || opt, sel: [], ok: okk, piles: zs.filter(z => z !== 'hand'), done: place }; renderDuel();
        }, !/놓을 수 있다/.test(pm[0]));
        // 이어서 하는 융합 · 싱크로 · 엑시즈 · 링크 소환
        const em = s.match(/([^.。]*?)(융합|싱크로|엑시즈|링크) 소환(?:을 실행한다|을 실행할 수 있다|한다|하고|할 수 있다|을 실행)/);
        if (em && !/소환(?:에 성공)?했을|소환한 (?:이 카드|몬스터)|소환된/.test(em[0])) add(`${em[2]} 소환 (엑스트라 덱에서 몬스터와 소재 고르기)`, (next) => {
          const kind = { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link' }[em[2]];
          const qz = em[1].match(/엑스트라 덱에서 ([^,，]*?)(?:\d+장)?(?:를|을) *$/), pr = qz ? duObjPred(qz[1]) : null;
          duPickPile(p, ['extra'], `${em[2]} 소환할 몬스터`, (ids) => { if (!ids.length) { next(); return; } duExSummon(ids[0], kind, { eff: true, src: l.cid, clause: em[1], tg: l.tg.slice(), done: next }); }, 1, { n: 1, hint: qz ? qz[1].trim().slice(0, 50) : '', ok: (cc) => !cc.kid || (duExKind(cc) === kind && (!pr || !pr.n || pr(cc))), check: () => null });
        }, false);
      }
      if ((m1 = s.match(/(\d+)장(?:을)?\s*드로우/))) who(s).forEach(q => add(`${duPN(q)}: ${m1[1]}장 드로우`, (next) => { duDraw(q, +m1[1]); next(); }));
      if ((m2 = s.match(/(\d+)\s*(?:포인트(?:의)? )?데미지를 (?:준다|주고|받는다|받고)/))) { const q = /자신은|받는다|받고/.test(s) && !/상대/.test(s) ? [p] : /서로/.test(s) ? [p, op] : [op]; q.forEach(x => add(`${duPN(x)}: ${m2[1]} 데미지`, (next) => { const sh = duAll().find(y => duOnField(y.z) && y.c.ctrl === x && y.c.face !== 'down' && duMiscHas(y.c, 'noEffDmg')); if (sh) { duMsg('info', `「${duName(sh.c)}」의 효과로 ${duPN(x)}이(가) 받는 효과 데미지는 0이 됩니다.`); next(); return; } duLP(x, -m2[1], '효과 데미지'); duEv('battleDmg', c, { effect: true }); next(); })); }
      if ((m3 = s.match(/(\d+)\s*(?:LP|라이프 포인트|포인트)?(?:를|을)?\s*회복/))) who(s).forEach(q => add(`${duPN(q)}: LP ${m3[1]} 회복`, (next) => { duLP(q, +m3[1], '회복'); next(); }));
      if (!pSkip(s) && (m4 = s.match(/(공격력|수비력|공격력\s*\/\s*수비력)(?:은|을|이|도)?[^.。]*?(\d+)\s*(?:포인트 )?(올린다|올리고|오른다|올라간다|내린다|내리고|내려간다|(?:이|가|으로|로)?\s*(?:된다|한다|하고|되고))/))) {
        // 「이 효과를 발동하기 위해 묘지로 보낸 카드의 수 × 500」처럼 코스트로 낸 수에 비례하는 수치
        const perCost = /발동하기 위해 [^.。]*?(?:보낸|제거한|버린|제외한|릴리스한) [^.。]*?수\s*[×x]\s*\d+/.test(s) ? (l.costMill || (l.costB || []).length || (l.costM || []).length || (l.costCtr ? l.costCtr.n : 0) || 1) : 1;
        const ks = /\//.test(m4[1]) ? ['atk', 'def'] : [m4[1] === '수비력' ? 'def' : 'atk'], n = +m4[2] * perCost, up = /올|오른/.test(m4[3]), dn = /내/.test(m4[3]), temp = /턴 종료시까지|엔드 페이즈(?: 종료)?(?:시)?까지|이 턴(?:에|의)|데미지 스텝 종료시까지|데미지 계산시에만/.test(s);
        onM(s, `${m4[1]} ${up ? '+' + n : dn ? '-' + n : '= ' + n}${temp ? ' (턴 종료시까지)' : ''}`, (x) => ks.forEach(k => duMod(x, k, up ? n : dn ? -n : null, up || dn ? null : n, temp)));
      }
      if (!pSkip(s) && (m5 = s.match(/레벨을?\s*(\d+)(?:개)?\s*(올린다|올리고|내린다|내리고)/)) && !/패의 몬스터/.test(s)) onM(s, `레벨 ${/올/.test(m5[2]) ? '+' : '-'}${m5[1]}`, (x) => duMod(x, 'lv', /올/.test(m5[2]) ? +m5[1] : -m5[1], null, false));
      if (/뒷면 수비 표시로 (?:한다|하고)/.test(s) && !movedKinds.has('facedown')) onM(s, '뒷면 수비 표시로', (x) => { if (duIsLink(x)) return; x.face = 'down'; x.pos = 'def'; delete x.mod; });
      else if ((m6 = s.match(/(수비 표시|공격 표시)(?:로 (?:한다|하고|할 수 있다)|가 된다)|표시 형식을 변경/))) onM(s, m6[1] ? m6[1] + '로' : '표시 형식 변경', (x) => { if (duIsLink(x)) return; x.pos = m6[1] ? (m6[1] === '수비 표시' ? 'def' : 'atk') : (x.pos === 'atk' ? 'def' : 'atk'); x.face = 'up'; });
      if ((m7 = s.match(/([가-힣A-Za-z]*\s?카운터)를\s*(\d+)개\s*(?:놓는다|놓고|얹는다|얹고)/))) add(`${subj().map(x => '「' + duName(x) + '」').join(' · ')}: ${m7[1]} +${m7[2]}`, (next) => { subj().forEach(x => { x.ctr = (x.ctr || 0) + (+m7[2]); }); next(); });
      // 패 버리기: 「무작위로」가 적혀 있으면 자동으로 정하고, 아니면 버리는 플레이어가 고른다
      const dm = movedKinds.has('discard') ? null : s.match(/패(?:를|에서|의 카드를?)?\s*(무작위로 |랜덤으로 )?(\d+)장(?:을|를)?\s*(무작위로 |랜덤으로 )?[^.。,、]{0,12}?(?:버린다|버리고|버리게 한다|묘지로 버린다)/) || (/패를 전부 버린다|패를 전부 버리고/.test(s) ? ['', '', '99', ''] : null);
      if (dm) (/서로|양쪽 플레이어/.test(s) ? [p, op] : /상대(?:의|는|가|에게)/.test(s) && !/자신(?:은|의|이)/.test(s) ? [op] : [p]).forEach(q => {
        const rnd = !!(dm[1] || dm[3]) || /무작위|랜덤/.test(s), n = +dm[2];
        add(`${duPN(q)}: 패 ${n >= 99 ? '전부' : n + '장'} 버리기${n >= 99 ? '' : rnd ? ' (무작위)' : ' (버릴 카드 고르기)'}`, (next) => {
          const hand = DU.p[q].hand, k = Math.min(n, hand.length);
          if (!k) { duMsg('info', `${duPN(q)}의 패가 없어 버리지 않습니다.`); next(); return; }
          if (n >= 99 || k === hand.length) { hand.slice().forEach(cc => duSend(cc.id, 'discard', { by: p })); next(); return; }
          if (rnd) { const pool = hand.slice(), got = []; for (let i = 0; i < k; i++) got.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]); duLog(`무작위로 고른 카드: ${got.map(cc => '「' + duName(cc) + '」').join(' · ')}`); got.forEach(cc => duSend(cc.id, 'discard', { by: p })); next(); return; }
          DUI.pick = { title: `${duPN(q)}: 패에서 버릴 카드 ${k}장을 고르세요`, max: k, min: k, sel: [], many: true, ok: (y) => y.z === 'hand' && y.c.own === q, done: (ids) => { ids.forEach(id => duSend(id, 'discard', { by: p })); next(); } }; renderDuel();
        });
      });
      // 대상을 지정하지 않고 처리할 때 고르는 효과: 「필드의 카드 1장을 고르고 파괴한다」
      const gm = !S.moves.length && !l.tg.length ? s.match(/(자신|상대)?\s*필드(?: 위)?(?:의|에 (?:앞면 표시로 )?존재하는) ([^.。,、]*?)(\d+)장(?:을|를)?\s*(?:고르고 |골라 |선택하고,? |선택하여 )?(파괴한다|파괴하고|제외한다|제외하고|묘지로 보낸다|묘지로 보내고|주인의 패로 되돌린다|패로 되돌린다|패로 되돌리고|덱으로 되돌린다|릴리스한다|릴리스하고)/) : null;
      if (gm && !/대상으로/.test(e.text)) {
        const how = /파괴/.test(gm[4]) ? 'destroy' : /제외/.test(gm[4]) ? 'banish' : /묘지/.test(gm[4]) ? 'send' : /패로/.test(gm[4]) ? 'hand' : /릴리스/.test(gm[4]) ? 'release' : 'deck', n = +gm[3], q = gm[1] === '상대' ? op : gm[1] === '자신' ? p : null;
        const cat = /몬스터/.test(gm[2]) ? 'mon' : /마법 \/ 함정|마법 · 함정/.test(gm[2]) ? 'st' : 'any', pr = duObjPred(gm[2]);
        const okc = (y) => duOnField(y.z) && y.c.id !== l.cid && (q == null || y.c.ctrl === q) && (cat === 'mon' ? (y.z === 'mz' || y.z === 'emz') : cat === 'st' ? !(y.z === 'mz' || y.z === 'emz') : true) && (y.c.face === 'down' || pr(y.c));
        add(`${q == null ? '' : duPN(q) + ' '}필드의 카드 ${n}장을 골라 ${{ destroy: '파괴', banish: '제외', send: '묘지로', hand: '패로', deck: '덱으로', release: '릴리스' }[how]}`, (next) => {
          const k = Math.min(n, duAll().filter(okc).length); if (!k) { duMsg('info', '고를 수 있는 카드가 없습니다.'); next(); return; }
          DUI.pick = { title: `${duPN(p)}: ${{ destroy: '파괴', banish: '제외', send: '묘지로 보낼', hand: '패로 되돌릴', deck: '덱으로 되돌릴', release: '릴리스할' }[how]} 카드 ${k}장을 고르세요`, max: k, min: k, sel: [], many: true, ok: okc, done: (ids) => { ids.forEach(id => { const y = duFind(id); if (y && !shield(y.c, how)) duSend(id, how, { by: p }); }); next(); } }; renderDuel();
        });
      }
      if (l.synth) {
        let x1, x2, x3, x4, x5, x6, x7;
        if ((x1 = s.match(/(\d+)\s*(?:라이프 포인트|LP)를 지불/))) add(`${duPN(p)}: LP ${x1[1]} 지불`, (next) => { duLP(p, -(+x1[1]), '지불'); next(); });
        // 「~를 제물로 바치는 것으로 / 묘지로 보내는 것으로 …」: 낼 카드를 고른다
        if (/이 카드를 (?:제물로 바치는 것으로|릴리스하는 것으로|릴리스하고|묘지로 보내는 것으로|게임에서 제외하는 것으로|제외하는 것으로)/.test(s)) { const hw = /제외/.test(s.match(/이 카드를 [^,、]*것으로|이 카드를 릴리스하고/)[0]) ? 'banish' : /묘지/.test(s.match(/이 카드를 [^,、]*것으로|이 카드를 릴리스하고/)[0]) ? 'send' : 'release'; add(`「${l.name}」 → ${{ banish: '제외', send: '묘지로', release: '릴리스' }[hw]} (코스트)`, (next) => { duSend(l.cid, hw, { by: p }); next(); }); }
        else if ((x2 = s.match(/([^,、.]*?)(\d+)장을?\s*(제물로 바치는 것으로|제물로 바쳐서?|제물로 바친다|제물로 바치지 않으면|릴리스하는 것으로|릴리스해야 한다|묘지로 보내는 것으로|게임에서 제외하는 것으로|제외하는 것으로|버리는 것으로)/))) {
          const vb = /제외/.test(x2[3]) ? '제외하고' : /묘지/.test(x2[3]) ? '묘지로 보내고' : /버리/.test(x2[3]) ? '버리고' : '릴리스하고';
          const costs = duCostParse(x2[1].replace(/이 카드에 장착된|이 카드가 장착하고 있는/, '필드의') + x2[2] + '장을 ' + vb);
          if (costs.length) add(`코스트: ${x2[0].trim().slice(0, 40)} (카드 고르기)`, (next) => duPayCosts(costs, p, { id: /이 카드 이외|다른/.test(x2[1]) ? l.cid : -1 }, `「${l.name}」`, next), false);
        }
        // 묘지에서 고르는 처리
        if ((x3 = s.match(/(자신|상대)?(?:의)?\s*묘지(?:의|에서|에 존재하는|로 보내진)\s*([^.]*?)(\d+)장(까지)?[^.]*?(게임에서 제외|제외|패로 되돌|패에 넣|덱[^.]{0,8}되돌|특수 소환)/))) {
          const q = x3[1] === '상대' ? op : p, hw = /제외/.test(x3[5]) ? 'banish' : /패/.test(x3[5]) ? 'hand' : /덱/.test(x3[5]) ? (/아래/.test(s) ? 'deckB' : 'deck') : 'ss';
          add(`${duPN(q)}의 묘지에서 ${x3[3]}장${x3[4] ? '까지' : ''} 골라 ${{ banish: '제외', hand: '패로', deck: '덱으로', deckB: '덱 맨 아래로', ss: '특수 소환' }[hw]}`, (next) => duPickPile(q, ['gy'], '묘지에서 고르기', (ids) => { const go2 = (i) => { if (i >= ids.length) { next(); return; } if (hw === 'ss') duSpecial(ids[i], p, () => go2(i + 1)); else { duSend(ids[i], hw, { by: p }); go2(i + 1); } }; go2(0); }, +x3[3], duPickSpec(s, /게임에서 제외|제외|패로 되돌|패에 넣|덱[^.]{0,8}되돌|특수 소환/, { mon: hw === 'ss' })), false);
        }
        // 수치가 정해지는 처리
        if ((x4 = s.match(/(공격력\s*\/\s*수비력|공격력과 수비력|공격력|수비력)(?:은|는|이|을)?[^.]*?(?:(\d+)\s*(?:포인트)?(?:이|가)? ?(?:된다|되고)|(절반)(?:이|가)? ?(?:된다|되고)|(배)(?:가)? ?(?:된다|되고))/)) && !list.some(y => /공격력|수비력/.test(y.label))) {
          const ks = /\/|과/.test(x4[1]) ? ['atk', 'def'] : [x4[1] === '수비력' ? 'def' : 'atk'];
          onM(s, `${x4[1]} ${x4[2] != null ? '= ' + x4[2] : x4[3] ? '절반' : '2배'}`, (y) => ks.forEach(k => duMod(y, k, null, x4[2] != null ? +x4[2] : x4[3] ? Math.ceil(duStat(y, k) / 2) : duStat(y, k) * 2, false)));
        }
        { const xm = s.match(/이 카드의 엑시즈 소재를 (\d+)개 (?:제거한다|제거하고|제거해야 한다)/); if (xm) add(`「${l.name}」의 엑시즈 소재 ${xm[1]}개 제거 (고르기)`, (next) => { const h = duFind(l.cid); if (!h || !(h.c.mats || []).length) { duMsg('info', '제거할 엑시즈 소재가 없습니다.'); next(); return; } const n = Math.min(+xm[1], h.c.mats.length), rm = (ids) => { ids.forEach(mid => { const i = h.c.mats.findIndex(y => y.id === mid); if (i >= 0) { const mc = h.c.mats.splice(i, 1)[0]; DU.p[mc.own].gy.push(mc); duEv('gy', mc, { fromField: false }); } }); next(); }; if (h.c.mats.length > n) duMatPick(h.c, n, '제거할 엑시즈 소재', rm); else rm(h.c.mats.map(y => y.id)); }, false); }
        if (/컨트롤은? 상대에게 (?:이동|넘어)/.test(s)) add(`「${l.name}」의 컨트롤을 상대에게`, (next) => { duControl(l.cid, op); next(); });
        if ((x5 = s.match(/카운터(?:를|는|가)?\s*(?:(\d+)개|전부) (?:제거한다|제거된다|제거하고|제거하는 것으로)/))) add(`카운터 ${x5[1] ? x5[1] + '개' : '전부'} 제거 (카드 고르기)`, (next) => { const hasC = (y) => duOnField(y.z) && (y.c.ctr || 0) > 0; if (!duAll().some(hasC)) { duMsg('info', '카운터가 놓인 카드가 없습니다.'); next(); return; } DUI.pick = { title: '카운터를 제거할 카드를 고르세요', max: 1, min: 1, sel: [], ok: hasC, done: (ids) => { const y = duFind(ids[0]); y.c.ctr = x5[1] ? Math.max(0, y.c.ctr - (+x5[1])) : 0; duLog(`「${duName(y.c)}」의 카운터 제거 → ${y.c.ctr}.`); next(); } }; renderDuel(); }, false);
        if ((x6 = s.match(/카운터를 (\d+)개 (?:놓을 수 있다|얹는다|얹을 수 있다|놓는다)/)) && !list.some(y => /카운터/.test(y.label))) onM(s, `카운터 +${x6[1]}`, (y) => { y.ctr = (y.ctr || 0) + (+x6[1]); });
        if ((x7 = s.match(/((?:다음 )?(?:자신|상대)(?:의)? 턴의 )?(배틀 페이즈|메인 페이즈 1|메인 페이즈 2|드로우 페이즈|스탠바이 페이즈)를 스킵한다|배틀 페이즈를 종료시킨다/))) add(`제한 적용: ${x7[0]}`, (next) => { DU.locks.push({ p: /상대/.test(x7[1] || '') ? op : p, text: s.trim(), turn: DU.turnNo, until: /다음/.test(x7[0]) ? 'duel' : 'eot', src: l.name }); if (/종료시킨다/.test(x7[0]) && DU.phase === 'battle') duMsg('info', '배틀 페이즈가 종료됩니다. 메인 페이즈 2로 넘기세요.'); next(); });
        if (/장착 카드로 취급하여 이 카드에 장착한다|이 카드에 (?:\d+장까지 )?장착한다/.test(s) && l.tg.length) l.tg.forEach(id => { const y = duFind(id); if (y) add(`「${duName(y.c)}」을(를) 「${l.name}」에 장착`, (next) => { const z = duFind(id); if (!z) { next(); return; } duPutST(id, p, { face: 'up' }, (ok) => { if (ok) { z.c.eq = l.cid; if (duIsMon(z.c)) z.c.asSpell = true; duLog(`「${duName(z.c)}」을(를) 장착 카드로 「${l.name}」에 장착.`); } duAuraClear(); next(); }); }); });
      }
      const mvm = l.synth && !gm && !dm ? s.match(/(파괴(?:한다|된다|하고|되고|되며)|(?:게임에서 )?제외(?:한다|된다|하고|되고)|(?:주인의 |그 주인의 )?패로 되돌(?:린다|아간다|리고|아가고)|묘지로 보(?:낸다|내진다|내고)|(?:주인의 )?덱(?:의 맨 위|의 맨 아래| 맨 위| 맨 아래)?(?:으)?로 되돌(?:린다|아간다|리고)|컨트롤을 얻는다|릴리스(?:한다|하고)|제물로 바친다)/) : null;
      if (mvm) {
        const cl2 = s.slice(0, mvm.index).split(/[,、]/).pop(), v = mvm[1];
        const how = /파괴/.test(v) ? 'destroy' : /제외/.test(v) ? 'banish' : /패로/.test(v) ? 'hand' : /묘지/.test(v) ? 'send' : /덱/.test(v) ? (/아래/.test(v) ? 'deckB' : 'deck') : /컨트롤/.test(v) ? 'ctrl' : 'release';
        const ids = /(?:그|공격|공격한|파괴한|파괴된|상대|장착|대상|전투를 실행한|소환된|소환한) ?(?:[가-힣]+ )?몬스터|그 카드|그 몬스터/.test(cl2) && l.tg.length ? l.tg.slice() : /이 카드(?:를|는|도)/.test(cl2) ? [l.cid] : (/이 카드/.test(s.slice(0, mvm.index)) && !l.tg.length ? [l.cid] : []);
        const ko = { destroy: '파괴', banish: '제외', hand: '패로', send: '묘지로', deck: '덱으로', deckB: '덱 맨 아래로', ctrl: '컨트롤을 얻음', release: '릴리스' }[how];
        ids.forEach(id => { const y = duFind(id); if (y) add(`「${duName(y.c)}」 → ${ko}`, (next) => { const z = duFind(id); if (!z) { next(); return; } if (how === 'ctrl') { duControl(id, p); next(); } else if (how === 'destroy') { if (duOnField(z.z) && shield(z.c, 'destroy')) next(); else duDestroy(id, p, 'effect', () => next()); } else { if (!(duOnField(z.z) && shield(z.c, how))) duSend(id, how, { by: p }); next(); } }); });
      }
      if ((m8 = s.match(/코인 토스를\s*(\d+)회/))) add(`코인 토스 ${m8[1]}회`, (next) => { const rs = Array.from({ length: +m8[1] }, () => Math.random() < 0.5 ? '앞' : '뒤'); duLog(`코인 토스: ${rs.join(' · ')}`); duMsg('info', `코인 토스 결과: ${rs.join(' · ')}`); next(); });
      if ((m9 = s.match(/주사위를\s*(\d+)회/))) add(`주사위 ${m9[1]}회`, (next) => { const rs = Array.from({ length: +m9[1] }, () => 1 + Math.floor(Math.random() * 6)); duLog(`주사위: ${rs.join(' · ')}`); duMsg('info', `주사위 결과: ${rs.join(' · ')}`); next(); });
      if ((m10 = s.match(/덱 (?:맨 )?위에서\s*(?:카드를?\s*)?(\d+)장[^.。]*?묘지로 (?:보낸다|보내고)/))) who(s).forEach(q => add(`${duPN(q)}: 덱 위에서 ${m10[1]}장 묘지로`, (next) => { for (let i = 0; i < +m10[1]; i++) { const t = DU.p[q].deck[0]; if (!t) break; duSend(t.id, 'send', { by: p }); } next(); }));
      else if (/덱에서[^.。]*?묘지로 (?:보낸다|보내고|보낼 수 있다)/.test(s)) add('덱에서 카드를 골라 묘지로', (next) => duPickPile(p, /엑스트라 덱/.test(s.split('묘지로')[0]) ? (/(?<!엑스트라 )덱/.test(s.split('묘지로')[0]) ? ['deck', 'extra'] : ['extra']) : ['deck'], '덱에서 묘지로 보낼 카드', (ids) => { ids.forEach(x => duSend(x, 'send', { by: p })); next(); }, null, duPickSpec(s, /묘지로 (?:보낸다|보내고|보낼 수 있다)/)), false);
      if (/(?:덱|묘지|제외)[^.。]*?패에 (?:넣는다|넣고|넣을 수 있다|더한다)/.test(s) && !movedKinds.has('search') && !(movedKinds.has('hand') && !/덱에서/.test(s))) {
        const zs = ['deck', 'gy', 'ban'].filter(z => new RegExp({ deck: '덱', gy: '묘지', ban: '제외' }[z]).test(s.split('패에')[0]));
        add(`${zs.map(z => DU_ZKO[z]).join(' / ')}에서 카드를 골라 패에`, (next) => duPickPile(p, zs, '패에 넣을 카드', (ids) => { ids.forEach(x => duSend(x, 'hand', { by: p })); next(); }, null, duPickSpec(s, /패에 (?:넣는다|넣고|넣을 수 있다|더한다)/)), false);
      }
      if ((m11 = s.match(/"([^"]*토큰)"\s*\(([^)]*)\)/)) && /특수 소환/.test(s)) {
        const n = +((s.match(/\)\s*(?:를|을)?\s*(\d+)장/) || [])[1] || 1), a = +((m11[2].match(/공\s*(\d+)/) || [])[1] || 0), d = +((m11[2].match(/수\s*(\d+)/) || [])[1] || 0);
        add(`${m11[1]} ${n}장 특수 소환 (공 ${a} / 수 ${d})`, (next) => { for (let i = 0; i < n; i++) duToken(/상대 필드/.test(s) ? op : p, m11[1], a, d, /수비 표시/.test(s) ? 'def' : 'atk'); next(); });
      } else if (/이 카드를[^.。]*?특수 소환/.test(s) && c && !duOnField((duFind(c.id) || {}).z)) add(`「${duName(c)}」 특수 소환`, (next) => duSpecial(c.id, p, next));
      else if (/(?:대상|그) (?:의 )?몬스터를[^.。]*?특수 소환/.test(s.replace('대상의', '대상 의')) && tgs().some(t => !duOnField(t.z)) && !S.moves.some(mv => mv.type === 'summon')) tgs().filter(t => !duOnField(t.z)).forEach(t => add(`「${duName(t.c)}」 특수 소환`, (next) => duSpecial(t.c.id, p, next)));
      else if (/특수 소환(?:한다|하고|할 수 있다)/.test(s) && !S.moves.some(mv => mv.type === 'summon')) {
        const zs = ['hand', 'deck', 'gy', 'ban', 'extra'].filter(z => new RegExp({ hand: '패', deck: '(?<!엑스트라 )덱', gy: '묘지', ban: '제외', extra: '엑스트라 덱' }[z]).test(s));
        if (zs.length) add(`${zs.map(z => DU_ZKO[z]).join(' / ')}에서 몬스터를 골라 특수 소환`, (next) => duPickPile(/상대(?:의)? 묘지/.test(s) ? op : p, zs, '특수 소환할 몬스터', (ids) => { const am = s.match(/(융합|싱크로|엑시즈|링크|의식) 소환으로 취급/), as = am ? { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link', '의식': 'ritual' }[am[1]] : null, over = /위에 겹쳐/.test(s) ? tgs().filter(isMZ).map(y => y.c.id) : [];
          const go = (i) => { if (i >= ids.length) { next(); return; } duSpecial(ids[i], p, () => { const h = duFind(ids[i]); if (h && duOnField(h.z) && over.length) over.forEach(t => { const y = duRemove(t); if (!y) return; (y.c.mats || []).forEach(mc => (h.c.mats = h.c.mats || []).push(mc)); (h.c.mats = h.c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); duLog(`「${duName(h.c)}」: 「${duName(y.c)}」 위에 겹쳐 소환 (소재로).`); }); go(i + 1); }, as ? { as, how: as } : undefined); }; go(0); }, null, duPickSpec(s, /(?:수비 표시로 |공격 표시로 |자신 필드에 |상대 필드에 |효과를 무효로 하고 |소환 조건을 무시하고 )*특수 소환(?:한다|하고|할 수 있다)/, { mon: true, src: c }) || { n: 99, hint: '', ok: (cc) => !cc.kid || duIsMon(cc), check: () => null }), false);
      }
      if (/덱에서[^.。]*?세트(?:한다|하고)/.test(s)) add('덱에서 카드를 골라 세트', (next) => duPickPile(p, ['deck'], '세트할 카드', (ids) => { const go = (i) => { if (i >= ids.length) { next(); return; } const x = ids[i], t = duFind(x); if (!t) { go(i + 1); return; }
          if (duIsMon(t.c)) duZoneAsk(t.c, p, 'mz', (zn) => { duMove(x, zn ? zn.z : 'mz', { p, i: zn ? zn.i : undefined, face: 'down', pos: 'def' }); go(i + 1); });
          else if ((duRow(t.c.kid) || {}).prop === 'field') { duMove(x, 'fz', { p, face: 'down', pos: 'def' }); go(i + 1); }
          else duPutST(x, p, { face: 'down', pos: 'def' }, () => go(i + 1)); }; go(0); }, null, duPickSpec(s, /(?:자신(?:의)? (?:필드|마법 & 함정 존)에 )?세트(?:한다|하고)/)), false);
      { const lk = fLock.get(fnorm(s));
        if (lk && lk.since !== 'actTurn') { const U = { eot: 'eot', nextEot: 'next' }[lk.until]; if (U) { add(`제한 적용 (${lk.who === 'either' ? '양쪽' : duPN(lk.who === 'opp' ? op : p)}): ${s.trim().slice(0, 60)}`, (next) => { (lk.who === 'either' ? [p, op] : [lk.who === 'opp' ? op : p]).forEach(q => DU.locks.push({ p: q, text: s.trim(), turn: DU.turnNo, until: U, src: l.name, lk, cid: l.cid })); next(); }); list[list.length - 1].src = 'file'; continue; } }
        if (lk && lk.since === 'actTurn') continue;   // 발동할 때 이미 걸었다
      }
      if (/할 수 없다/.test(s) && /이 턴|턴 종료시까지|이 효과의 발동 후/.test(s)) { const q = /^[^,，]*상대는|상대는/.test(s) && !/자신은/.test(s) ? op : p; add(`제한 적용 (${duPN(q)}): ${s.trim().slice(0, 60)}`, (next) => { DU.locks.push({ p: q, text: s.trim(), turn: DU.turnNo, until: 'eot', src: l.name }); next(); }); }
    }
    // 장착 마법: 대상 몬스터에 장착
    const row = duRow(l.kid) || {};
    if (l.isAct && row.prop === 'equip' && l.tg.length) add(`「${l.name}」을(를) 대상 몬스터에 장착`, (next) => { const s = duFind(l.cid); if (s) s.c.eq = l.tg[0]; next(); });
  }
  if (!l.synth) { list.forEach((x, i) => { if (x.ord == null) x.ord = 1e6; x._i = i; }); if (list.some(x => x.ord % 10 === 5)) list.sort((a, b) => (Math.max(a.ord, 0) - Math.max(b.ord, 0)) || (a._i - b._i)); }
  if (l.synth) list.sort((a, b) => (/코스트|지불/.test(b.label) ? 1 : 0) - (/코스트|지불/.test(a.label) ? 1 : 0));
  if (l.synth && !list.length) { list.push({ label: '행동이 없는 규칙 문장입니다 — 「적용 중인 제한」에 메모로 고정', auto: false, done: false, pin: true, run: (next) => { DU.locks.push({ p, text: l.synth, turn: DU.turnNo, until: 'duel', src: l.name }); next(); } }); }
  list.choose = !!e && /●/.test(e.text) && list.length > 1;
  DUI.stepLog = { sents: [...cov], moves: (S.moves || []).length };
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
// 카드를 놓을 존을 플레이어가 고른다 (빈 곳이 하나뿐이면 묻지 않는다)
function duZoneAsk(c, p, kind, cb) {
  const zones = kind === 'st' ? DU.p[p].st.map((x, i) => x ? null : { z: 'st', i, p }).filter(Boolean) : duExZones(c, p);
  if (zones.length <= 1 || DUI.autoZone) { cb(zones.length && (kind !== 'st') && DUI.autoZone ? null : (zones[0] || null)); return; }
  DUI.zpick = { title: `「${c.face === 'down' ? '카드' : duName(c)}」을(를) 놓을 ${kind === 'st' ? '마법 & 함정 존' : '몬스터 존'}을 고르세요`, zones, done: (zn) => cb(zn) };
  renderDuel();
}
// 효과 등으로 카드를 마법 & 함정 존에 놓는다 (장착 카드 · 지속 마법 / 함정 카드로 취급해 놓는 몬스터, 덱에서 세트하는 카드 등).
// 빈 곳이 둘 이상이면 어느 존에 놓을지 고르게 한다. cb(놓였는지)
function duPutST(id, p, opt, cb) {
  const f = duFind(id); if (!f) { cb && cb(false); return; }
  duZoneAsk(f.c, p, 'st', (zn) => {
    const y = duFind(id); if (!y) { cb && cb(false); return; }
    const mats = y.c.mats || [], ok = duMove(id, 'st', Object.assign({ p, i: zn ? zn.i : undefined }, opt || {}));
    // 몬스터 존을 벗어나므로 겹쳐 있던 엑시즈 소재는 주인의 묘지로 간다
    if (ok && mats.length) { mats.forEach(mc => DU.p[mc.own].gy.push(Object.assign(mc, { face: 'up' }))); delete y.c.mats; }
    cb && cb(ok);
  });
}
function duControl(id, p) { const f = duFind(id); if (!f || !(f.z === 'mz' || f.z === 'emz')) return; const nm = duName(f.c); if (duMove(id, 'mz', { p })) { duLog(`「${nm}」의 컨트롤이 ${duPN(p)}에게 넘어갔습니다.`); duEv('control', f.c, {}); } }
// 효과로 특수 소환: 표시 형식을 고른 뒤 소환
function duSpecial(id, p, next, ctx) {
  const f = duFind(id); if (!f) { next && next(); return; }
  const chk = duCheckSummon(f.c, p, 'ss', ctx);
  duConfirm(chk, () => {
    DUI.modal = { type: 'choice', title: `「${duName(f.c)}」 특수 소환`, opts: duIsLink(f.c) ? [['atk', '공격 표시']] : ctx && ctx.pos === 'def' ? [['def', '앞면 수비 표시']] : ctx && ctx.pos === 'atk' ? [['atk', '앞면 공격 표시']] : [['atk', '앞면 공격 표시'], ['def', '앞면 수비 표시']], done: (v) => {
      const c = f.c, fromExtra = f.z === 'extra';
      duZoneAsk(c, p, 'mz', (zn) => {
      if (duMove(id, zn ? zn.z : 'mz', { p, i: zn ? zn.i : undefined, face: 'up', pos: v })) {
        c.sum = 'ss'; c.sumTurn = DU.turnNo; if (chk.proper) c.proper = true; { const rs = duResSrc(); if (rs && rs.id !== c.id) c.by = rs.id; }
        if (ctx && ctx.as) { c.sum = ctx.as; c.proper = true; } if (DU.res) DU.res.lastSS = c.id;
        duLog(`${duPN(p)}: 「${duName(c)}」을(를) 특수 소환.`);
        duEv('summon', c, { sub: 'special', as: ctx && ctx.as ? { fusion: '융합', synchro: '싱크로', xyz: '엑시즈', link: '링크', ritual: '의식' }[ctx.as] : null, by: duCtrl(p) });
        if (!DU.chain.length && !DU.res) DU.ev = { type: 'summoned', sub: 'special', ctrl: duCtrl(p), kid: c.kid };
      }
      next ? next() : duAfter();
      });
    } };
    renderDuel();
  });
}
// 덱 · 묘지 · 제외 · 엑스트라 덱 · 패에서 카드 고르기 (목록이 없으면 검색해서 만든다)
// 처리 문장에서 「어디에서 무엇을 몇 장」을 읽는다 — 카드마다 적힌 조건 그대로
function duPickSpec(s, vre, opt = {}) {
  const vm = s.match(vre); if (!vm) return null;
  const cl = s.slice(0, vm.index);
  const zm = cl.match(/(?:(?:엑스트라 덱|덱|묘지|패|제외 상태)(?:\s*(?:\/|또는|및)\s*(?:엑스트라 덱|덱|묘지|패|제외 상태|필드(?: 위)?))*(?:\((?:앞면 표시|앞면)\))?\s*(?:에서|의|인|에 존재하는|에 있는)|(?:게임에서 )?제외(?:된|되어 있는)(?: (?:자신|상대)(?:의)?)?|그 중(?:에서|의))\s*/);
  if (!zm) return null;
  const distinct = /같은 이름의 카드는 1장까지/.test(s);
  let obj = cl.slice(zm.index + zm[0].length).replace(/\([^)]*\)/g, ' ').replace(/(?:을|를)?\s*(?:고르고|골라|선택하고|선택하여|선택해|상대에게 보여주고|공개하고)[,，]?\s*$/, '').replace(/(?:자신|상대)(?:의)? (?:필드|패)에\s*$/, '').trim();
  if (!obj.replace(/자신(?:의)? 필드에|수비 표시로|공격 표시로|효과를 무효로 하고|소환 조건을 무시하고|[\s,，]/g, '')) { const before = cl.slice(0, zm.index).split(/(?:하고|하여|고)[,，]\s*/).pop().replace(/(?:융합|싱크로|엑시즈|링크|의식) 소환으로 취급(?:하여|하고|해)?\s*$/, '').replace(/[,，]\s*(?:대상|선택한|그)[^,，]*?위에 겹쳐\s*$/, '').replace(/[,，]\s*$/, '').trim(); if (before) obj = before; }
  const srcLv = /이 카드의 레벨과 같은 (?:수치의 )?랭크/.test(obj) && opt.src ? duLv(opt.src) : null; obj = obj.replace(/이 카드의 레벨과 같은 (?:수치의 )?랭크를 가지는/, ' ');
  if (/그 (?:몬스터|카드)|이 카드(?! 이외)|대상(?:의|으로 한)/.test(obj)) return null;
  const parts = []; let rest = obj, m;
  while (parts.length < 4 && (m = rest.match(/^(.*?)(\d+)장(까지)?(?:씩)?(?:을|를)?\s*(?:과|와|,|，|및)?\s*/)) && m[0]) { parts.push({ ph: m[1], n: +m[2], upto: !!m[3] }); rest = rest.slice(m[0].length); }
  if (!parts.length) parts.push({ ph: obj.replace(/(?:을|를)\s*$/, ''), n: /전부|모두/.test(obj) ? 99 : 1, upto: /전부|모두|임의의/.test(obj) });
  for (const k of parts) {
    let pr = null; try { pr = duObjPred(k.ph.replace(/전부|모두|임의의 수만큼/g, ' ')); } catch (er) {}
    const mon = opt.mon || (/몬스터/.test(k.ph.replace(/"[^"]*"/g, '')) && !/몬스터 카드 취급/.test(k.ph));
    k.test = (c) => !c.kid || ((!mon || duIsMon(c)) && (!pr || !pr.n || pr(c)) && (srcLv == null || (duIsXyz(c) && duLv(c) === srcLv)));
    k.q = (pr && pr.n) || mon || srcLv != null;
  }
  const total = parts.reduce((a, k) => a + k.n, 0), upto = parts.some(k => k.upto) || /할 수 있다/.test(s.slice(vm.index));
  const fit = (cs) => { const cnt = parts.map(() => 0); const go = (i) => { if (i === cs.length) return true; for (let j = 0; j < parts.length; j++) { if (cnt[j] >= parts[j].n || !parts[j].test(cs[i])) continue; cnt[j]++; if (go(i + 1)) return true; cnt[j]--; } return false; }; return go(0); };
  return { n: Math.min(total, 99), hint: obj.slice(0, 70), filtered: parts.some(k => k.q), ok: (c) => parts.some(k => k.test(c)),
    check: (ids, avail) => { const cs = ids.map(id => (duFind(id) || {}).c).filter(Boolean);
      if (cs.length > total) return `${total}장까지만 고를 수 있습니다.`;
      if (!fit(cs)) return `고른 카드가 조건에 맞지 않습니다: ${obj.slice(0, 60)}`;
      if (distinct && new Set(cs.map(duName)).size !== cs.length) return '같은 이름의 카드는 1장까지만 고를 수 있습니다.';
      if (!upto && total < 99 && cs.length < total && avail > cs.length && parts.length === 1) return `${total}장을 골라야 합니다 (지금 ${cs.length}장).`;
      return null; } };
}
function duPickPile(p, zones, title, done, n, sp) {
  DUI.modal = { type: 'pile', title: sp && sp.hint ? `${title} — ${sp.hint}` : title, p, zones, n: sp ? sp.n : (n || 99), sel: [], q: '', done, ok: sp ? sp.ok : null, check: sp ? sp.check : null };
  renderDuel();
}

// ---------- 카드명 취급 · 융합 소재 대용 ----------
const duAliasCache = new Map();
function duNames(c) {
  const base = duName(c); if (!c || !c.kid) return [base];
  let al = duAliasCache.get(c.kid);
  if (!al) {
    al = [];
    const t = (duRow(c.kid) || {}).text || '';
    for (const m of t.matchAll(/(?:이 카드명은|이 카드의 카드명은|카드명은)([^."]*)"([^"]+)"(?:으)?로도? 취급(?:한다|하고|하며)/g)) {
      const zs = /룰상/.test(m[1]) ? null : ['필드', '묘지', '패', '덱', '제외'].filter(z => m[1].includes(z));
      al.push({ name: m[2], zones: zs && zs.length ? zs : null });
    }
    for (const m of t.matchAll(/이 카드는 ([^."]*?)카드명을 "([^"]+)"(?:으)?로 취급(?:한다|하고|하며)/g)) { const zs = [/몬스터 존|필드|마법 & 함정 존/.test(m[1]) ? '필드' : null, /묘지/.test(m[1]) ? '묘지' : null, /패/.test(m[1]) ? '패' : null].filter(Boolean); al.push({ name: m[2], zones: zs.length ? zs : null }); }
    duAliasCache.set(c.kid, al);
  }
  if (!al.length) return [base];
  const out = [base]; let z = null;
  for (const a of al) {
    if (a.zones) { if (z === null) { const f = DU ? duFind(c.id) : null; z = f ? (duOnField(f.z) ? '필드' : { gy: '묘지', hand: '패', deck: '덱', ban: '제외' }[f.z] || '') : ''; } if (!a.zones.includes(z)) continue; }
    out.push(a.name);
  }
  return out;
}
const duIsSub = (c) => /융합 소재 몬스터 1장(?:의)?\s*대(?:신|용)(?:으로|에)?\s*(?:할|사용할) 수 있다|융합 소재(?:의|로서의?) 대용/.test((duRow(c.kid) || {}).text || '');

// ---------- 소환 조건 ----------
// 카드에 적힌 「통상 소환할 수 없다 / ~의 효과로만 특수 소환할 수 있다 / 융합 소환으로만 …」를 읽는다
const duRuleCache = new Map();
function duCondFn(cond) {
  if (!cond) return null;
  let m;
  if (/상대 필드(?: 위)?에만 몬스터가 존재할 경우/.test(cond) || /상대 필드(?: 위)?에 몬스터가 존재하고, 자신 필드(?: 위)?에 몬스터가 존재하지 않을 경우/.test(cond)) return (p) => duMons(duOther(p)).length > 0 && duMons(p).length === 0;
  if (/자신 필드(?: 위)?에 몬스터가 존재하지 않을 경우/.test(cond)) return (p) => duMons(p).length === 0;
  if (/상대 필드의 몬스터의 수가 자신 필드의 몬스터보다 많을 경우/.test(cond)) return (p) => duMons(duOther(p)).length > duMons(p).length;
  if ((m = cond.match(/필드 존에 "([^"]+)"(?:이|가) 존재할 경우/))) { const n = m[1]; return () => DU.p.some(P => P.fz && P.fz.face !== 'down' && duNames(P.fz).includes(n)); }
  if ((m = cond.match(/^(자신|상대) 필드(?: 위)?에 (.+?)(?:이|가) (?:앞면 표시로 )?존재(?:할|하는) 경우(?:에만)?[,、]?\s*$/)) && !/존재하지|이상|이하|뿐/.test(m[2])) {
    const who = m[1], pred = duPred(m[2]), mon = /몬스터/.test(m[2]);
    return (p, self) => duAll().some(x => duOnField(x.z) && x.c.face !== 'down' && x.c.kid && x.c.ctrl === (who === '자신' ? p : duOther(p)) && (!self || x.c.id !== self.id) && (!mon || x.z === 'mz' || x.z === 'emz') && pred(x.c));
  }
  return null;
}
function duSumRule(c) {
  if (!c || !c.kid) return { proc: [], freeNs: [], onlyKind: [], onlyBy: [], noSSFrom: [] };
  const hit = duRuleCache.get(c.kid); if (hit) return hit;
  const row = duRow(c.kid) || {}, R = { noNormal: false, noSS: false, noSSFrom: [], onlyKind: [], onlyKindExtra: false, plus: false, onlyBy: [], onlyByExtra: false, onlyByEffect: false, onlySelf: false, onlyCond: null, proc: [], freeNs: [], texts: [] };
  let t = row.text || ''; const pi = t.indexOf('【몬스터 효과】'); if (pi >= 0) t = t.slice(pi + 8);
  if (row.ct === 'monster') for (const s0 of t.split(/(?<=[가-힣)\]"][.。])\s+|\n/)) {
    const s = s0.trim().replace(/^[①-⑳]\s*[:：]\s*/, '');
    if (!s || /발동할 수 있다|발동한다|대상으로 하고/.test(s)) continue;
    if (!/소환/.test(s) || !/이 카드|이 몬스터/.test(s)) continue;
    if (/이 방법으로|이 효과로|그 후|소환한 턴|소환하는 턴|소환에 성공했을|소환했을 경우|소환되었을|밖에 [^.]*소환할 수 없다(?!.*이 카드는)/.test(s) && !/(?:이 카드|이 몬스터)는[^.]*소환할 수/.test(s)) continue;
    let used = false, m;
    // 조건이 붙은 제한: 「~경우 / ~한, 이 카드는 일반 소환할 수 없다」「~경우, 이 카드는 엑스트라 덱에서 특수 소환할 수 없다」
    if ((m = s.match(/^(?:이 카드는 )?(.+?(?:경우|는 한|않으면)),\s*(?:이 카드는 )?((?:통상|일반) 소환(?:\s*\/\s*세트)?|엑스트라 덱에서 특수 소환|특수 소환)할 수 없다/))) {
      let cl = m[1].trim().replace(/필드 위/g, '필드').replace(/1장이라도 /, '').replace(/존재하지 않으면$/, '존재하지 않을 경우').replace(/자신의 필드/, '자신 필드'), fn = null;
      try { fn = duCondC(cl); } catch (e) {}
      if (!fn) { const cm = cl.match(/^(자신|상대)(?:의)? (묘지|필드)의 (.+?)(?:가|이) (\d+)장 ?(이하|이상)일 경우$/); if (cm) { const pr = duPred(cm[3]), n = +cm[4], ge = cm[5] === '이상', gy = cm[2] === '묘지', opp = cm[1] === '상대'; fn = (src, p0) => { const q = opp ? duOther(p0) : p0; const k = duAll().filter(y => (gy ? y.z === 'gy' && y.c.own === q : duOnField(y.z) && y.c.ctrl === q && y.c.face !== 'down') && y.c.kid && pr(y.c)).length; return ge ? k >= n : k <= n; }; } }
      (R.cond = R.cond || []).push({ what: /엑스트라/.test(m[2]) ? 'ssx' : /특수/.test(m[2]) ? 'ss' : 'ns', fn, text: s }); R.texts.push(s); continue;
    }
    // 필드에 있는 동안 플레이어에게 거는 제한은 이 카드 자신의 소환 조건이 아니다
    if (/(?:서로|상대는|자신은|양쪽 플레이어는|플레이어는)[^.]*소환(?:\s*\/\s*세트)?할 수 없/.test(s) && !/이 카드는 (?:통상|일반|특수)/.test(s)) continue;
    if (/(?:통상|일반) 소환(?:\s*\/\s*세트)?할 수 없/.test(s)) { R.noNormal = true; used = true; }
    if (/(?:이 카드|이 몬스터)는 특수 소환할 수 없다/.test(s)) { R.noSS = true; used = true; }
    if ((m = s.match(/(?:이 카드|이 몬스터)는 ((?:덱|묘지|패|제외 상태|엑스트라 덱)(?:\s*\/\s*(?:덱|묘지|패|제외 상태|엑스트라 덱))*)에서(?:는)? 특수 소환할 수 없다/))) { m[1].split(/\s*\/\s*/).forEach(z => R.noSSFrom.push({ '덱': 'deck', '묘지': 'gy', '패': 'hand', '제외 상태': 'ban', '엑스트라 덱': 'extra' }[z])); used = true; }
    const km = [...s.matchAll(/(융합|싱크로|엑시즈|링크|의식|펜듈럼) 소환/g)].map(x => x[1]);
    const andBy = /소환 및[,、]?\s*"[^"]+"(?:\s*카드)?의 효과로(?:만|밖에)/.test(s);
    if (km.length && andBy) [...s.slice(s.search(/소환 및/)).matchAll(/"([^"]+)"(\s*카드)?/g)].forEach(x => R.onlyBy.push({ name: x[1], arch: !!x[2] }));
    if (km.length && (andBy || /소환(?: 및 이하의 방법)?으로(?:만|밖에)[^.]*특수 소환할 수 (?:있|없)다/.test(s))) {
      km.forEach(k => R.onlyKind.push({ '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link', '의식': 'ritual', '펜듈럼': 'pendulum' }[k]));
      if (/엑스트라 덱에서/.test(s)) R.onlyKindExtra = true;
      if (/및 이하의 방법/.test(s)) R.plus = true;
      used = true;
    }
    const ER = /(?:효과|방법)(?: 및 이하의 방법)?(?:\([^)]*\))?(?:으)?로(?:만|밖에)/;
    if ((m = s.match(/((?:덱|묘지|패|제외 상태|엑스트라 덱)(?:\s*\/\s*(?:덱|묘지|패|제외 상태|엑스트라 덱))*)에서밖에 특수 소환할 수 없/))) { R.onlyFrom = m[1].split(/\s*\/\s*/).map(z => ({ '덱': 'deck', '묘지': 'gy', '패': 'hand', '제외 상태': 'ban', '엑스트라 덱': 'extra' }[z])); used = true; }
    if (!km.length && ER.test(s) && /특수 소환할 수 (?:있|없)다/.test(s.slice(s.search(ER)))) {
      const seg = s.slice(0, s.search(ER)), mid = (s.match(ER) || [''])[0];
      if (/및 이하의 방법|이 카드/.test(mid)) R.onlySelf = true;
      const names = [...seg.matchAll(/"([^"]+)"(\s*카드)?/g)];
      if (/(?:이 카드|자신)의\s*(?:[\u2460-\u2473]의\s*)?$/.test(seg) && !names.length) R.onlySelf = true;
      else if (names.length) { names.forEach(x => R.onlyBy.push({ name: x[1].replace(/\([^)]*\)/g, '').trim() || x[1], arch: !!x[2] })); if (/이 카드의 효과|자신의 효과/.test(seg)) R.onlySelf = true; }
      else R.onlyByEffect = true;
      if (/엑스트라 덱에서/.test(s)) R.onlyByExtra = true;
      used = true;
    }
    if (!used && /(?:경우|때)에?만[^.]*(?:특수 )?소환할 수 있다/.test(s)) { R.onlyCond = s; used = true; }
    if (!used && /릴리스 없이 (?:일반|통상) 소환할 수 있다/.test(s)) { const cond = (s.match(/^(.*?(?:경우|때))[,、]/) || [])[1] || ''; R.freeNs.push({ cond, fn: duCondFn(cond), text: s }); used = true; }
    if (!used && (m = s.match(/이 카드는[^.]*?특수 소환할 수 있다/)) && !/로만|밖에/.test(s)) {
      const cond = (s.match(/^(.*?(?:경우|때))[,、]\s*이 카드는/) || [])[1] || '';
      const from = ['패', '묘지', '엑스트라 덱', '제외', '덱'].filter(z => new RegExp(z === '덱' ? '(?<!엑스트라 )덱에서|덱 \\/' : z).test(m[0])).map(z => ({ '패': 'hand', '묘지': 'gy', '엑스트라 덱': 'extra', '제외': 'ban', '덱': 'deck' }[z]));
      R.proc.push({ cond, fn: duCondFn(cond), from: from.length ? from : [duIsExtra(c) ? 'extra' : 'hand'], cost: /하고[,、]|되돌리고|버리고|릴리스하고|제외하고|보내고/.test(m[0]), pos: /수비 표시로/.test(m[0]) ? 'def' : /공격 표시로/.test(m[0]) ? 'atk' : null, oppField: /상대 필드에[^.]*특수 소환할 수 있다/.test(m[0]), text: s });
      used = true;
    }
    if (used) R.texts.push(s);
  }
  const types = row.types || [];
  R.needProper = row.ct === 'monster' && (duIsExtra(c) || types.includes('의식') || types.includes('특수 소환') || (R.noNormal && (R.onlyBy.length || R.onlyByEffect || R.onlySelf || R.onlyCond || R.proc.length || R.onlyKind.length)));
  duRuleCache.set(c.kid, R);
  return R;
}
const duResText = () => { if (!DU || !DU.res) return ''; const l = DU.chain[DU.res.i]; if (l && l.synth) return l.synth; const f = l && duFind(l.cid), e = f ? duEffs(f.c)[l.eff] : null; return e ? e.text : ''; };
const duResSrc = () => { if (!DU || !DU.res) return null; const l = DU.chain[DU.res.i]; if (!l) return null; const f = duFind(l.cid); return f ? f.c : { id: l.cid, kid: l.kid }; };
const DU_HOWKO = { fusion: '융합 소환', synchro: '싱크로 소환', xyz: '엑시즈 소환', link: '링크 소환', ritual: '의식 소환', pendulum: '펜듈럼 소환' };
// ctx: { how: 'ns' | 'effect' | 'proc' | 'fusion' | 'synchro' | 'xyz' | 'link' | 'ritual' | 'pendulum', from: 존, src: 효과를 처리 중인 카드 }
function duSumCheck(c, p, ctx) {
  const r = { err: [], warn: [], proper: false }, R = duSumRule(c), nm = duName(c), how = ctx.how, from = ctx.from, src = ctx.src || null;
  if (how === 'ns') {
    if (R.noNormal || duIsExtra(c) || duTypes(c).includes('의식') || duTypes(c).includes('특수 소환')) r.err.push(`「${nm}」은(는) 일반 소환 / 세트할 수 없습니다 (특수 소환 몬스터).`);
    for (const q of R.cond || []) if (q.what === 'ns') { let hit = null; try { hit = q.fn ? !!q.fn(c, p) : null; } catch (e) {} if (hit) r.err.push(`「${nm}」은(는) 지금 일반 소환할 수 없습니다: ${q.text}`); else if (hit === null) r.warn.push(`조건을 직접 확인하세요: ${q.text}`); }
    r.proper = true; return r;
  }
  const kindSummon = !!DU_HOWKO[how];
  let by = false;   // 카드에 적힌 조건을 만족한 소환인지
  if (R.noSS) r.err.push(`「${nm}」은(는) 특수 소환할 수 없습니다.`);
  for (const q of R.cond || []) if (q.what === 'ss' || (q.what === 'ssx' && from === 'extra')) { let hit = null; try { hit = q.fn ? !!q.fn(c, p) : null; } catch (e) {} if (hit) r.err.push(`「${nm}」은(는) 지금 ${q.what === 'ssx' ? '엑스트라 덱에서 ' : ''}특수 소환할 수 없습니다: ${q.text}`); else if (hit === null) r.warn.push(`조건을 직접 확인하세요: ${q.text}`); }
  if (R.noSSFrom.includes(from)) r.err.push(`「${nm}」은(는) ${DU_ZKO[from]}에서 특수 소환할 수 없습니다.`);
  if (ctx.ignore && how === 'effect') { r.warn.push(`「${src ? duName(src) : '효과'}」의 효과로 소환 조건을 무시하고 특수 소환합니다. 정규 소환으로는 취급하지 않습니다.`); return r; }
  if (R.onlyFrom && !R.onlyFrom.includes(from)) r.err.push(`「${nm}」은(는) ${R.onlyFrom.map(z => DU_ZKO[z]).join(' / ')}에서만 특수 소환할 수 있습니다.`);
  const srcIs = (o) => src && (o.arch ? duNames(src).some(n => n.includes(o.name)) : duNames(src).includes(o.name));
  if (R.onlyKind.length && (!R.onlyKindExtra || from === 'extra')) {
    const ok = R.onlyKind.includes(how) || (R.plus && how === 'proc') || (R.onlyBy.length && R.onlyBy.some(srcIs));
    if (ok) by = true;
    else r.err.push(`「${nm}」은(는) ${R.onlyKind.map(k => DU_HOWKO[k]).join(' / ')}${R.plus ? ' 또는 이 카드에 적힌 방법' : ''}으로만 ${R.onlyKindExtra ? '엑스트라 덱에서 ' : ''}특수 소환할 수 있습니다.${how === 'effect' && from !== 'extra' ? ' 묘지 · 제외 상태에서 효과로 되살릴 수도 없습니다.' : ''}`);
  }
  if (R.onlyBy.length && !R.onlyKind.length && (!R.onlyByExtra || from === 'extra')) {
    const ok = (how === 'effect' && R.onlyBy.some(srcIs)) || (R.onlySelf && (how === 'proc' || (src && src.id === c.id)));
    if (ok) by = true;
    else r.err.push(`「${nm}」은(는) ${R.onlyBy.map(o => '「' + o.name + '」' + (o.arch ? ' 카드' : '')).join(' / ')}의 효과로만 ${R.onlyByExtra ? '엑스트라 덱에서 ' : ''}특수 소환할 수 있습니다. ${src ? `지금 처리 중인 것은 「${duName(src)}」의 효과입니다.` : '그 카드의 효과를 발동해서 처리하는 중에 특수 소환하세요.'}`);
  } else if (R.onlySelf && !R.onlyBy.length) {
    if (how === 'proc' || (src && src.id === c.id)) by = true;
    else r.err.push(`「${nm}」은(는) 이 카드 자신의 효과로만 특수 소환할 수 있습니다.`);
  } else if (R.onlyByEffect) {
    if (how === 'effect' && src) by = true;
    else r.err.push(`「${nm}」은(는) 카드의 효과로만 특수 소환할 수 있습니다. ${how === 'effect' ? '효과를 처리하는 중이 아닙니다.' : ''}`);
  }
  if (R.onlyCond) { if (how === 'proc') by = true; else if (!by && !kindSummon) r.warn.push(`「${nm}」의 소환 조건: ${R.onlyCond}`); }
  if (how === 'proc') by = true;
  // 정규 소환되지 않은 특수 소환 몬스터는 묘지 · 제외 상태에서 특수 소환할 수 없다
  if (R.needProper && how === 'effect' && !by && !c.proper && (from === 'gy' || from === 'ban')) r.err.push(`「${nm}」은(는) 정규의 방법으로 특수 소환된 적이 없어 ${DU_ZKO[from]}에서 특수 소환할 수 없습니다. (${duIsExtra(c) ? '엑스트라 덱에서 정해진 방법으로 소환된 뒤라야 합니다' : '카드에 적힌 방법으로 먼저 소환되어야 합니다'})`);
  if (R.needProper && how === 'effect' && !by && !c.proper && (from === 'hand' || from === 'deck') && !duIsExtra(c) && (R.noNormal || duTypes(c).includes('의식'))) r.err.push(`「${nm}」은(는) 카드에 적힌 방법으로만 ${DU_ZKO[from]}에서 특수 소환할 수 있습니다 (소환 조건을 무시하는 효과가 아니라면 낼 수 없습니다).`);
  r.proper = kindSummon || by;
  return r;
}

// ---------- 행동 제한 판정 ----------
// 「자신은 "X" 몬스터밖에 특수 소환할 수 없다」「엑스트라 덱에서 특수 소환할 수 없다」처럼 조건이 붙은 제한을 그 카드에 대해 따진다
function duLockCheck(p, act, c, from) {
  const out = [], row = (c && duRow(c.kid)) || {};
  const strip = (ph) => ph.replace(/^.*?(?:자신|상대|서로|양쪽 플레이어|플레이어)(?:는|은|도)\s*/, '').replace(/이 턴(?:에|의)?|턴 종료시까지|이 효과의 발동 후|다음 턴의? 종료시까지|효과로는?/g, ' ').trim();
  const zoneOk = (t) => !((/엑스트라 덱에서/.test(t) && from !== 'extra') || (/(?<!엑스트라 )덱에서/.test(t) && from !== 'deck') || (/묘지에서/.test(t) && from !== 'gy') || (/패에서/.test(t) && from !== 'hand'));
  for (const k of DU.locks.concat(duAuras().locks)) {
    if (k.p !== p) continue;
    if (k.lk) {
      // 효과 정리 파일에서 온 제약: 누구에게 · 무엇을 · 예외(밖에) / 범위가 구조로 적혀 있다
      const lk = k.lk, w = { ss: 'ss', ns: 'ns', set: 'set', act: 'act', attack: 'attack' }[act];
      if (!lk.what.includes(w)) continue;
      if (lk.from && lk.from !== from) continue;
      let hitS = true; const x = { c, z: from };
      if (w === 'act' && lk.kinds) hitS = lk.kinds.includes(row.ct);
      else if (lk.only) hitS = duNpOk(lk.only, x, p, null) === false;
      else if (lk.of) hitS = duNpOk(lk.of, x, p, k.cid != null ? { id: k.cid } : null) === true;
      if (hitS) out.push(`적용 중인 제한에 걸립니다 (${k.src || '효과'}): ${k.text}`);
      continue;
    }
    const t = k.text; let hit = false, m;
    const only = (re) => { const mm = t.match(re); if (!mm) return null; const pr = duPred(strip(mm[1])); return pr.n ? !pr(c) : true; };
    const filt = (re) => { const mm = t.match(re); if (!mm) return true; const pr = duPred(strip(mm[1])); return pr.n ? pr(c) : true; };
    if (act === 'ss' && /특수 소환(?:\s*\/\s*[가-힣 ]+)?할 수 없다|소환 · 특수 소환할 수 없다/.test(t) && zoneOk(t)) {
      const o = only(/([^,、]*?)밖에[^,、]*특수 소환할 수 없다/);
      hit = o !== null ? o : filt(/([^,、]*?)(?:를|을) (?:[가-힣 ]+에서 )?특수 소환할 수 없다/);
    } else if (act === 'ns' && /(?:일반|통상) 소환(?:\s*\/\s*세트)?할 수 없다|몬스터를 소환할 수 없다|소환 · 특수 소환할 수 없다|(?:일반|통상) 소환 \/ 특수 소환할 수 없다/.test(t)) {
      const o = only(/([^,、]*?)밖에[^,、]*소환할 수 없다/); hit = o !== null ? o : true;
    } else if (act === 'set' && /세트할 수 없다/.test(t) && !/소환\s*\/\s*세트/.test(t)) {
      hit = /마법 \/ 함정|마법 · 함정|카드를 세트/.test(t) ? true : /마법/.test(t) ? row.ct === 'spell' : /함정/.test(t) ? row.ct === 'trap' : true;
    } else if (act === 'act' && /발동할 수 없다/.test(t)) {
      const seg = (t.match(/([^,、]*)발동할 수 없다/) || [])[1] || t;
      const o = only(/([^,、]*?)밖에[^,、]*발동할 수 없다/);
      if (o !== null) hit = o;
      else if (/몬스터(?:의)? 효과/.test(seg) && !/마법|함정/.test(seg)) hit = row.ct === 'monster';
      else if (/마법 \/ 함정|마법 · 함정|마법 & 함정/.test(seg)) hit = row.ct !== 'monster';
      else if (/마법/.test(seg) && !/함정|몬스터/.test(seg)) hit = row.ct === 'spell';
      else if (/함정/.test(seg) && !/마법|몬스터/.test(seg)) hit = row.ct === 'trap';
      else hit = true;
      if (hit && ((/패에서/.test(seg) && from !== 'hand') || (/묘지에서/.test(seg) && from !== 'gy') || (/필드에서/.test(seg) && !duOnField(from)))) hit = false;
    } else if (act === 'attack' && /공격(?: 선언)?할 수 없다/.test(t)) {
      const o = only(/([^,、]*?)밖에[^,、]*공격(?: 선언)?할 수 없다/);
      hit = o !== null ? o : filt(/([^,、]*?)(?:는|은|로|로는) 공격(?: 선언)?할 수 없다/);
    }
    if (hit) out.push(`적용 중인 제한에 걸립니다 (${k.src || '효과'}): ${t}`);
  }
  return out;
}

// ---------- 내성 · 전투 관련 지속 효과 ----------
const DU_PROPS = [
  ['noBD', /전투(?:로는|로|에 의해서는| 및 [^.]*?효과로는?| \/ 효과로는?)\s*파괴되지 않는다/, '전투로 파괴되지 않음'],
  ['noED', /효과로는? 파괴되지 않는다/, '효과로 파괴되지 않음'],
  ['noTG', /효과의 대상이 되지 않는다|효과의 대상으로 할 수 없다/, '효과의 대상이 되지 않음'],
  ['onlyAT', /(?:이 카드 이외의|다른) [^.]*?몬스터를 공격 대상으로 (?:할|선택할) 수 없다|이 카드밖에 공격 대상으로|공격 가능한 상대 몬스터는 이 카드를 공격해야 한다/, '상대는 이 카드만 공격할 수 있음'],
  ['noAT', /공격 대상(?:으로 (?:할|선택할) 수 없다|이 되지 않는다)/, '공격 대상이 되지 않음'],
  ['noATK', /(?:이 카드|이 몬스터|장착 몬스터|몬스터)(?:는|도)[^.]{0,24}?공격(?: 선언)?(?:을 실행|을)?(?:할|\s*할) 수 없다/, '공격할 수 없음'],
  ['noPos', /표시 형식을 변경할 수 없(?:다|으며)/, '표시 형식을 변경할 수 없음'],
  ['noBDmg', /이 카드의 전투로 발생하는 서로의 전투 데미지는 0/, '이 카드의 전투로 받는 전투 데미지 0'],
  ['reflect', /(?:전투로|이 카드로의 공격으로) 발생하는 자신에게로의 전투 데미지는 대신에 상대가 받는다/, '받을 전투 데미지를 상대가 대신 받음'],
  ['direct', /직접 공격(?:을)? ?할 수 있다/, '직접 공격할 수 있음'],
  ['multi', /1번의 배틀 페이즈 중에 (\d+)회(?:까지)?\s*(?:몬스터에 )?공격할 수 있다|배틀 페이즈 중에 (\d+)회(?:의)? 공격|배틀 페이즈 중에 1번만 더 공격/, '여러 번 공격할 수 있음'],
  ['pierce', /수비 표시 몬스터를 공격했을 (?:때|경우)[^.]*?넘었으면,? ?그 수치 ?만큼[^.]*?전투 데미지|수비 표시 몬스터를 공격했을 때, (?:이 카드의 )?(?:그 수비력을 공격력이|공격력이 (?:수비 표시 몬스터의|그) 수비력을) 넘었으면, 그 수치 ?만큼|수비 표시 몬스터를 공격했을 경우[^.]*?(?:넘은|초과한) 만큼|수비력을 (?:공격력이 )?(?:넘은|초과한) 만큼(?:의)? 전투 데미지/, '관통 데미지'],
  ['noBDmg', /전투로 발생하는 (?:자신에게로의 |자신이 받는 )?전투 데미지는 0/, '이 카드의 전투로 받는 전투 데미지 0'],
  ['immune', /효과를 받지 않는다/, '효과를 받지 않음']
];
function duPropSpecs(s, e, specs) {
  if (/턴 종료시까지|엔드 페이즈(?: 종료)?(?:시)?까지/.test(s)) return;
  for (const [key, re, ko] of DU_PROPS) {
    const m = s.match(re); if (!m) continue;
    if (key === 'noAT' && /(?:이 카드 이외의|다른) [^.]*?몬스터를 공격 대상/.test(s)) continue;
    if (key === 'noATK' && /직접 공격|턴에는|않으면|경우|때|대신/.test(m[0])) continue;
    if (key === 'noED' && /전투(?:로는|로)\s*파괴되지 않는다/.test(s) && !/효과로는? 파괴되지 않는다/.test(s.replace(/전투(?:로는|로)\s*파괴되지 않는다/, ''))) continue;
    const head = s.slice(0, m.index), cl = (head.split(/[,、]/).pop() || '') + m[0];
    // 「공격력 1900 이상의 몬스터는 공격 선언을 실행할 수 없다」처럼 수식어가 붙은 몬스터 전체에 거는 제한
    const lastCl = head.split(/[,、]/).pop().trim(), groupM = (key === 'noATK' || key === 'noPos') && /^몬스터/.test(m[0]) && !!lastCl && !/이 카드(?!\s*이외)|장착/.test(lastCl);
    const scope = /장착 몬스터/.test(head) || (key === 'noATK' && /장착 몬스터/.test(m[0])) ? 'equip'
      : groupM || (/(?:필드의|필드 위의|자신의|상대의)[^,、]*몬스터(?:는|도|를|의)?\s*[,、]?\s*$/.test(head) && !/이 카드(?:는|도|를)\s*[,、]?\s*$/.test(head) && key !== 'onlyAT') ? 'field' : 'self';
    let cs = head.replace(/이 카드가 [^,、]*?존재하는 한[,、]?/g, ' ').replace(/(?:필드 위에 )?앞면 표시로 존재하는/g, ' ');
    let cond = null;
    if (/자신(?:의)? 턴(?: 동안|에는| 중)/.test(cs)) { cond = 'my'; cs = cs.replace(/자신(?:의)? 턴(?: 동안|에는| 중)/, ' '); }
    else if (/상대(?:의)? 턴(?: 동안|에는| 중)/.test(cs)) { cond = 'opp'; cs = cs.replace(/상대(?:의)? 턴(?: 동안|에는| 중)/, ' '); }
    const once = /1턴에 1번/.test(cs); if (once) cs = cs.replace(/(?:각각 )?1턴에 1번(?:만|씩)?[,、]?/, ' ');
    const manual = /경우|하는 한|있는 한|동안|때|마다/.test(cs);
    const fsub = (groupM ? lastCl + ' 몬스터' : head).replace(/이 카드 이외의|다른/g, ' ').replace(/자신|상대(?:는|의)?|필드(?: 위)?|앞면 표시로 존재하는|모든|전부|존재하는/g, ' ');
    specs.push({ type: 'prop', key, ko, scope, whose: /상대 필드|상대의 몬스터/.test(head) && !/자신 필드/.test(head) ? 'opp' : /자신 필드|자신의 몬스터/.test(head) ? 'self' : 'both', pred: scope === 'field' ? duPred(fsub) : null,
      exSelf: /이 카드 이외|다른/.test(head), cond, manual, once, n: key === 'multi' ? +(m[1] || m[2] || 2) : 0, monOnly: key === 'multi' && /몬스터에/.test(m[0]), oppOnly: /상대(?:의|가 발동한)?\s*(?:카드|몬스터|마법|함정|효과)/.test(cl), kinds: [/마법/.test(cl) ? 'spell' : null, /함정/.test(cl) ? 'trap' : null, /몬스터(?:의)? 효과|몬스터가 발동한/.test(cl) ? 'monster' : null].filter(Boolean), other: /다른 카드의 효과|이 카드 이외의 (?:카드의 )?효과/.test(cl), text: s, label: e.label });
  }
}
const duProp = (c, key) => { const a = duAuraOf(c); return (a && a.props && a.props[key]) || null; };
const duPropKo = (c) => { const a = duAuraOf(c); if (!a || !a.props) return []; return Object.entries(a.props).map(([k, l]) => ({ key: k, ko: l[0].ko, src: [...new Set(l.map(x => x.src))].join(' · '), once: l.every(x => x.once) })); };

// ---------- 의식 소환 · 펜듈럼 ----------
function duRitualCheck(c, ids) {
  const r = { err: [], warn: [] }, src = duResSrc(), xs = ids.map(duFind).filter(Boolean), lv = duLv(c);
  const srow = src ? duRow(src.kid) || {} : null, st = srow ? srow.text || '' : '';
  if (!src || !srow || srow.prop !== 'ritual') r.err.push('의식 소환은 의식 마법의 효과를 처리하면서 합니다. 의식 마법을 발동해 처리하는 중에 실행하세요.');
  else if (/"[^"]+"/.test(st) && !/의식 몬스터/.test(st.split(/[.。]/)[0]) && ![...st.matchAll(/"([^"]+)"/g)].some(m => duNames(c).some(n => n === m[1] || n.includes(m[1])))) r.err.push(`「${duName(src)}」(으)로는 「${duName(c)}」을(를) 의식 소환할 수 없습니다. 그 의식 마법에 적힌 몬스터만 소환할 수 있습니다.`);
  for (const x of xs) { if (!duHasLv(x.c)) r.err.push(`「${duName(x.c)}」: 레벨이 없는 몬스터는 의식 소환의 릴리스로 쓸 수 없습니다.`); if (duOnField(x.z) && x.c.face === 'down' && x.c.ctrl !== c.own) r.err.push('상대 몬스터는 릴리스할 수 없습니다.'); }
  const sum = xs.reduce((a, x) => a + duLv(x.c), 0), exact = /같아지도록|같게 되도록|같아지게|과 같은|와 같은/.test(st) && !/이상/.test(st);
  if (exact ? sum !== lv : sum < lv) r.err.push(`릴리스하는 몬스터의 레벨 합계가 ${sum}입니다. 「${duName(c)}」의 레벨 ${lv}${exact ? '과(와) 같아야' : ' 이상이어야'} 합니다.`);
  else if (!exact && xs.length > 1 && xs.some(x => sum - duLv(x.c) >= lv)) r.err.push(`필요 이상으로 릴리스하고 있습니다. 빼도 레벨 합계가 ${lv} 이상이 되는 몬스터는 릴리스할 수 없습니다.`);
  if ((duRow(c.kid) || {}).text && /레벨 (\d+) 이외의 몬스터만을 사용한/.test(duRow(c.kid).text)) { const n = +RegExp.$1; if (xs.some(x => duLv(x.c) === n)) r.err.push(`「${duName(c)}」은(는) 레벨 ${n} 이외의 몬스터만을 사용한 의식 소환으로만 낼 수 있습니다.`); }
  return r;
}
const duIsPend = (c) => duTypes(c).includes('펜듈럼');
const duScale = (c) => { const v = (duRow(c.kid) || {}).scale; if (v == null) return null; if (DU && c.pz) { const r = (duMiscHas(c, 'pscale') || [])[0]; if (r) { const o = duPZ(c.ctrl).find(y => y.id !== c.id); if (!o || !duPred(r.ph + ' 카드')(o)) return r.n; } } return Number(v); };
const duPZ = (p) => [0, 4].map(i => DU.p[p].st[i]).filter(c => c && c.pz && c.face !== 'down');
function duPlacePZ(id) {
  const f = duFind(id); if (!f) return;
  const c = f.c, p = c.own, chk = { err: [], warn: [] };
  if (p !== DU.turn || !duMain()) chk.err.push('펜듈럼 몬스터를 펜듈럼 존에 놓는 것(카드의 발동)은 자신의 메인 페이즈에 합니다.');
  const free = [0, 4].filter(i => !DU.p[p].st[i]);
  if (!free.length) chk.err.push('펜듈럼 존(마법 & 함정 존의 양쪽 끝)에 빈 곳이 없습니다.');
  chk.err.push(...duLockCheck(p, 'act', c, 'hand'));
  duConfirm(chk, () => {
    const put = (i) => { duSnap(); if (i == null) { duAfter(false); return; } duRemove(id); c.ctrl = p; c.face = 'up'; c.pos = 'atk'; c.pz = true; c.turn = DU.turnNo; delete c.fu; DU.p[p].st[i] = c; duLog(`${duPN(p)}: 「${duName(c)}」을(를) 펜듈럼 존에 놓았습니다 (펜듈럼 스케일 ${duScale(c)}).`); duEv('activate', c, { by: duCtrl(p) }); duAfter(false); };
    if (free.length > 1) { DUI.modal = { type: 'choice', title: '어느 펜듈럼 존에 놓을까요?', opts: [['0', '왼쪽 끝'], ['4', '오른쪽 끝']], done: (v) => put(Number(v)) }; renderDuel(); }
    else put(free.length ? free[0] : null);
  });
}
function duPendSummon(p) {
  const chk = { err: [], warn: [] }, pz = duPZ(p);
  if (p !== DU.turn || !duMain()) chk.err.push('펜듈럼 소환은 자신의 메인 페이즈에 합니다.');
  if (DU.chain.length || DU.res) chk.err.push('체인이 쌓여 있는 동안에는 펜듈럼 소환할 수 없습니다.');
  if (DU.used['PS:' + p]) chk.err.push('펜듈럼 소환은 1턴에 1번만 할 수 있고, 이번 턴에 이미 했습니다.');
  if (pz.length < 2) { duMsg('err', '펜듈럼 소환을 하려면 자신의 펜듈럼 존 2곳에 모두 펜듈럼 카드가 있어야 합니다.'); duAfter(false); return; }
  const sc = pz.map(duScale).sort((a, b) => a - b), lo = sc[0], hi = sc[1];
  if (hi - lo < 2) chk.err.push(`펜듈럼 스케일이 ${lo}과(와) ${hi}라서 그 사이의 레벨이 없습니다. 펜듈럼 소환할 수 있는 몬스터가 없습니다.`);
  duConfirm(chk, () => {
    const inR = (c) => (c.token ? false : duIsMon(c)) && duHasLv(c) && duLv(c) > lo && duLv(c) < hi;
    DUI.pick = { title: `펜듈럼 소환 (스케일 ${lo} ~ ${hi}: 레벨 ${lo + 1} ~ ${hi - 1}) — 패의 몬스터와 엑스트라 덱의 앞면 표시 펜듈럼 몬스터를 고르세요`, max: 7, min: 1, sel: [], many: true,
      ok: (x) => x.c.own === p && x.c.kid && ((x.z === 'hand' && duIsMon(x.c)) || (x.z === 'extra' && x.c.fu)), piles: ['extra'],
      done: (ids) => {
        const xs = ids.map(duFind).filter(Boolean), e2 = { err: [], warn: [] };
        for (const x of xs) {
          if (!inR(x.c)) e2.err.push(`「${duName(x.c)}」: ${duHasLv(x.c) ? '레벨 ' + duLv(x.c) + '은(는)' : '레벨이 없어'} 펜듈럼 스케일 ${lo} ~ ${hi} 사이가 아닙니다.`);
          if (x.z === 'extra' && !x.c.fu) e2.err.push(`「${duName(x.c)}」: 엑스트라 덱에서는 앞면 표시로 들어간 펜듈럼 몬스터만 펜듈럼 소환할 수 있습니다.`);
          const s = duSumCheck(x.c, p, { how: 'pendulum', from: x.z }); e2.err.push(...s.err);
          e2.err.push(...duLockCheck(p, 'ss', x.c, x.z));
        }
        duConfirm(e2, () => {
          DUI.modal = { type: 'choice', title: '펜듈럼 소환하는 몬스터의 표시 형식', opts: [['atk', '전부 앞면 공격 표시'], ['def', '전부 앞면 수비 표시']], done: (v) => {
            duSnap();
            const done = [], fail = [];
            for (const x of xs.slice().sort((a, b) => (a.z === 'extra' ? 0 : 1) - (b.z === 'extra' ? 0 : 1))) {
              const c = x.c, zs = duExZones(c, p), zn = zs[0];
              if (!zn) { fail.push(duName(c)); continue; }
              if (duMove(c.id, zn.z, { p, i: zn.i, face: 'up', pos: duIsLink(c) ? 'atk' : v })) { c.sum = 'pendulum'; c.sumTurn = DU.turnNo; c.proper = true; delete c.fu; done.push(c); duEv('summon', c, { sub: 'special', as: '펜듈럼', by: duCtrl(p) }); }
            }
            if (fail.length) duMsg('err', `낼 수 있는 존이 없어 소환하지 못했습니다: ${fail.map(n => '「' + n + '」').join(' · ')}. 엑스트라 덱의 펜듈럼 몬스터는 엑스트라 몬스터 존이나 링크 마커가 가리키는 존에만 낼 수 있습니다.`);
            if (done.length) { DU.used['PS:' + p] = true; duLog(`${duPN(p)}: 펜듈럼 소환 — ${done.map(c => '「' + duName(c) + '」').join(' · ')}.`); DU.ev = { type: 'summoned', sub: 'special', ctrl: duCtrl(p), kid: done[0].kid }; DU.prio = DU.turn; DU.passes = 0; }
            duAfter();
          } };
          renderDuel();
        });
      } };
    renderDuel();
  });
}
// 카드에 적힌 자신의 방법으로 특수 소환
function duProc(id, which) {
  const f = duFind(id); if (!f) return;
  const c = f.c, p = c.own, R = duSumRule(c), cands = R.proc.filter(x => x.from.includes(f.z));
  if (cands.length > 1 && which == null) { DUI.modal = { type: 'choice', title: `「${duName(c)}」 — 어느 방법으로 특수 소환할까요?`, opts: cands.map((x, i) => [String(i), x.text]), done: (v) => duProc(id, Number(v)) }; renderDuel(); return; }
  const pr = cands[which || 0] || R.proc[0];
  const chk = { err: [], warn: [] };
  if (!pr) { duMsg('err', '이 카드에는 스스로 특수 소환하는 방법이 적혀 있지 않습니다.'); duAfter(false); return; }
  if (!pr.from.includes(f.z)) chk.err.push(`이 방법으로는 ${pr.from.map(z => DU_ZKO[z]).join(' / ')}에서만 특수 소환할 수 있습니다 (지금은 ${DU_ZKO[f.z]}).`);
  if (!/상대 턴|상대의 (?:메인|배틀)/.test(pr.text)) { if (p !== DU.turn || !duMain()) chk.err.push('이 방법의 특수 소환은 자신의 메인 페이즈에 합니다.'); if (DU.chain.length || DU.res) chk.err.push('체인이 쌓여 있는 동안에는 이 방법으로 특수 소환할 수 없습니다.'); }
  if (pr.cond) { const v = pr.fn ? pr.fn(p, c) : null; if (v === false) chk.err.push(`소환 조건을 만족하지 않습니다: ${pr.cond}`); else if (v === null) chk.warn.push(`소환 조건을 직접 확인하세요: ${pr.cond}`); }
  const costs = pr.cost ? duCostParse(pr.text) : [];
  let lpc = 0; const lm = pr.text.match(/(\d+)\s*(?:LP|라이프 포인트)를 지불하고|(?:LP|라이프 포인트)를 (\d+)\s*(?:포인트 )?지불하고/); if (lm) lpc = +(lm[1] || lm[2]); else if (/LP를 절반 지불하고/.test(pr.text)) lpc = Math.floor(DU.p[p].lp / 2);
  if (pr.cost && !costs.length && !lpc) chk.warn.push(`이 방법에 필요한 것을 자동으로 읽지 못했습니다. 소환한 뒤 직접 처리하세요: ${pr.text}`);
  duConfirm(chk, () => { duSnap(); duPayCosts(costs, p, c, `「${duName(c)}」의 특수 소환`, () => { if (lpc) duLP(p, -lpc, '소환을 위한 지불'); duAuraClear(); duSpecial(id, pr.oppField ? duOther(p) : p, null, { how: 'proc', pos: pr.pos }); }); });
}

// ---------- 지속 효과의 조건 판정 ----------
// 「자신 필드에 X가 존재하는 한」「이 카드가 몬스터와 전투를 실행할 경우」 같은 조건 절을 판정 함수로 바꾼다. 못 읽으면 null (직접 켜고 끄는 조건부 효과로 남는다)
function duLinkTargets(src) {
  const f = duFind(src.id); if (!f || !(f.z === 'mz' || f.z === 'emz') || !duIsLink(src)) return [];
  const pos = f.z === 'emz' ? [1, f.i === 0 ? 1 : 3] : src.ctrl === 0 ? [2, f.i] : [0, 4 - f.i], out = [], s = src.ctrl === 0 ? 1 : -1;
  for (const d of String((duRow(src.kid) || {}).link || '')) {
    const a = DU_ARROW[d]; if (!a) continue;
    const r = pos[0] + a[0] * s, cc = pos[1] + a[1] * s; if (cc < 0 || cc > 4) continue;
    const c = r === 2 ? DU.p[0].mz[cc] : r === 0 ? DU.p[1].mz[4 - cc] : r === 1 && (cc === 1 || cc === 3) ? DU.emz[cc === 1 ? 0 : 1] : null;
    if (c) out.push(c);
  }
  return out;
}
const duBattleOf = (src) => { const b = DU.battle; if (!b) return null; const me = src.eq && !((duFind(src.id) || {}).z === 'mz' || (duFind(src.id) || {}).z === 'emz') ? src.eq : src.id; if (b.a !== me && b.d !== me) return null; const o = duFind(b.a === me ? b.d : b.a); return { atk: b.a === me, other: o ? o.c : null }; };
// 세로열 (아래쪽 플레이어 기준 0 ~ 4)
const duColOf = (x) => x.z === 'emz' ? (x.i === 0 ? 1 : 3) : (x.z === 'mz' || x.z === 'st') ? (x.c.ctrl === 0 ? x.i : 4 - x.i) : -1;
function duCondC(cl0) {
  let cl = cl0.trim().replace(/^또한\s*/, '').replace(/^●/, '').replace(/라이프 포인트/g, 'LP').replace(/(이|가) 있는 한$/, '$1 존재하는 한').replace(/(이|가) 있을 경우$/, '$1 존재할 경우').replace(/전투를 할 경우$/, '전투를 실행할 경우');
  const pre = []; let m0;
  if ((m0 = cl.match(/^(통상|일반|어드밴스|특수|융합|싱크로|엑시즈|링크|의식|펜듈럼) 소환(?:한|된|되어 있는) 이 카드/))) {
    const k = m0[1];
    pre.push((src) => k === '통상' || k === '일반' ? src.sum === 'ns' : k === '어드밴스' ? !!src.adv : k === '특수' ? !!src.sum && !['ns', 'mset', 'flip'].includes(src.sum) : src.sum === { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link', '의식': 'ritual', '펜듈럼': 'pendulum' }[k]);
    cl = cl.replace(m0[0], '이 카드');
  }
  if (/^엑스트라 몬스터 존의 이 카드/.test(cl)) { pre.push((src) => (duFind(src.id) || {}).z === 'emz'); cl = cl.replace(/^엑스트라 몬스터 존의 /, ''); }
  if ((m0 = cl.match(/^(공격|수비) 표시의 이 카드/))) { const d = m0[1] === '수비'; pre.push((src) => (src.pos === 'def') === d); cl = cl.replace(m0[0], '이 카드'); }
  const base = duCondC1(cl); if (!base) return null;
  return pre.length ? (src, p) => pre.every(f => f(src, p)) && base(src, p) : base;
}
function duCondC1(cl) {
  let m;
  if ((m = cl.match(/^([가-힣]+족) 이외일 경우$/))) { const rc = m[1]; return (src) => { const h = duHostOf(src); return !!h && (duRow(h.kid) || {}).race !== rc; }; }
  if ((m = cl.match(/^(".+?" 몬스터) 이외일 경우$/))) { const pr = duPred(m[1]); return (src) => { const h = duHostOf(src); return !!h && !pr(h); }; }
  if ((m = cl.match(/^이 카드(?:는|의) 공격력이 (\d+) (이하|이상)일 경우$/))) { const n = +m[1], le = m[2] === '이하'; return (src) => le ? duRaw(src, 'atk') <= n : duRaw(src, 'atk') >= n; }
  if ((m = cl.match(/^자신(?:의)? LP가 상대(?:의 LP)? (이하|이상)일 경우$/))) { const le = m[1] === '이하'; return (src, p) => le ? DU.p[p].lp <= DU.p[duOther(p)].lp : DU.p[p].lp >= DU.p[duOther(p)].lp; }
  if ((m = cl.match(/^자신의 (제외 상태인|묘지의) (.+?)(?:이|가) (\d+)종류 이상(?:일 경우| 존재하는 한| 존재할 경우)$/)) || (m = (() => { const y = cl.match(/^자신 묘지에 "([^"]+)"(?:를|을) 포함하는 (.+?)(?:이|가) (\d+)종류 이상 존재할 경우$/); return y ? [y[0], '묘지의', y[2], y[3], y[1]] : null; })())) {
    const z = /제외/.test(m[1]) ? 'ban' : 'gy', ph = m[2], n = +m[3], must = m[4], pr = duPred(ph), ct = /함정/.test(ph) ? 'trap' : /마법/.test(ph) ? 'spell' : /몬스터/.test(ph) ? 'monster' : null;
    return (src, p) => { const names = new Set(DU.p[p][z].filter(c => c.kid && (!ct || (duRow(c.kid) || {}).ct === ct) && pr(c)).map(duName)); return names.size >= n && (!must || names.has(must)); };
  }
  if (/^이 턴에 카드가 제외되어 있을 경우$/.test(cl)) return () => (DU.tb || 0) > 0;
  if (/^이 카드를 지속 함정 카드로 취급할 경우$/.test(cl)) return (src) => (duFind(src.id) || {}).z === 'st';
  if ((m = cl.match(/^이 카드[가는] "([^"]+)" 또는 그 카드명이 쓰여진 몬스터에 장착되어 있는 한$/))) { const n = m[1]; return (src) => { const h = duHostOf(src); return !!h && (duNames(h).includes(n) || ((duRow(h.kid) || {}).text || '').includes('"' + n + '"')); }; }
  if ((m = cl.match(/^필드의 엑시즈 소재가 (\d+)개 이상일 경우$/))) { const n = +m[1]; return () => duAll().reduce((a, x) => a + (duOnField(x.z) ? (x.c.mats || []).length : 0), 0) >= n; }
  if ((m = cl.match(/^(.+?)(?:이|가) 제외되어 있는 한$/))) { const pr = duPred(m[1]), mon = /몬스터/.test(m[1]); return () => DU.p.some(P => P.ban.some(c => c.kid && c.face !== 'down' && (!mon || (duRow(c.kid) || {}).ct === 'monster') && pr(c))); }
  if (/^자신 턴 동안$/.test(cl)) return (src, p) => DU.turn === p;
  if (/^상대 턴 동안$/.test(cl)) return (src, p) => DU.turn !== p;
  if (/^장착 몬스터는 자신 몬스터 존에 존재하는 한$/.test(cl)) return (src, p) => { const h = duHostOf(src); return !!h && h.ctrl === p; };
  if (/^이 카드의 [\u2460-\u2473]의 효과의 대상 몬스터가 필드에 존재하고 있는 한$/.test(cl)) return (src) => (src.tgt || []).some(id => { const f = duFind(id); return !!f && duOnField(f.z); });
  if ((m = cl.match(/^(.*?)몬스터를 릴리스하여 (?:앞면 표시로 )?어드밴스 소환에 성공했을 경우$/))) { const pr = duPred(m[1] + '몬스터'); return (src) => !!src.adv && (src.trib || []).some(k => pr({ id: -1, kid: k })); }
  if ((m = cl.match(/^이 카드가 (.+?)몬스터를 소재로서 링크 소환되어 있을 경우$/))) { const lm = m[1].match(/레벨 (\d+) 이상/), pr = duPred(m[1].replace(/레벨 \d+ 이상의?/, '') + '몬스터'); return (src) => src.sum === 'link' && (src.matK || []).some(y => (!lm || y.lv >= +lm[1]) && pr({ id: -1, kid: y.kid })); }
  if ((m = cl.match(/^자신 필드에 "([^"]+)" 몬스터 또는 장착 카드 취급의 "[^"]+" 몬스터가 존재하는 한$/))) { const n = m[1]; return (src, p) => duAll().some(x => duOnField(x.z) && x.c.ctrl === p && x.c.face !== 'down' && x.c.kid && x.c.id !== src.id && (duRow(x.c.kid) || {}).ct === 'monster' && duNames(x.c).some(y => y.includes(n)) && (x.z === 'mz' || x.z === 'emz' || !!x.c.eq)); }
  if (/^원래의 종족 \/ 속성이 같고 카드명이 다른 몬스터가 자신 묘지에 (\d+)장 이상 존재하는 한$/.test(cl)) { const n = +cl.match(/(\d+)장/)[1]; return (src, p) => { const g = {}; DU.p[p].gy.forEach(c => { const r = c.kid && duRow(c.kid); if (!r || r.ct !== 'monster') return; const k = r.race + '/' + r.attr; (g[k] = g[k] || new Set()).add(r.name); }); return Object.values(g).some(x => x.size >= n); }; }
  if (/^상대의 필드 \/ 묘지의 몬스터와 원래의 카드명이 같은 몬스터가 자신의 필드 \/ 묘지 중 어느 쪽에도 존재하지 않을 경우$/.test(cl)) return (src, p) => { const nm = (q) => new Set(duMons(q).map(x => x.c).concat(DU.p[q].gy).filter(c => c.kid && (duRow(c.kid) || {}).ct === 'monster').map(c => duRow(c.kid).name)); const a = nm(p), b = nm(duOther(p)); return ![...a].some(x => b.has(x)); };
  if ((m = cl.match(/^이 카드[가는] (.*?)장착 마법 카드를 장착하고 있(?:는 한|을 경우)$/))) { const pr = duPred(m[1].replace(/"([^"]+)"/, '"$1" 카드')); return (src) => duAll().some(x => duOnField(x.z) && x.c.eq === src.id && x.c.kid && pr(x.c)); }
  if ((m = cl.match(/^자신(?:의)? 패가 (\d+)장 ?(일|이하일|이상일) 경우$/))) { const n = +m[1], k = m[2]; return (src, p) => { const h = DU.p[p].hand.length; return k === '일' ? h === n : k === '이하일' ? h <= n : h >= n; }; }
  if (/^자신(?:의)? 패가 존재할 경우$/.test(cl)) return (src, p) => DU.p[p].hand.length > 0;
  if ((m = cl.match(/^자신(?:의)? LP가 상대보다 (많|적|높|낮)을 경우$/))) { const more = /많|높/.test(m[1]); return (src, p) => more ? DU.p[p].lp > DU.p[duOther(p)].lp : DU.p[p].lp < DU.p[duOther(p)].lp; }
  if ((m = cl.match(/^이 카드가 (?:앞면 )?(공격|수비) 표시(?:일 경우|인 한)$/))) { const d = m[1] === '수비'; return (src) => (src.pos === 'def') === d; }
  if ((m = cl.match(/^이 카드의 레벨이 (\d+) (이상|이하)일 경우$/))) { const n = +m[1], ge = m[2] === '이상'; return (src) => ge ? duLv(src) >= n : duLv(src) <= n; }
  if ((m = cl.match(/^장착 몬스터(?:의 종족)?이? ?([가-힣]+족)(?:일 경우|인 한)$/))) { const rc = m[1]; return (src) => { const h = src.eq ? duFind(src.eq) : null; return !!h && (duRow(h.c.kid) || {}).race === rc; }; }
  if ((m = cl.match(/^이 카드가 (.*?)몬스터를 엑시즈 소재로(?:서)? (?:하고 있|가지고 있)을 경우$/))) { const pr = duPred(m[1]); return (src) => (src.mats || []).some(y => y.kid && pr(y)); }
  if ((m = cl.match(/^이 카드가 (.*?)장착 마법 카드를 장착하고 있(?:는 한|을 경우)$/))) { const pr = duPred(m[1].replace(/"([^"]+)"/, '"$1" 카드')); return (src) => duAll().some(x => duOnField(x.z) && x.c.eq === src.id && x.c.kid && pr(x.c)); }
  if (/^이 카드가 장착 카드로 취급되어 장착되어 있(?:을 경우|는 한)$/.test(cl)) return (src) => !!src.eq;
  if ((m = cl.match(/^이 카드와 같은 세로열에 (?:다른 |이 카드 이외의 )?카드가 존재(하지 않을 경우|하지 않는 한|할 경우|하는 한)$/))) { const neg = /하지/.test(m[1]); return (src) => { const f = duFind(src.id); if (!f) return false; const col = duColOf(f); return duAll().some(x => x.c.id !== src.id && duColOf(x) === col && col >= 0) !== neg; }; }
  if (/^이 카드가 상호 링크 상태가 아닐 경우$/.test(cl)) return (src) => !duLinkTargets(src).some(t => duIsLink(t) && duLinkTargets(t).some(y => y.id === src.id));
  if ((m = cl.match(/^장착 몬스터가 (.+?)몬스터(일 경우|인 한)$/)) && !/이외/.test(m[1])) { const pr = duPred(m[1] + '몬스터'); return (src) => { const h = src.eq ? duFind(src.eq) : null; return !!h && pr(h.c); }; }
  if (/^이 카드가 상호 링크 상태(?:일 경우|인 한)$/.test(cl)) return (src) => duLinkTargets(src).some(t => duIsLink(t) && duLinkTargets(t).some(y => y.id === src.id));
  if (/^이 카드가 링크 상태(?:일 경우|인 한)$/.test(cl)) return (src) => duLinkTargets(src).length > 0 || duAll().some(x => (x.z === 'mz' || x.z === 'emz') && x.c.id !== src.id && duIsLink(x.c) && duLinkTargets(x.c).some(y => y.id === src.id));
  if ((m = cl.match(/^(자신|상대)(?:의)? ?(?:필드|몬스터 카드 존|몬스터 존)(?: 위)?(?:의|에)?\s*(?:앞면 표시(?:의)? )?(몬스터|카드)(?:가|는)? (.+?)뿐일 경우$/)) || (m = (() => { const y = cl.match(/^(자신|상대)(?:의)? ?(?:필드|몬스터 카드 존|몬스터 존)(?: 위)?에 (.+?)밖에 존재하지 않을 경우$/); return y ? [y[0], y[1], '몬스터', y[2]] : null; })())) {
    const who = m[1], mon = m[2] === '몬스터', q = m[3];
    const t = /이 카드/.test(q) ? (y, src) => y.c.id === src.id : /뒷면 수비 표시|뒷면 표시/.test(q) ? (y) => y.c.face === 'down' : /수비 표시/.test(q) ? (y) => y.c.pos === 'def' : /공격 표시/.test(q) ? (y) => y.c.pos === 'atk' && y.c.face !== 'down' : (() => { const pr = duPred(q); return pr.n ? (y) => y.c.face !== 'down' && pr(y.c) : null; })();
    if (!t) return null;
    return (src, p) => { const q2 = who === '자신' ? p : duOther(p), xs = duAll().filter(y => duOnField(y.z) && y.c.ctrl === q2 && (!mon || y.z === 'mz' || y.z === 'emz')); return xs.length > 0 && xs.every(y => t(y, src)); };
  }
  if ((m = cl.match(/^(자신|상대) 필드에 .*카운터가 (\d+)개 이상 존재(?:하는 한|할 경우)$/))) { const who = m[1], n = +m[2]; return (src, p) => duAll().filter(y => duOnField(y.z) && y.c.ctrl === (who === '자신' ? p : duOther(p))).reduce((a, y) => a + (y.c.ctr || 0), 0) >= n; }
  if ((m = cl.match(/^(자신|상대)(?:의)? 묘지에 존재하는 카드가 (\d+)장 (이하|이상)일 경우$/))) { const who = m[1], n = +m[2], le = m[3] === '이하'; return (src, p) => { const g = DU.p[who === '자신' ? p : duOther(p)].gy.length; return le ? g <= n : g >= n; }; }
  if ((m = cl.match(/^(자신|상대|서로의)?\s*메인 페이즈 (1|2) 동안$/))) { const who = m[1], ph = 'main' + m[2]; return (src, p) => DU.phase === ph && (who === '자신' ? DU.turn === p : who === '상대' ? DU.turn !== p : true); }
  if ((m = cl.match(/^(자신|상대) (메인|배틀) 페이즈 동안$/))) { const who = m[1], b = m[2] === '배틀'; return (src, p) => (b ? DU.phase === 'battle' : duMain()) && ((who === '자신') === (DU.turn === p)); }
  if (/^(?:이 카드[는가]|이 카드를 장착한 몬스터가)\s*(?:몬스터 존|필드(?: 위)?|마법 & 함정 존|필드 존)에 (?:앞면 표시로 )?존재하는 한$/.test(cl)) return () => true;
  if (/^이 카드[는가] 엑스트라 몬스터 존에 존재하는 한$/.test(cl)) return (src) => (duFind(src.id) || {}).z === 'emz';
  if ((m = cl.match(/^이 카드의 링크 앞에 (.*?)몬스터가 존재(하는 한|할 경우|하지 않는 한|하지 않을 경우)$/))) { const pr = duPred(m[1]), neg = /하지/.test(m[2]); return (src) => duLinkTargets(src).some(c => c.face !== 'down' && pr(c)) !== neg; }
  if ((m = cl.match(/^이 카드가 장착 카드를 장착하고 있(을 경우|는 한|지 않을 경우|지 않는 한)$/))) { const neg = /않/.test(m[1]); return (src) => duAll().some(x => duOnField(x.z) && x.c.eq === src.id) !== neg; }
  if (/^이 카드가 장착되어 있(?:을 경우|는 한)$/.test(cl)) return (src) => !!src.eq;
  if ((m = cl.match(/^이 카드에 .*카운터가 (?:(\d+)개 이상 )?(?:놓여|존재)(?:져)? ?있(는 한|을 경우)$/))) { const n = +(m[1] || 1); return (src) => (src.ctr || 0) >= n; }
  if ((m = cl.match(/^이 카드(?:가|에) 엑시즈 소재(?:가|를)? ?(있는|없는|가지고 있는|가지고 있지 않은)? ?(?:한|경우)$/))) { const neg = /없|않/.test(m[1] || ''); return (src) => ((src.mats || []).length > 0) !== neg; }
  if ((m = cl.match(/^자신의 패가 (\d+)장(일|이하일|이상일) 경우$/))) { const n = +m[1], k = m[2]; return (src, p) => { const h = DU.p[p].hand.length; return k === '일' ? h === n : k === '이하일' ? h <= n : h >= n; }; }
  if ((m = cl.match(/^자신(?:의)? LP가 상대보다 (많|적)을 경우$/))) { const more = m[1] === '많'; return (src, p) => more ? DU.p[p].lp > DU.p[duOther(p)].lp : DU.p[p].lp < DU.p[duOther(p)].lp; }
  if ((m = cl.match(/^자신(?:의)? LP가 (\d+) (이하|이상)일 경우$/))) { const n = +m[1], le = m[2] === '이하'; return (src, p) => le ? DU.p[p].lp <= n : DU.p[p].lp >= n; }
  if (/^(?:자신 \/ 상대의 |서로의 )?메인 페이즈 동안$/.test(cl)) return () => duMain();
  if (/^(?:자신 \/ 상대의 |서로의 )?배틀 페이즈 동안$/.test(cl)) return () => DU.phase === 'battle';
  // 전투
  if ((m = cl.match(/^(?:이 카드가 )?(.*?)몬스터(?:와|과) 전투를 실행(?:할 경우|하는 경우|하는 데미지 계산시에만|하는 데미지 스텝 동안)$/)) || (m = cl.match(/^이 카드가 (.*?)(?:몬스터)?(?:에|를)? ?전투를 실행(?:할 경우|하는 데미지 계산시에만)$/))) { const ph = (m[1] || '').replace(/상대|이 카드가/g, ' '), pr = duPred(ph); return (src) => { const b = duBattleOf(src); return !!b && !!b.other && (!pr.n || pr(b.other)); }; }
  if ((m = cl.match(/^(?:이 카드가 )?(.*?)(?:몬스터)?(?:에|를)? ?공격(?:할 경우|하는 경우|하는 데미지 스텝 동안|하는 데미지 계산시에만)$/))) { const ph = (m[1] || '').replace(/상대|이 카드가/g, ' '), pr = duPred(ph); return (src) => { const b = duBattleOf(src); return !!b && b.atk && (!pr.n || (!!b.other && pr(b.other))); }; }
  // 존재 여부
  const exact = /(?:이|가) \d+장 존재/.test(cl);
  const ex = cl.match(/^(.*?)에 (.+?)(?:이|가) (?:(\d+)장(?: 이상)? )?(?:앞면 표시로 )?존재(하는 한|할 경우|하지 않는 한|하지 않을 경우|하고 있는 한)$/) || (() => { const y = cl.match(/^(.+?)(?:이|가) (.*?)에 (?:앞면 표시로 )?존재(하는 한|할 경우|하지 않는 한|하지 않을 경우)$/); return y ? [y[0], y[2], y[1], null, y[3]] : null; })();
  if (ex) {
    const loc = ex[1], ph = ex[2], n = +(ex[3] || 1), neg = /하지/.test(ex[4]);
    if (/뿐|또는|같은|원래|이 턴|세로열|링크 앞|효과로/.test(ph + loc)) return null;
    const zs = [/필드 존/.test(loc) ? 'fz' : null, /몬스터(?: 카드)? 존/.test(loc) ? 'mz' : null, /마법 & 함정(?: 카드)? 존/.test(loc) ? 'st' : null, /필드(?! 존)/.test(loc) ? 'field' : null, /묘지/.test(loc) ? 'gy' : null, /패/.test(loc) ? 'hand' : null, /제외/.test(loc) ? 'ban' : null, /펜듈럼 존/.test(loc) ? 'pz' : null].filter(Boolean);
    if (!zs.length) return null;
    const whose = /자신/.test(loc) && !/상대/.test(loc) ? 'self' : /상대/.test(loc) && !/자신/.test(loc) ? 'opp' : 'both';
    const exSelf = /다른|이 카드 이외/.test(ph), down = /뒷면 표시/.test(ph), eqc = /장착 카드/.test(ph);
    const cat = /토큰/.test(ph) ? 'token' : /몬스터/.test(ph) ? 'mon' : /마법 \/ 함정|마법 · 함정/.test(ph) ? 'st' : /마법/.test(ph) ? 'spell' : /함정/.test(ph) ? 'trap' : 'any';
    const pr = duPred(ph.replace(/다른|이 카드 이외의|뒷면 표시|앞면 표시|장착 카드|지속/g, ' ')), cont = /지속 마법|지속 함정/.test(ph);
    return (src, p) => {
      const ps = whose === 'both' ? [0, 1] : [whose === 'self' ? p : duOther(p)];
      const cnt = duAll().filter(x => {
        const own = duOnField(x.z) ? x.c.ctrl : x.c.own; if (!ps.includes(own) || (exSelf && x.c.id === src.id)) return false;
        const inZ = zs.some(z => z === 'field' ? duOnField(x.z) : z === 'fz' ? x.z === 'fz' : z === 'mz' ? (x.z === 'mz' || x.z === 'emz') : z === 'st' ? x.z === 'st' : z === 'pz' ? (x.z === 'st' && x.c.pz) : x.z === z); if (!inZ) return false;
        if (cat === 'any' && !pr.n && !down && !eqc && !cont) return duOnField(x.z) || !!x.c.kid;   // 「카드가 존재」: 세트된 카드도 센다
        if (duOnField(x.z) && (down ? x.c.face !== 'down' : x.c.face === 'down')) return false;
        if (cat === 'token') return !!x.c.token;
        if (!x.c.kid) return false;
        const row = duRow(x.c.kid) || {}, isM = duOnField(x.z) ? (x.z === 'mz' || x.z === 'emz') : row.ct === 'monster';
        if (cat === 'mon' ? !isM : cat === 'st' ? isM || row.ct === 'monster' : cat === 'spell' ? row.ct !== 'spell' : cat === 'trap' ? row.ct !== 'trap' : false) return false;
        if (eqc && !x.c.eq) return false;
        if (cont && row.prop !== 'continuous') return false;
        return down || pr(x.c);
      }).length;
      return (exact ? cnt === n : cnt >= n) !== neg;
    };
  }
  // 장소가 적히지 않은 「X가 존재하는 한」은 필드로 본다
  const fb = cl.match(/^(.+?)(?:이|가) (?:앞면 표시로 )?존재(하는 한|할 경우|하지 않는 한|하지 않을 경우)$/);
  if (fb && !/에 /.test(fb[1])) return duCondC1(`${/자신/.test(fb[1]) ? '자신 ' : /상대/.test(fb[1]) ? '상대 ' : ''}필드에 ${fb[1].replace(/자신의|상대의/g, '').trim()}가 존재${fb[2]}`);
  return null;
}
function duCondCompile(specs) {
  for (const sp of specs) {
    if (/이 카드를 지속 함정 카드로 취급할 경우/.test(sp.text)) sp.asTrap = true;
    if (sp.type === 'lock' || !sp.manual || sp.acc || sp.after || sp.matGrant || sp.sumGrant || (sp.dyn && !sp.valFn) || /마다|그 경우/.test(sp.text)) continue;
    const cls = sp.text.split(/[,、]\s*/).filter(c => /(경우|하는 한|있는 한|않는 한|인 한|동안|시에만)$/.test(c.trim()) && !/수비 표시 몬스터를 공격했을 경우$/.test(c.trim()));
    // 「싱크로 소환한 이 카드는 …」처럼 조건 절 밖에 적힌 소환 방법 한정
    const how = sp.text.match(/(통상|일반|어드밴스|특수|융합|싱크로|엑시즈|링크|의식|펜듈럼) 소환(?:한|된) 이 카드(?:는|의|가)/);
    if (how && !cls.some(c => c.includes(how[0]))) { cls.push(how[1] + ' 소환한 이 카드가 몬스터 존에 존재하는 한'); }
    if (!cls.length) continue;
    // 「A일 경우, 또는 B일 경우」는 둘 중 하나만 맞으면 된다
    const groups = []; let bad = false;
    for (const c of cls) { const or = /^또는\s*/.test(c.trim()), f = duCondC(c.trim().replace(/^또는\s*/, '')); if (!f) { bad = true; break; } if (or && groups.length) groups[groups.length - 1].push(f); else groups.push([f]); }
    if (bad || groups.filter((g, i) => !/이 카드[는가]\s*(?:몬스터 존|필드(?: 위)?|마법 & 함정 존|필드 존)에/.test(cls[i].trim())).length > 2) continue;
    sp.cfn = (src, p) => groups.every(g => g.some(f => f(src, p))); sp.manual = false; sp.auto = cls.join(', ');
  }
}
// 내성이 그 효과에 해당하는지: 상대의 효과만 / 마법 · 함정 · 몬스터 효과만 / 다른 카드의 효과만
function duPropHit(c, key, src) {
  const l = duProp(c, key); if (!l) return null;
  const hit = l.filter(x => (!x.oppOnly || !src || src.p !== c.ctrl) && (!x.kinds || !x.kinds.length || !src || x.kinds.includes(src.ct)) && !(x.other && src && src.id === c.id));
  return hit.length ? hit : null;
}
const duResCtx = () => { if (!DU || !DU.res) return null; const l = DU.chain[DU.res.i]; return l ? { p: l.p, ct: (duRow(l.kid) || {}).ct, id: l.cid, name: l.name } : null; };

// ---------- 코스트: 무엇을 낼지 직접 고른다 ----------
// 따옴표 안(카드명 · 카드군 이름)은 건드리지 않고 바깥 글자만 바꾼다 — "묘지기" "패왕"처럼 이름에 위치를 뜻하는 글자가 들어간 카드가 있다
const duOutQ = (t, re, to) => String(t).split(/("[^"]*")/).map((seg, i) => i % 2 ? seg : seg.replace(re, to)).join('');
function duObjPred(all) {
  const ph = duOutQ(all, /자신|상대|서로|패|필드(?: 위)?|묘지|제외 상태인?|제외되어 있는|앞면 표시(?:의|로 존재하는)?|뒷면 표시(?:의|로 존재하는)?|세트된|존재하는/g, ' ');
  const bare = all.replace(/"[^"]*"/g, ' '), tests = [];
  if (/마법\s*(?:\/|·)\s*함정/.test(bare)) { if (!/몬스터/.test(bare)) tests.push((c) => { const r = duRow(c.kid) || {}; return r.ct === 'spell' || r.ct === 'trap' || !!c.asSpell; }); }
  else { const sm = bare.match(/(일반|장착|필드|지속|속공|의식)?\s*마법(?: 카드)?/), tm = bare.match(/(일반|지속|카운터)?\s*함정(?: 카드)?/), PR = { '일반': '', '장착': 'equip', '필드': 'field', '지속': 'continuous', '속공': 'quickplay', '의식': 'ritual', '카운터': 'counter' };
    if ((sm || tm) && !/몬스터/.test(bare)) tests.push((c) => { const r = duRow(c.kid) || {}; return !!(sm && r.ct === 'spell' && (!sm[1] || r.prop === PR[sm[1]])) || !!(tm && r.ct === 'trap' && (!tm[1] || r.prop === PR[tm[1]])); }); }
  const pr0 = duPred(ph);
  return tests.length ? Object.assign((c) => pr0(c) && tests.every(t => t(c)), { n: pr0.n + tests.length }) : pr0;
}
function duCostParse(text0) {
  const out = [];
  const text = text0.replace(/게임에서 제외/g, '제외').replace(/묘지(?:에|로) 버리고/g, '버리고').replace(/각각 (\d+장씩)/g, '$1').replace(/(장착 몬스터)(?:와|과) 이 카드를/g, '$1 1장을').replace(/(?:엔드 페이즈까지|다음 (?:자신 |상대 )?스탠바이 페이즈까지|뒷면 표시로|뒷면으로) 제외하고/g, '제외하고').replace(/덱\s*\/\s*엑스트라 덱으로 되돌리고/g, '덱으로 되돌리고').replace(/(\d+장)(?:과|와) 이 카드를/g, '$1을').replace(/((?:패|필드|묘지)(?:\s*\/\s*(?:패|필드|묘지|덱|엑스트라 덱))*)\(앞면 표시\)에서/g, '$1에서 앞면 표시').replace(/묘지에 보내고/g, '묘지로 보내고').replace(/필드 위에 앞면 표시로 존재하는/g, '필드의 앞면 표시의').replace(/덱에 되돌리고/g, '덱으로 되돌리고').replace(/덱 맨 아래로 되돌리고/g, '덱으로 되돌리고').replace(/상대에게 보여주고 패(?: \/ 엑스트라 덱)?(?:으)?로 되돌리고/g, '패로 되돌리고').replace(/^이 카드는[,、]?\s*/, '');
  const ACT = { '릴리스하고': 'release', '버리고': 'discard', '묘지로 보내고': 'send', '제외하고': 'banish', '패로 되돌리고': 'hand', '덱으로 되돌리고': 'deck', '엑스트라 덱으로 되돌리고': 'deck' };
  const AR = '릴리스하고|버리고|묘지로 보내고|제외하고|패로 되돌리고|덱으로 되돌리고|엑스트라 덱으로 되돌리고';
  const mk = (all, n, act, x) => {
    const allZ = all.replace(/"[^"]*"/g, ' ');
    let zs = [/패/.test(allZ) ? 'hand' : null, /필드/.test(allZ) ? 'field' : null, /묘지/.test(allZ) ? 'gy' : null, /제외 상태/.test(allZ) ? 'ban' : null].filter(Boolean);
    if (!zs.length) zs = act === 'discard' ? ['hand'] : ['field'];
    const ph = duOutQ(all, /자신|상대|패|필드(?: 위)?|묘지|제외 상태|제외 상태인|앞면 표시(?:의|로 존재하는)?|뒷면 표시/g, ' ');
    if (/장착 몬스터/.test(all)) x = Object.assign({ eqHost: true }, x || {});
    const bare = all.replace(/"[^"]*"/g, ' '), tests = [];
    if (/마법\s*(?:\/|·)\s*함정/.test(bare)) tests.push((c) => { const r = duRow(c.kid) || {}; return r.ct === 'spell' || r.ct === 'trap'; });
    else { const sm = bare.match(/(일반|장착|필드|지속|속공|의식)?\s*마법(?: 카드)?/), tm = bare.match(/(일반|지속|카운터)?\s*함정(?: 카드)?/), PR = { '일반': '', '장착': 'equip', '필드': 'field', '지속': 'continuous', '속공': 'quickplay', '의식': 'ritual', '카운터': 'counter' };
      if (sm && !/몬스터/.test(bare) || tm && !/몬스터/.test(bare)) tests.push((c) => { const r = duRow(c.kid) || {}; return !!(sm && r.ct === 'spell' && (!sm[1] || r.prop === PR[sm[1]])) || !!(tm && r.ct === 'trap' && (!tm[1] || r.prop === PR[tm[1]])); }); }
    const pr0 = duPred(ph), prd = tests.length ? Object.assign((c) => pr0(c) && tests.every(t => t(c)), { n: pr0.n + tests.length }) : pr0;
    return Object.assign({ kind: 'pick', n, min: n, zs, whose: /상대/.test(allZ) && !/자신/.test(allZ) ? 'opp' : 'self', pred: prd, mon: /몬스터/.test(all) || act === 'release', fd: /뒷면 표시/.test(all), act, text: all.trim() }, x || {});
  };
  let m;
  if ((m = text.match(/엑시즈 소재를 (\d+)개 제거하고/))) out.push({ kind: 'detach', n: +m[1], text: m[0] });
  if ((m = text.match(/(?:놓여 있는 |존재하는 |위의 |필드의 )?([가-힣A-Za-z() ]*?카운터)를 (\d+)개 제거하고/))) out.push({ kind: 'ctr', n: +m[2], whose: /자신 필드/.test(text) ? 'self' : 'both', text: m[0] });
  if ((m = text.match(new RegExp('레벨의 합계가 (\\d+) 이상이 되도록 ([^,、.]*?)(?:를|을) (' + AR + ')')))) { out.push(mk(m[2], 1, ACT[m[3]], { sum: +m[1], max: 12, text: m[0] })); return out; }
  if ((m = text.match(new RegExp('^(.*?)(?:에서|의) ([^,、.]*?)(?:와|과) ([^,、.]*?)(?:를|을) (\\d+)장씩\\s*(' + AR + ')')))) { [m[2], m[3]].forEach(ph => out.push(mk(m[1] + ' ' + ph + (/몬스터/.test(m[3]) ? ' 몬스터' : ''), +m[4], ACT[m[5]], { text: ph + ' ' + m[4] + '장' }))); return out; }
  if ((m = text.match(new RegExp('^(.*?)에서 카드 3종류\\(몬스터 \\/ 마법 \\/ 함정\\)를 (\\d+)장씩\\s*(' + AR + ')')))) { ['monster', 'spell', 'trap'].forEach(ct => out.push(mk(m[1], +m[2], ACT[m[3]], { ct, mon: false, text: { monster: '몬스터', spell: '마법', trap: '함정' }[ct] + ' ' + m[2] + '장' }))); return out; }
  const re = new RegExp('([^,、.]*?)\\s*(\\d+)장(까지| 이상)?(?:을|를)?\\s*((?:자신(?:의)? )?(?:패|필드|묘지|덱|엑스트라 덱)(?:\\s*\\/\\s*(?:패|필드|묘지|덱|엑스트라 덱))*에서 (?:앞면 표시 )?)?(?:주인의 )?(' + AR + ')', 'g');
  while ((m = re.exec(text))) { const k = mk(m[1] + ' ' + (m[4] || ''), +m[2], ACT[m[5]], { text: m[0] }); if (m[3] === '까지') k.min = 1; else if (m[3]) k.n = 99; out.push(k); }
  if (!out.some(k => k.kind === 'pick')) {
    // 장수가 적히지 않은 코스트: 「"바다"를 묘지로 보내고」「~를 전부 제외하고」「~를 임의의 수만큼 릴리스하고」「"A" "B" "C"를 1장씩」
    if ((m = text.match(new RegExp('([^,、.]*?)(?:를|을|(?= 중에서)) (?:중에서 )?(?:(\\d+)장씩\\s*)?((?:자신(?:의)? )?(?:패|필드|묘지)에서 )?(전부 |임의의 (?:수|매수)만큼 )?(?:(?:자신(?:의)? )?(?:패|필드|묘지)에서 )?(' + AR + ')'))) && !/이 카드$/.test(m[1].trim())) {
      const names = [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[0]), act = ACT[m[5]], loc = m[1].replace(/"[^"]*"/g, ' ') + ' ' + (m[3] || '');
      if (m[2] && names.length > 1) names.forEach(nm => out.push(mk(loc.replace(/몬스터|카드/g, ' ') + ' ' + nm, +m[2], act, { text: nm + ' ' + m[2] + '장' })));
      else if (names.length > 1 && !/몬스터|카드/.test(m[1].replace(/"[^"]*"/g, ''))) names.forEach(nm => out.push(mk(loc + ' ' + nm, 1, act, { text: nm + ' 1장' })));
      else { const k = mk(m[1] + ' ' + (m[3] || ''), 1, act, { text: m[0] }); if (/전부/.test(m[4] || '')) { k.all = true; k.n = 99; k.min = 1; } else if (m[4]) { k.n = 99; k.min = 1; } out.push(k); }
    }
  }
  return out;
}
const DU_ACTKO = { release: '릴리스', discard: '버리기', send: '묘지로 보내기', banish: '제외', hand: '패로 되돌리기', deck: '덱으로 되돌리기' };
// 코스트를 차례로 고르게 한 뒤 한꺼번에 지불한다
function duPayCosts(costs, p, self, title, done) {
  const pay = [], taken = [];
  const fail = (msg, i) => duConfirm({ err: [msg], warn: [] }, () => step(i + 1));
  const step = (i) => {
    if (i >= costs.length) { pay.forEach(f => f()); done(); return; }
    const k = costs[i], q = k.whose === 'opp' ? duOther(p) : p;
    if (k.kind === 'detach') {
      const hosts = duMons(p).filter(x => (x.c.mats || []).length);
      if (hosts.reduce((a, x) => a + x.c.mats.length, 0) < k.n) { fail(`${title}: 제거할 엑시즈 소재가 부족합니다 (필요 ${k.n}개).`, i); return; }
      const fromHost = (h) => { const n = Math.min(k.n, h.mats.length), rm = (ids) => { pay.push(() => ids.forEach(mid => { const j = h.mats.findIndex(y => y.id === mid); if (j < 0) return; const mc = h.mats.splice(j, 1)[0]; DU.p[mc.own].gy.push(mc); duLog(`「${duName(h)}」의 엑시즈 소재 「${duName(mc)}」 제거.`); duEv('gy', mc, { fromField: false }); })); step(i + 1); }; if (h.mats.length > n) duMatPick(h, n, '제거할 엑시즈 소재', rm); else rm(h.mats.map(y => y.id)); };
      if (hosts.length === 1) fromHost(hosts[0].c);
      else { DUI.pick = { title: `${title} — 엑시즈 소재를 제거할 몬스터를 고르세요`, max: 1, min: 1, sel: [], ok: (x) => (x.z === 'mz' || x.z === 'emz') && x.c.ctrl === p && (x.c.mats || []).length > 0, done: (ids) => fromHost(duFind(ids[0]).c) }; renderDuel(); }
      return;
    }
    if (k.kind === 'ctr') {
      const okc = (x) => duOnField(x.z) && (x.c.ctr || 0) > 0 && (k.whose === 'both' || x.c.ctrl === p);
      if (duAll().filter(okc).reduce((a, x) => a + x.c.ctr, 0) < k.n) { fail(`${title}: 제거할 카운터가 부족합니다 (필요 ${k.n}개).`, i); return; }
      let left = k.n; const plan = new Map();
      const ask = () => {
        if (left <= 0) { pay.push(() => plan.forEach((n, id) => { const y = duFind(id); if (y) { y.c.ctr = Math.max(0, (y.c.ctr || 0) - n); duLog(`「${duName(y.c)}」의 카운터 ${n}개 제거.`); } })); step(i + 1); return; }
        DUI.pick = { title: `${title} — 카운터를 제거할 카드를 고르세요 (남은 수 ${left}개)`, max: 1, min: 1, sel: [], ok: (x) => okc(x) && (x.c.ctr - (plan.get(x.c.id) || 0)) > 0, done: (ids) => { const y = duFind(ids[0]), can = y.c.ctr - (plan.get(y.c.id) || 0), n = Math.min(can, left); plan.set(y.c.id, (plan.get(y.c.id) || 0) + n); left -= n; ask(); } }; renderDuel();
      };
      ask(); return;
    }
    const ok = (x) => x.c.id !== self.id && !taken.includes(x.c.id) && (x.c.kid || x.c.token) && (duOnField(x.z) ? x.c.ctrl : x.c.own) === q
      && k.zs.some(z => z === 'field' ? duOnField(x.z) : x.z === z) && (!k.mon || (duOnField(x.z) ? (x.z === 'mz' || x.z === 'emz') : duIsMon(x.c)))
      && (k.fd ? duOnField(x.z) && x.c.face === 'down' : (!k.ct || (duRow(x.c.kid) || {}).ct === k.ct) && k.pred(x.c));
    const have = duAll().filter(ok).length;
    if (have < k.min) { fail(`${title}: 「${k.text}」에 쓸 카드가 부족합니다 (필요 ${k.min}장, 가능 ${have}장).`, i); return; }
    const open = () => {
      DUI.pick = { title: `${title} — ${DU_ACTKO[k.act]}할 카드${k.sum ? ` (레벨 합계 ${k.sum} 이상)` : k.min === (k.max || k.n) ? ` ${k.n}장` : ` 1 ~ ${k.max || k.n}장`}을 고르세요: ${k.text}`, max: k.max || k.n, min: k.min, sel: [], many: true, ok, piles: k.zs.filter(z => z === 'gy' || z === 'ban'),
        done: (ids) => {
          if (k.sum) { const sum = ids.reduce((a, id) => a + duLv(duFind(id).c), 0); if (sum < k.sum) { duMsg('err', `레벨 합계가 ${sum}입니다. ${k.sum} 이상이 되도록 다시 고르세요.`); open(); return; } }
          taken.push(...ids); pay.push(() => ids.forEach(id => duSend(id, k.act, { by: p }))); step(i + 1);
        } };
      renderDuel();
    };
    open();
  };
  step(0);
}

// ---------- 체인 블록을 만들지 않는 그 밖의 효과: 시점을 읽어 안내하고, 텍스트대로 처리한다 ----------
// 문장에서 「언제」를 읽는다. 못 읽으면 null (시점이 없는 규칙 문장)
function duWhen(s) {
  let m;
  const src = /묘지에 존재하는 한|묘지의 이 카드|묘지에 존재할 경우/.test(s) ? 'gy' : 'field';
  if (/이 카드를 공격한 (?:[^.,、]*?)몬스터|이 카드가 (?:[^.,、]*?)공격(?:받|당)|이 카드가 공격 대상(?:이|으로)|이 카드(?:가|를)[^.,、]*?공격 대상으로 (?:선택|지정)|이 카드에 (?:대한 )?공격/.test(s)) return { ev: 'battle', role: 'attacked', src };
  if (/이 카드가 전투(?:에 의해서?|로) (?:[^.,、]*?)파괴(?:되어|되었을|된|될|되고)|이 카드가 전투에서 파괴/.test(s)) return { ev: 'battle', role: 'died', src: 'any' };
  if (/이 카드(?:가|와)(?: 상대 몬스터를| 몬스터를|의 전투에 의해서?|와의 전투(?:에 의해서?|로))?[^.,、]*?전투(?:에 의해서?|로) (?:[^.,、]*?)파괴(?:한|했을|하여|하고|해)|이 카드와의 전투(?:에 의해서?|로) 파괴|이 카드가 전투로 (?:상대 )?몬스터를 파괴|이 카드가 (?:상대 )?몬스터를 전투로 파괴/.test(s)) return { ev: 'battle', role: 'killer', src };
  if (/이 카드가 (?:상대(?: 플레이어)?에게 )?(?:전투 )?데미지를 (?:주었을|준|줬을)|이 카드(?:가|의) (?:직접 )?공격(?:으로|에 의해서?) [^.,、]*?데미지를 (?:주었을|준)|상대(?: 플레이어)?에게 전투 데미지를 (?:주었을|준)/.test(s)) return { ev: 'battle', role: 'dealt', src };
  if (/이 카드의 전투(?:로|에 의해서?) [^.,、]*?데미지를 받았을|자신이 전투 데미지를 받았을/.test(s)) return { ev: 'battle', role: 'took', src };
  if (/이 카드가 (?:[^.,、]*?)(?:공격했을|공격한|공격할|공격하여|공격을 실행|공격하는) (?:경우|때|데미지)|이 카드(?:가|의) (?:[^.,、]*?)공격(?:으로|에 의해서?)|이 카드가 (?:[^.,、]*?)(?:직접 )?공격(?:에 성공|했을)/.test(s)) return { ev: 'battle', role: 'attacker', src };
  if (/이 카드(?:가|와) (?:[^.,、]*?)전투를 (?:실행|했을|한)|데미지 계산 (?:후|시)|데미지 스텝 종료시|이 카드와 전투(?:를 실행)?한/.test(s)) return { ev: 'battle', role: 'any', src };
  if ((m = s.match(/이 카드(?:가|는)[^.]*?(파괴되었을|파괴되어|파괴된|묘지로 보내졌을|묘지로 보내진|필드에서 벗어났을|필드에서 벗어난|제외되었을|제외된|패로 되돌아갔을|릴리스되었을|릴리스된|제물로 바쳐졌을)/))) return { ev: 'leave', how: /파괴/.test(m[1]) ? 'destroy' : /릴리스|제물/.test(m[1]) ? 'release' : /제외/.test(m[1]) ? 'banish' : /패로/.test(m[1]) ? 'hand' : /묘지/.test(m[1]) ? 'gy' : 'any', src: 'self' };
  if (/이 카드(?:가|를)[^.]*?(?:일반 소환|반전 소환|특수 소환|어드밴스 소환|소환|리버스)(?:에 성공)?(?:했을|되었을|한|된) (?:때|경우|턴)|이 카드가 리버스(?:했을|되었을)/.test(s)) return { ev: 'summon', self: true, flip: /리버스|반전 소환/.test(s), src };
  if (/(?:상대가|자신이|플레이어가|몬스터가|상대 몬스터가|자신 또는 상대가)[^.]*?소환(?:에 성공)?(?:했을|되었을|할|될) (?:때|경우)|몬스터가 [^.]*?소환(?:에 성공)?(?:했을|되었을) 때/.test(s)) return { ev: 'summon', self: false, src };
  if (/공격 선언(?:시|을? ?했을 때|할 때|을 실행할 때|한 때)|공격 선언했을/.test(s)) return { ev: 'attack', src };
  if (/발동(?:했을|되었을|할|될) (?:때|경우)|발동했을 때/.test(s)) return { ev: 'act', src };
  if (/배틀 페이즈 종료시/.test(s)) return { ev: 'phase', ph: 'bpEnd', who: 'both', src };
  if ((m = s.match(/(자신|상대|서로|양쪽 플레이어)?(?:의)?\s*(?:턴의 )?(드로우|스[탠텐]바이|메인|배틀|엔드) 페이즈/))) return { ev: 'phase', ph: { '드로우': 'draw', '스탠바이': 'standby', '스텐바이': 'standby', '메인': 'main1', '배틀': 'battle', '엔드': 'end' }[m[2]], who: m[1] === '자신' ? 'self' : m[1] === '상대' ? 'opp' : 'both', src };
  if (/턴 종료시|(?:자신|상대)(?:의)? 턴(?:의)? 종료시|매 턴|턴마다/.test(s)) return { ev: 'phase', ph: 'end', who: /자신(?:의)? 턴/.test(s) ? 'self' : /상대(?:의)? 턴/.test(s) ? 'opp' : 'both', src };
  return null;
}
// 일어난 일에 맞는 문장을 찾아 「처리할 효과」에 올린다
function duRuleEv(ev) {
  if (!DU) return;
  DUI.rules = DUI.rules || [];
  const push = (c, r, tg) => { if (!DUI.rules.some(x => x.cid === c.id && x.text === r.text)) DUI.rules.push({ cid: c.id, kid: c.kid, text: r.text, label: r.label, tg: tg || [], p: c.ctrl != null ? c.ctrl : c.own }); };
  const scan = (c, z, self) => {
    if (!c || !c.kid || c.neg) return;
    const onF = duOnField(z), p = onF ? c.ctrl : c.own;
    for (const r of duMisc(c)) {
      const w = r.when; if (r.kind !== 'timed' || !w || w.ev !== ev.ev) continue;
      if (!self && (w.src === 'gy' ? z !== 'gy' : !(onF && c.face !== 'down'))) continue;
      if (ev.ev === 'phase') { if (w.ph !== ev.ph && !(w.ph === 'main1' && ev.ph === 'main2')) continue; if (w.who === 'self' ? DU.turn !== p : w.who === 'opp' ? DU.turn === p : false) continue; push(c, r); }
      else if (ev.ev === 'battle') {
        const isA = ev.a === c.id, isD = ev.d === c.id; if (!isA && !isD) continue;
        const other = isA ? ev.d : ev.a, died = ev.dead.includes(c.id), otherDied = other != null && ev.dead.includes(other);
        if (w.role === 'attacked' && !isD) continue; if (w.role === 'attacker' && !isA) continue;
        if (w.role === 'died' && !died) continue; if (w.role === 'killer' && !otherDied) continue;
        if (w.role === 'dealt' && !(ev.dmg[duOther(p)] > 0)) continue; if (w.role === 'took' && !(ev.dmg[p] > 0)) continue;
        if (w.role !== 'died' && died && !/파괴되었|파괴되어|묘지로/.test(r.text) && w.role !== 'killer' && w.role !== 'dealt') continue;
        push(c, r, other != null ? [other] : []);
      }
      else if (ev.ev === 'attack') { const mine = ev.a === c.id || ev.d === c.id; if (/이 카드/.test(r.text.split(/공격 선언/)[0]) && !mine) continue; push(c, r, [ev.a === c.id ? ev.d : ev.a].filter(x => x != null)); }
      else if (ev.ev === 'summon') { if (w.self ? ev.cid !== c.id : ev.cid === c.id) continue; if (w.self && w.flip && !ev.flip && !/소환/.test(r.text.replace(/반전 소환/g, ''))) continue; push(c, r, w.self ? [] : [ev.cid]); }
      else if (ev.ev === 'leave') { if (ev.cid !== c.id) continue; if (w.how !== 'any' && w.how !== ev.how && !(w.how === 'gy' && ['destroy', 'gy', 'release', 'discard'].includes(ev.how))) continue; push(c, r); }
      else if (ev.ev === 'act') { if (ev.cid === c.id && !/이 카드/.test(r.text)) continue; push(c, r, [ev.cid]); }
    }
  };
  for (const x of duAll()) scan(x.c, x.z, false);
  if (ev.ev === 'leave' && ev.card) scan(ev.card, 'gone', true);
  if (ev.ev === 'battle') ev.dead.forEach(id => { const f = duFind(id); if (f && !duOnField(f.z)) scan(f.c, 'gone', true); });
}
// 문장 하나를 체인 처리 화면으로 넘겨 텍스트대로 처리한다 (처리 제안 · 고르기 · 수동 처리를 그대로 쓴다)
function duRuleRun(cid, text, tg, label) {
  if (DU.chain.length || DU.res) { duMsg('err', '체인 처리가 끝난 뒤에 처리하세요.'); duAfter(false); return; }
  const f = duFind(cid); if (!f) { duMsg('err', '그 카드를 찾을 수 없습니다.'); duAfter(false); return; }
  duSnap();
  const c = f.c, p = duOnField(f.z) ? c.ctrl : c.own;
  DU.chain = [{ uid: DU.seq++, cid, kid: c.kid, p, eff: -1, synth: text, isAct: false, tg: (tg || []).filter(id => !!duFind(id)), costB: [], costK: [], zone: 'field', label: label || '체인 블록을 만들지 않는 효과', name: duName(c) }];
  DU.res = { i: 0, st: [{ s: 'ok', notes: ['체인 블록을 만들지 않는 효과입니다. 텍스트대로 처리하세요. 읽어낸 처리는 아래에 버튼으로 나옵니다.'], moves: [] }], done: {} };
  DUI.steps = null; DUI.rules = (DUI.rules || []).filter(x => !(x.cid === cid && x.text === text));
  duLog(`「${duName(c)}」의 효과 처리: ${text}`);
  duAfter(false);
}
// 「~할 수 없다」가 적힌 카드로 그 행동을 하려 할 때 알린다
function duRuleWarn(c, act) {
  if (!c || !c.kid || c.neg) return [];
  const re = { attack: /공격/, pos: /표시 형식/, release: /릴리스|제물/, mat: /소재/, act: /발동/, set: /세트/, ctrl: /컨트롤/ }[act];
  return duMisc(c).filter(r => r.kind === 'forbid' && re.test(r.text.split(/할 수 없/)[0].slice(-30) + r.text.slice(r.text.search(/할 수 없/) - 12))).map(r => `「${duName(c)}」의 효과를 확인하세요: ${r.text}`);
}

// ---------- 그 밖의 지속 효과 (수치 · 내성 · 행동 제한이 아닌 것) ----------
// 필드에 1장 제한, 공격에 관한 규칙, 대신 파괴, 유지 조건 · 유지 비용, 추가 일반 소환, 카운터 누적, 취급 변경 등
const DU_NOISE = /^【|무효화되지 않는다|1턴에 1번밖에 (?:사용|적용|발동)할 수 없다|1턴에 1번만|^이 카드명의|^"[^"]+"의 (?:몬스터 )?효과는|발동시의 효과 처리로서|^이 효과는|^그 후|^또는, 어느 쪽도|이하의 효과를 (?:얻는다|적용)/;
function duMiscParse(s, e, misc) {
  let m;
  const add = (kind, x) => misc.push(Object.assign({ kind, text: s, label: e.label }, x || {}));
  if ((m = s.match(/^("[^"]+"(?: 몬스터)?)(?:은|는) (자신 )?필드(?: 위)?에 (\d+)장밖에 앞면 표시로 존재할 수 없다/))) return add('limit', { ph: /몬스터$/.test(m[1]) ? m[1] : m[1], arch: /몬스터$/.test(m[1]), own: !!m[2], n: +m[3] });
  if (/(?:필드 \/ 묘지|묘지 또는 필드(?: 위)?)에 (?:앞면 표시로 )?존재(?:하는 한|할 경우), 일반 몬스터로 취급한다/.test(s)) return add('asNormal');
  if ((m = s.match(/이 카드의 속성은 "([^"]+)"(?:으)?로도 취급한다/))) return add('attrAlso', { attr: m[1].replace(/ 속성$/, '') });
  if (/이 카드는 앞면 수비 표시 그대로 공격할 수 있다/.test(s)) return add('defAtk');
  if (/그 경우, 이 카드는 수비력을 공격력으로 취급하고 데미지 계산을 실행한다/.test(s)) return add('defAsAtk');
  if ((m = s.match(/이 카드는 (?:특수 소환된 )?상대 몬스터 전부에 (\d+)회씩 공격할 수 있다/))) return add('allAtk', { n: +m[1], ssOnly: /특수 소환된/.test(s) });
  if ((m = s.match(/^(.+?)(?:를|을) (?:어드밴스|제물) 소환할 경우, 이 (?:카드|몬스터)(?:는| \d+장으로) (\d+)장 ?만큼의 (?:릴리스|제물)로 할 수 있다/))) return add('dblTrib', { ph: m[1], n: +m[2] });
  if (/싱크로 소재로 할 경우, 이 카드를 튜너 이외의 몬스터로서? 취급할 수 있다/.test(s)) return add('nonTuner', { ph: (s.match(/이 카드를 (.+?)의 싱크로 소재로 할 경우/) || [])[1] || '' });
  if (/이 카드는 공격 가능한 경우에는 공격해야 한다/.test(s)) return add('mustAtk');
  if ((m = s.match(/필드의 앞면 표시 몬스터는 (빛|어둠|땅|물|화염|바람) 속성이 된다/))) return add('attrAll', { attr: m[1] });
  if (/이 카드가 일반 소환에 성공했을 때, 함정 카드를 발동할 수 없다/.test(s)) return add('nsNoTrap');
  if ((m = s.match(/다른 한쪽 자신의 펜듈럼 존에 (.+?) 카드가 존재하지 않을 경우, 이 카드의 펜듈럼 스케일은 (\d+) ?[이가] 된다/))) return add('pscale', { ph: m[1], n: +m[2] });
  if (/이 카드는 마법 카드로 취급하고 패에서 마법 & 함정 존에 세트할 수 있다/.test(s)) return add('setAsSpell');
  if ((m = s.match(/(?:이 카드가 몬스터 존에 존재하는 한, )?자신이 받는 효과 데미지는 0 ?이 된다/))) return add('noEffDmg');
  if ((m = s.match(/이 카드는 ((?:일반 소환|반전 소환|특수 소환|소환)(?:\s*\/\s*(?:일반 소환|반전 소환|특수 소환))*)한 턴에는 공격할 수 없다/))) return add('noAtkSumTurn', { ns: /일반 소환|^소환/.test(m[1]), flip: /반전 소환|^소환/.test(m[1]), ss: /특수 소환/.test(m[1]) });
  if (/이 카드는 직접 공격할 수 없다/.test(s)) return add('noDirect');
  if (/이 카드는 공격했을 경우, 배틀 페이즈 종료시에 수비 표시가 된다/.test(s)) return add('toDef');
  if (/이 카드는 공격했을 경우, 데미지 스텝 종료시에 수비 표시가 된다/.test(s)) return add('toDefNow');
  if (/앞면 표시의 이 카드가 몬스터 존에서 파괴되었을 경우, 묘지로 보내지 않으며 지속 마법 카드로 취급하고 자신의 마법 & 함정 존에 앞면 표시로 놓을 수 있다/.test(s)) return add('crystal');
  if ((m = s.match(/이 카드의 공격 선언 시기에, 자신은 (\d+) LP를 지불해야 한다/))) return add('atkCost', { n: +m[1] });
  if (/그 직접 공격으로 상대에게 주는 전투 데미지는 절반이 된다/.test(s)) return add('directHalf');
  if (/이 카드의 전투로 발생하는 상대에게로의 전투 데미지는 0 ?이 된다/.test(s)) return add('noDmgOpp');
  if ((m = s.match(/이 카드가 (공격할|전투를 실행할) 경우, 상대는 데미지 스텝 종료시까지 (.+?)(?:를|을) 발동할 수 없다/))) return add('btlLock', { atk: m[1] === '공격할', what: m[2] });
  if ((m = s.match(/이 카드가 (전투|효과|전투 \/ 효과|전투 또는 효과)?(?:로 )?파괴될 경우, 대신에 이 카드의 엑시즈 소재를 (\d+)개 제거할 수 있다/))) return add('replMat', { battle: !m[1] || /전투/.test(m[1]), effect: !m[1] || /효과/.test(m[1]), n: +m[2] });
  if ((m = s.match(/장착 몬스터가 (전투|효과|전투 \/ 효과|전투 또는 효과|전투 및 효과)(?:에 의해서?|로) 파괴될 경우(?:는|에)?,? 대신에 이 카드를 파괴(?:한다|할 수 있다)/))) return add('replEquip', { battle: /전투/.test(m[1]), effect: /효과/.test(m[1]) });
  if ((m = s.match(/이 카드가 (전투|효과|전투 \/ 효과)로 파괴될 경우, 대신에 이 카드의 효과로 장착한 몬스터를 파괴한다/))) return add('replWorn', { battle: /전투/.test(m[1]), effect: /효과/.test(m[1]) });
  if ((m = s.match(/^(.+(?:경우|때))에 이 (?:카드|몬스터)는 (파괴된다|묘지로 보내진다)/)) && !/파괴될 때|벗어났을 때/.test(m[1])) { const cl = m[1].replace(/존재할 때$/, '존재할 경우').replace(/존재하지 않을 때$/, '존재하지 않을 경우'), fn = duCondC(cl); return add(fn ? 'selfDie' : 'other', { fn, how: /파괴/.test(m[2]) ? 'destroy' : 'send', cl }); }
  if (/^그 몬스터가 필드에서 벗어났을 때에 이 카드는 파괴된다/.test(s)) return add('tgtGone');
  if (/이 카드가 필드에서 벗어났을 때에 (?:장착 몬스터|그 몬스터)는 파괴된다/.test(s)) return add('hostDies');
  if (/앞면 표시의 이 카드는 필드에서 벗어났을 경우에 제외된다|이 카드는 필드에서 벗어났을 경우에 제외된다/.test(s)) return add('banLeave');
  if ((m = s.match(/자신은 통상 소환 외에도 (\d+)번만, 자신 메인 페이즈에 (.+?) (\d+)장을 일반 소환할 수 있다/))) return add('extraNS', { ph: m[2] });
  if ((m = s.match(/이 카드의 컨트롤러는 자신의 스[탠텐]바이 페이즈마다 (\d+) (?:LP|라이프 포인트)를 지불한다/))) return add('upkeep', { n: +m[1] });
  if ((m = s.match(/(.+?)(?:할 )?때마다[,、]?\s*(?:이 카드에 )?(.+?카운터)를 (\d+)개 (?:놓는다|얹는다)/))) { const w = m[1]; const ev = /마법 카드를 발동|마법 \/ 함정 카드를 발동|함정 카드를 발동|효과를 발동|카드를 발동/.test(w) ? 'act' : /리버스/.test(w) ? 'flip' : /공격 선언/.test(w) ? 'attack' : /소환/.test(w) ? 'summon' : null; return add(ev ? 'ctrAcc' : 'other', { ev, who: /자신 또는 상대|자신이나 상대|서로/.test(w) || !/자신|상대/.test(w) ? 'both' : /상대/.test(w) ? 'opp' : 'self', ct: /마법 \/ 함정/.test(w) ? 'st' : /마법 카드/.test(w) ? 'spell' : /함정 카드/.test(w) ? 'trap' : /몬스터의 효과/.test(w) ? 'monster' : 'any', n: +m[3], cname: m[2] }); }
  if (/이 카드는 릴리스할 수 없다/.test(s)) return add('noRelease');
  if ((m = s.match(/(상대|자신|서로|양쪽의? 플레이어)(?:는|의)?\s*패를 (?:전부 )?계속해서 공개/))) return add('reveal', { who: m[1] === '상대' ? 'opp' : m[1] === '자신' ? 'self' : 'both' });
  if ((m = s.match(/(상대|자신|서로|양쪽 플레이어)(?:는|의)?\s*패를 (?:전부 )?공개(?:한 채로|한 상태로|하고) (?:듀얼|플레이)/))) return add('reveal', { who: m[1] === '상대' ? 'opp' : m[1] === '자신' ? 'self' : 'both' });
  if ((m = s.match(/^(?:이 카드가 (자신의? )?(필드(?: 위)?|묘지|몬스터 존)에 (앞면 (공격|수비)? ?표시로 )?존재하는 한,\s*)?(자신|상대)?(?:의)?\s*(스[탠텐]바이|엔드) 페이즈마다,?\s*(자신은|컨트롤러에게|컨트롤러는|상대에게|상대는|이 카드의 컨트롤러는)?\s*(\d+)\s*(?:포인트의?\s*|라이프 포인트를?\s*|LP를?\s*)*(회복한다|데미지를 준다|데미지를 받는다)/))) return add('phaseLP', { zone: m[2] === '묘지' ? 'gy' : 'field', pos: m[4] === '공격' ? 'atk' : m[4] === '수비' ? 'def' : null, turn: m[5] === '상대' ? 'opp' : 'self', ph: m[6] === '엔드' ? 'end' : 'standby', tgt: /상대/.test(m[7] || '') ? 'opp' : 'self', n: +m[8], heal: /회복/.test(m[9]) });
  if ((m = s.match(/^(?:또한, )?(.*?)(?:이|가|은|는|만) ((?:전투|상대의 효과|카드의 효과|효과)(?:\s*(?:\/|또는|및)\s*(?:상대의 |카드의 )?(?:전투|효과))?)?(?:에 의해서?|로)? ?파괴될 경우(?:는|에)?,?\s*(?:그 )?대신에 (.+?)(\s?수 있다|한다)\.?$/)) && !/드로우|공격을 하는/.test(s)) return add('repl', { subj: m[1].trim(), battle: !m[2] || /전투/.test(m[2]), effect: !m[2] || /효과/.test(m[2]), oppOnly: /상대의 효과/.test(m[2] || ''), what: m[3].trim(), optional: /수 있다/.test(m[4]) });
  if (DU_NOISE.test(s)) return;
  add('other');
}
// 「~만큼 올린다」: 다른 카드의 수치만큼 변하는 지속 효과
function duAmountSpec(s, e, specs) {
  const m = s.match(/^(?:이 카드가 몬스터 존에 존재하는 한, )?(이 카드|장착 몬스터)의 (공격력\s*\/\s*수비력|공격력|수비력)은,?\s*(.+?)만큼 올린다/); if (!m) return false;
  const src = m[3], ks = /\//.test(m[2]) ? ['atk', 'def'] : [m[2] === '수비력' ? 'def' : 'atk'];
  let fn = null;
  if (/이 카드의 효과로 장착한 몬스터의 (원래 )?(공격력|각각의 수치)/.test(src)) fn = (c, s2, p, k) => duAll().filter(x => duOnField(x.z) && x.c.eq === s2.id && x.c.kid && (duRow(x.c.kid) || {}).ct === 'monster').reduce((a, x) => a + duBase(x.c, /각각/.test(src) ? k : 'atk'), 0);
  else if (/이 카드의 링크 앞의 (.*?)몬스터의 (원래 )?공격력/.test(src)) { const pr = duPred((src.match(/링크 앞의 (.*?)몬스터/) || [])[1] || ''); fn = (c, s2) => duLinkTargets(s2).filter(y => y.face !== 'down' && pr(y)).reduce((a, y) => a + duBase(y, 'atk'), 0); }
  else if (/이 카드가 엑시즈 소재로 하고 있는 (.*?)몬스터 각각의 수치/.test(src)) { const pr = duPred((src.match(/소재로 하고 있는 (.*?)몬스터/) || [])[1] + '몬스터'); fn = (c, s2, p, k) => (s2.mats || []).filter(y => y.kid && pr(y)).reduce((a, y) => a + duBase(y, k), 0); }
  else if (/장착 몬스터의 원래 (공격력|수비력)/.test(src)) { const k2 = /수비력/.test(src) ? 'def' : 'atk'; fn = (c) => duBase(c, k2); }
  if (!fn) return false;
  ks.forEach(k => specs.push({ type: 'stat', op: 'add', ks: [k], sign: 1, n: 0, scope: m[1] === '이 카드' ? 'self' : 'equip', whose: 'both', manual: false, auto: '다른 카드의 수치만큼', valFn: (c, s2, p) => fn(c, s2, p, k), text: s, label: e.label }));
  return true;
}
const duMisc = (c) => { if (!c || !c.kid) return []; duContSpecs(c); const h = duContCache.get(c.kid); return (h && h.misc) || []; };
const duMiscHas = (c, kind) => { if (!c || !c.kid || c.neg) return null; const l = duMisc(c).filter(x => x.kind === kind); return l.length ? l : null; };
// 종류 · 속성의 취급 (「필드 / 묘지에 존재하는 한 일반 몬스터로 취급한다」)
function duTypes(c) {
  const t = (c && c.kid && (duRow(c.kid) || {}).types) || [];
  if (c && duTypes.nt && duTypes.nt === c.id) return t.filter(y => y !== '튜너');
  if (!c || !c.kid || !DU || !/일반 몬스터로 취급한다/.test((duRow(c.kid) || {}).text || '')) return t;
  if (duTypes.nt && duTypes.nt === c.id) return t.filter(y => y !== '튜너');
  if (duTypes.busy) return t;
  duTypes.busy = true; let has; try { has = duMiscHas(c, 'asNormal'); } finally { duTypes.busy = false; }
  if (!has) return t;
  const f = duFind(c.id); if (!f || !((duOnField(f.z) && c.face !== 'down' && !c.reSum) || f.z === 'gy')) return t;
  return t.filter(y => y !== '효과').concat(t.includes('일반') ? [] : ['일반']);
}
const duAttrs = (c) => { if (DU && !duAttrs.busy) { duAttrs.busy = true; try { const fx = duFind(c.id); if (fx && (fx.z === 'mz' || fx.z === 'emz') && c.face !== 'down') { const o = duAll().map(y => duOnField(y.z) && y.c.face !== 'down' && (y.z === 'mz' || y.z === 'emz') ? duMiscHas(y.c, 'attrAll') : null).find(Boolean); if (o) return [o[0].attr]; } } finally { duAttrs.busy = false; } } const a = [(duRow(c.kid) || {}).attr]; if (/속성은 "[^"]+"(?:으)?로도 취급한다/.test((duRow(c.kid) || {}).text || '')) (duMiscHas(c, 'attrAlso') || []).forEach(x => { const f = duFind(c.id); if (f && (f.z === 'mz' || f.z === 'emz')) a.push(x.attr); }); return a; };
// 필드에 N장밖에 존재할 수 없는 카드
function duLimitCheck(c, p) {
  const out = [];
  for (const L of duMisc(c).filter(x => x.kind === 'limit')) {
    const pr = duPred(L.ph);
    const n = duAll().filter(x => duOnField(x.z) && x.c.face !== 'down' && x.c.id !== c.id && x.c.kid && (!L.own || x.c.ctrl === p) && pr(x.c)).length;
    if (n >= L.n) out.push(`${L.ph.replace(/"/g, '「').replace(/「([^「]*)「/g, '「$1」')}은(는) ${L.own ? '자신 ' : ''}필드에 ${L.n}장밖에 앞면 표시로 존재할 수 없습니다 (이미 ${n}장).`);
  }
  return out;
}
// 추가 일반 소환 권리
function duExtraNS(c, p, use) {
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.ctrl !== p || x.c.face === 'down' || x.c.neg || !x.c.kid) continue;
    for (const E of duMisc(x.c).filter(y => y.kind === 'extraNS')) { const key = 'XN:' + x.c.id; if (DU.used[key] || !duPred(E.ph)(c)) continue; if (use) { DU.used[key] = true; duLog(`「${duName(x.c)}」의 효과로 추가 일반 소환.`); } return x.c; }
  }
  return null;
}
// 파괴를 대신하는 효과. 대신할 수 있으면 물어보고(필수인 것은 바로) 처리한 뒤 next(파괴되었는지)
function duDestroy(id, by, kind, next) {
  const f = duFind(id); if (!f) { next && next(false); return; }
  const c = f.c, fin = (dead) => {
    if (dead && (f.z === 'mz' || f.z === 'emz') && c.face !== 'down' && duMiscHas(c, 'crystal') && duFree(c.own, 'st') >= 0) {
      DUI.modal = { type: 'choice', title: `「${duName(c)}」이(가) 파괴되었습니다. 묘지로 보내지 않고 지속 마법 카드로 놓을까요?`, opts: [['y', '마법 & 함정 존에 지속 마법 카드로 놓는다'], ['n', '묘지로 보낸다']], done: (v) => {
        if (v === 'y') { const nm = duName(c), p0 = c.own; duZoneAsk(c, p0, 'st', (zn) => { duEv('destroy', c, { fromField: true, battle: kind === 'battle', by: by != null ? duCtrl(by) : undefined }); duRemove(id); for (const k of Object.keys(c)) if (!['id', 'kid', 'own'].includes(k)) delete c[k]; Object.assign(c, { ctrl: p0, face: 'up', pos: 'atk', asSpell: true, turn: DU.turnNo }); DU.p[p0].st[zn && !DU.p[p0].st[zn.i] ? zn.i : duFree(p0, 'st')] = c; duLog(`「${nm}」: 파괴되어, 묘지로 가지 않고 지속 마법 카드로 놓였습니다.`); next ? next(true) : renderDuel(); }); return; }
        duSend(id, 'destroy', { battle: kind === 'battle', by });
        next && next(true);
      } };
      renderDuel(); return;
    }
    if (dead) duSend(id, 'destroy', { battle: kind === 'battle', by }); next && next(dead);
  };
  if (!duOnField(f.z) || c.face === 'down') { fin(true); return; }
  const fits = (r) => kind === 'battle' ? r.battle : r.effect;
  const eqs = duAll().filter(x => duOnField(x.z) && x.c.eq === c.id && x.c.face !== 'down');
  const re = eqs.find(x => (duMiscHas(x.c, 'replEquip') || []).some(fits));
  if (re) { duLog(`「${duName(c)}」이(가) 파괴되는 대신 장착된 「${duName(re.c)}」을(를) 파괴합니다.`); duMsg('info', `「${duName(re.c)}」의 효과: 장착 몬스터 대신 이 카드를 파괴합니다.`); duSend(re.c.id, 'destroy', { by }); next && next(false); return; }
  if ((duMiscHas(c, 'replWorn') || []).some(fits)) { const worn = eqs.find(x => (duRow(x.c.kid) || {}).ct === 'monster'); if (worn) { duLog(`「${duName(c)}」이(가) 파괴되는 대신 장착한 「${duName(worn.c)}」을(를) 파괴합니다.`); duSend(worn.c.id, 'destroy', { by }); next && next(false); return; } }
  // 「~가 파괴될 경우, 대신에 …」: 쓸 수 있는 것을 모아 고르게 한다
  const cands = [];
  for (const y of duAll()) {
    if (!y.c.kid || y.c.neg || (duOnField(y.z) && y.c.face === 'down')) continue;
    const zy = duOnField(y.z) ? 'field' : y.z, yp = duOnField(y.z) ? y.c.ctrl : y.c.own;
    for (const r of duMisc(y.c)) {
      if (r.kind !== 'repl' || !fits(r) || (r.oppOnly && kind === 'effect' && by === c.ctrl)) continue;
      const need = /묘지의 이 카드/.test(r.what) ? 'gy' : /패의 이 카드/.test(r.what) ? 'hand' : 'field'; if (zy !== need) continue;
      const sj = r.subj;
      const hit = /^(?:필드(?: 위)?의 |앞면 표시의 |필드 위에 앞면 표시로 존재하는 )?이 카드$/.test(sj) ? y.c.id === c.id
        : /장착 몬스터/.test(sj) ? y.c.eq === c.id
        : /(자신|상대)? ?필드/.test(sj) || /몬스터|카드/.test(sj) ? ((/상대 필드/.test(sj) ? c.ctrl !== yp : c.ctrl === yp) && !(/이 카드 이외/.test(sj) && y.c.id === c.id) && (!/몬스터/.test(sj) || f.z === 'mz' || f.z === 'emz') && duPred(sj.replace(/이 카드 이외의|자신|상대|필드(?: 위)?|앞면 표시(?:의|로 존재하는)?|\d+장만?/g, ' '))(c)) : false;
      if (hit) cands.push({ y, r });
    }
  }
  if (cands.length) {
    const doRepl = (k) => {
      const { y, r } = cands[k], w = r.what, src = y.c, q = duOnField(y.z) ? src.ctrl : src.own; let mm;
      duLog(`「${duName(c)}」의 파괴 대신: 「${duName(src)}」 — ${r.text}`);
      const ok2 = () => { duAuraClear(); next && next(false); };
      if ((mm = w.match(/이 카드의 엑시즈 소재를 (\d+)개 제거/))) { const n = +mm[1]; if ((src.mats || []).length < n) { duMsg('err', '제거할 엑시즈 소재가 부족합니다.'); fin(true); return; } const go2 = (ids) => { ids.forEach(mid => { const i = src.mats.findIndex(z => z.id === mid); if (i >= 0) { const mc = src.mats.splice(i, 1)[0]; DU.p[mc.own].gy.push(mc); duEv('gy', mc, { fromField: false }); } }); ok2(); }; if (src.mats.length > n) duMatPick(src, n, '파괴 대신 제거할 엑시즈 소재', go2); else go2(src.mats.map(z => z.id)); return; }
      if ((mm = w.match(/이 카드를 (파괴|제외|묘지로 보낼|릴리스|패로 되돌릴|덱으로 되돌릴)/))) { duSend(src.id, { '파괴': 'destroy', '제외': 'banish', '묘지로 보낼': 'send', '릴리스': 'release', '패로 되돌릴': 'hand', '덱으로 되돌릴': 'deck' }[mm[1]], { by: q }); ok2(); return; }
      const costs = duCostParse(w.replace(/파괴할$/, '묘지로 보내고').replace(/제외할$/, '제외하고').replace(/버릴$/, '버리고').replace(/묘지로 보낼$/, '묘지로 보내고').replace(/릴리스할$/, '릴리스하고').replace(/패로 되돌릴$/, '패로 되돌리고').replace(/덱으로 되돌릴$/, '덱으로 되돌리고').replace(/제거할$/, '제거하고'));
      if (!costs.length) { duMsg('warn', `대신 처리할 내용을 자동으로 읽지 못했습니다. 직접 처리하세요: ${w}`); ok2(); return; }
      duPayCosts(costs, q, /이 카드 이외|다른/.test(w) ? src : { id: -1 }, `「${duName(src)}」: 파괴 대신`, ok2);
    };
    const must = cands.findIndex(x => !x.r.optional);
    DUI.modal = { type: 'choice', title: `「${duName(c)}」이(가) ${kind === 'battle' ? '전투' : '효과'}로 파괴됩니다. 대신 처리할까요?`, opts: cands.map((x, i) => [String(i), `「${duName(x.y.c)}」: ${x.r.what.replace(/할$|낼$|릴$/, '')}${x.r.optional ? '' : ' (반드시 적용)'}`]).concat(must >= 0 ? [] : [['n', '그대로 파괴된다']]), done: (v) => { if (v === 'n') fin(true); else doRepl(Number(v)); } };
    renderDuel(); return;
  }
  const rm = (duMiscHas(c, 'replMat') || []).find(fits);
  if (rm && (c.mats || []).length >= rm.n) {
    DUI.modal = { type: 'choice', title: `「${duName(c)}」이(가) ${kind === 'battle' ? '전투' : '효과'}로 파괴됩니다. 대신 엑시즈 소재 ${rm.n}개를 제거할까요?`, opts: [['y', `엑시즈 소재 ${rm.n}개를 제거하고 파괴를 면한다`], ['n', '그대로 파괴된다']], done: (v) => {
      if (v !== 'y') { fin(true); return; }
      const go = (ids) => { ids.forEach(mid => { const i = c.mats.findIndex(y => y.id === mid); if (i < 0) return; const mc = c.mats.splice(i, 1)[0]; DU.p[mc.own].gy.push(mc); duLog(`「${duName(c)}」: 파괴 대신 엑시즈 소재 「${duName(mc)}」 제거.`); duEv('gy', mc, { fromField: false }); }); next && next(false); };
      if (c.mats.length > rm.n) duMatPick(c, rm.n, '파괴 대신 제거할 엑시즈 소재', go); else go(c.mats.map(y => y.id));
    } };
    renderDuel(); return;
  }
  fin(true);
}
// 유지 조건: 조건을 벗어나면 룰에 의해 파괴 / 묘지로
function duMaintain() {
  let hit = false;
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.face === 'down' || x.c.neg || !x.c.kid) continue;
    const c = x.c, p = c.ctrl;
    const sd = (duMiscHas(c, 'selfDie') || []).find(r => { try { return r.fn(c, p); } catch (e) { return false; } });
    if (sd) { const nm = duName(c); duSend(c.id, sd.how, {}); duMsg('info', `「${nm}」: ${sd.text}`); hit = true; break; }
    if (duMiscHas(c, 'tgtGone') && c.tgt && c.tgt.length && !c.tgt.some(id => { const f = duFind(id); return !!f && duOnField(f.z); })) { const nm = duName(c); duSend(c.id, 'destroy', {}); duMsg('info', `「${nm}」: 대상 몬스터가 필드를 벗어나 파괴되었습니다.`); hit = true; break; }
  }
  if ((DU.pend || []).length) { const ids = DU.pend; DU.pend = []; ids.forEach(id => { const f = duFind(id); if (f && duOnField(f.z)) { duSend(id, 'destroy', {}); hit = true; } }); }
  return hit;
}
// 스탠바이 페이즈의 유지 비용, 카운터 누적, 배틀 페이즈 종료시 수비 표시
function duPhaseLP(ph) {
  for (const x of duAll()) {
    if (!x.c.kid || x.c.neg) continue;
    for (const r of duMisc(x.c)) {
      if (r.kind !== 'phaseLP' || r.ph !== ph) continue;
      const onF = duOnField(x.z), p = onF ? x.c.ctrl : x.c.own;
      if (r.zone === 'gy' ? x.z !== 'gy' : !(onF && x.c.face !== 'down')) continue;
      if (r.pos && x.c.pos !== r.pos) continue;
      if ((r.turn === 'self') !== (DU.turn === p)) continue;
      const q = r.tgt === 'opp' ? duOther(p) : p;
      duLP(q, r.heal ? r.n : -r.n, `「${duName(x.c)}」`);
    }
  }
}
function duUpkeep() {
  for (const x of duAll()) { if (!duOnField(x.z) || x.c.face === 'down' || x.c.neg || x.c.ctrl !== DU.turn) continue; (duMiscHas(x.c, 'upkeep') || []).forEach(u => { duLP(DU.turn, -u.n, `「${duName(x.c)}」의 유지 비용`); duMsg('info', `「${duName(x.c)}」: 스탠바이 페이즈에 ${u.n} LP를 지불했습니다. 지불하지 않으려면 되돌리기 후 이 카드를 처리하세요.`); }); }
}
function duCtrAcc(ev) {
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.face === 'down' || x.c.neg || !x.c.kid) continue;
    (duMiscHas(x.c, 'ctrAcc') || []).forEach(a => {
      if (a.ev !== ev.ev) return;
      if (a.ev === 'act') { if (a.who === 'opp' ? ev.p === x.c.ctrl : a.who === 'self' ? ev.p !== x.c.ctrl : false) return; if (a.ct !== 'any' && !(a.ct === 'st' ? ev.ct !== 'monster' : a.ct === ev.ct)) return; if (a.ct === 'spell' && ev.cid === x.c.id) return; }
      x.c.ctr = (x.c.ctr || 0) + a.n; duLog(`「${duName(x.c)}」: ${a.cname} +${a.n} (합계 ${x.c.ctr}).`);
    });
  }
}
function duBattleEnd() {
  for (const y of duMons(DU.turn)) if (y.c.face !== 'down' && y.c.pos === 'atk' && !DU.atkd[y.c.id] && duMiscHas(y.c, 'mustAtk') && !duProp(y.c, 'noATK')) duMsg('warn', `「${duName(y.c)}」은(는) 공격 가능한 경우 공격해야 합니다. 공격하지 않고 배틀 페이즈를 끝냈습니다.`);
  duRuleEv({ ev: 'phase', ph: 'bpEnd' });
  for (const x of duAll()) { if ((x.z === 'mz' || x.z === 'emz') && DU.atkd[x.c.id] && x.c.pos === 'atk' && !duIsLink(x.c) && duMiscHas(x.c, 'toDef')) { x.c.pos = 'def'; duLog(`「${duName(x.c)}」: 공격했으므로 배틀 페이즈 종료시에 수비 표시가 됩니다.`); } }
}
// 패를 공개한 채로 듀얼하는 효과가 걸린 플레이어
function duRevealed(p) {
  return duAll().some(x => duOnField(x.z) && x.c.face !== 'down' && !x.c.neg && (duMiscHas(x.c, 'reveal') || []).some(r => r.who === 'both' || (r.who === 'self') === (x.c.ctrl === p)));
}
// 필드에 적용 중인 지속 효과 전체 (심판용 목록)
function duAllCont() {
  const out = [];
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.face === 'down' || !x.c.kid) continue;
    const c = x.c, seen = new Set();
    duContSpecs(c).forEach((sp, i) => { if (seen.has(sp.text)) return; seen.add(sp.text); const off = c.auraOn && c.auraOn[i] === false; out.push({ c, text: sp.text, how: c.neg ? '무효' : off ? '꺼짐' : (sp.acc || sp.after || sp.matGrant || sp.sumGrant) ? '때가 되면 자동 반영' : duAuras().applied.has(c.id + ':' + i) ? '적용 중' : '지금은 적용되지 않음' }); });
    duMisc(c).forEach(r => { if (seen.has(r.text)) return; seen.add(r.text); out.push({ c, text: r.text, how: c.neg ? '무효' : r.kind === 'timed' ? '그 시점이 되면 처리 안내' : r.kind === 'forbid' ? '해당 행동 때 경고' : r.kind === 'note' || r.kind === 'other' ? '필요할 때 직접 실행' : r.kind === 'sumCond' ? '소환 조건' : '자동 적용' }); });
  }
  return out;
}

// ---------- 개별 문구 처리 ----------
// 일반 규칙으로 읽지 못하는 지속 효과 문장을 문장 형태별로 처리한다
const duRaw = (c, k) => { const m = (c.mod && c.mod[k]) || {}; return (m.tset != null ? m.tset : m.set != null ? m.set : duBase(c, k)) + (m.d || 0) + (m.t || 0); };
const duBtl = (meId) => { const b = DU.battle; if (!b || (b.a !== meId && b.d !== meId)) return null; const f = duFind(b.a === meId ? b.d : b.a); return { atk: b.a === meId, foe: f && (f.z === 'mz' || f.z === 'emz') ? f.c : null, direct: !b.d }; };
const duHostOf = (src) => { const h = src.eq ? duFind(src.eq) : null; return h && (h.z === 'mz' || h.z === 'emz') ? h.c : null; };
const duFaceMons = (p) => duMons(p).map(x => x.c).filter(c => c.face !== 'down');
const DU_FIX = [
  // 발동한 효과의 일부라서 지속 효과가 아닌 문장
  [/^이 카드를 발동한 메인 페이즈|다음 자신 스탠바이 페이즈까지|^●대상 몬스터의 레벨 이하|^이 턴에, 그 앞면 표시|배틀 페이즈 종료시까지|^추가로 그 몬스터가|^이 효과를 발동할 경우, 이 턴에 이 카드는 공격할 수 없다/, () => 'drop'],
  [/^이 효과로 장착 카드 취급이 되어있을 때만/, (sp) => { sp.manual = false; sp.auto = '장착 카드 취급일 때'; }],
  [/^이 효과로 몬스터를 장착하고 있을 경우/, (sp) => { sp.manual = false; sp.auto = '몬스터를 장착하고 있을 때'; sp.cfn = (src) => duAll().some(x => duOnField(x.z) && x.c.eq === src.id); }],
  // 툰: 상대 필드에 툰 몬스터가 있으면 툰 몬스터만 공격할 수 있다
  [/^존재할 경우, (.+?)밖에 공격 대상으로 선택할 수 없다/, (sp, m) => { const pr = duPred(m[1]); Object.assign(sp, { key: 'atkOnly', ko: `${m[1]}만 공격할 수 있음`, scope: 'self', manual: false, auto: `상대 필드에 ${m[1]}가 존재할 경우`, ph: m[1], cfn: (src, p) => duFaceMons(duOther(p)).some(pr) }); }],
  [/^자신 배틀 페이즈에 공격 가능한 "([^"]+)"(?:이|가) 존재할 경우, "[^"]+" 이외의 자신 몬스터는 공격할 수 없다/, (sp, m) => { const n = m[1]; Object.assign(sp, { key: 'noATK', manual: false, auto: m[0].split(',')[0], tgFn: (src, p) => DU.turn === p && DU.phase === 'battle' && duFaceMons(p).some(c => duNames(c).includes(n) && c.pos === 'atk' && !DU.atkd[c.id]) ? duFaceMons(p).filter(c => !duNames(c).includes(n)) : [] }); }],
  // 전투 상대에게 걸리는 수치 변동
  [/^(?:"([^"]+)"(?:를|을) 소재로서 융합 소환한 )?이 카드와 전투를 실행하는 (상대 |융합 )?몬스터의 공격력(\s*\/\s*수비력)?은,?\s*(?:그 )?데미지 (?:계산시에만|스텝 동안) (?:(0) ?이 된다|절반이 된다)/, (sp, m) => {
    Object.assign(sp, { type: 'stat', op: m[4] ? 'set' : 'mul', n: m[4] ? 0 : 0.5, ks: m[3] ? ['atk', 'def'] : ['atk'], manual: false, dyn: false, auto: '이 카드와 전투를 실행하는 동안', tgFn: (src) => { const b = duBtl(src.id); if (!b || !b.foe) return []; if (m[2] && m[2].trim() === '융합' && !duTypes(b.foe).includes('융합')) return []; if (m[1] && !(src.sum === 'fusion' && (src.matK || []).some(y => duNames({ id: -1, kid: y.kid }).includes(m[1])))) return []; return [b.foe]; } }); }],
  [/^장착 몬스터와 전투를 실행하는 상대 몬스터의 공격력은, 그 데미지 계산시에만 장착 몬스터의 레벨 × (\d+)/, (sp, m) => { Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: '장착 몬스터와 전투를 실행하는 동안', tgFn: (src) => { const h = duHostOf(src), b = h && duBtl(h.id); return b && b.foe ? [b.foe] : []; }, valFn: (c, src) => -(+m[1]) * duLv(duHostOf(src)) }); }],
  [/^상대 몬스터가 자신 필드(?: 위)?에 존재하는 (.+?) 몬스터와 전투할 경우, 상대 몬스터의 공격력과 수비력은 데미지 계산시에만 (\d+)/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk', 'def'], manual: false, dyn: false, auto: m[0].split(',')[0], tgFn: (src, p) => { const b = DU.battle; if (!b || !b.d) return []; const x = duFind(b.a), y = duFind(b.d); if (!x || !y) return []; const mine = x.c.ctrl === p ? x.c : y.c, foe = x.c.ctrl === p ? y.c : x.c; return mine.ctrl === p && foe.ctrl !== p && pr(mine) ? [foe] : []; }, valFn: () => -(+m[2]) }); }],
  [/^(.+?) 몬스터를 공격할 때, 공격 몬스터의 공격력은 (\d+) (?:포인트 )?내린다/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: m[0].split(',')[0], tgFn: () => { const b = DU.battle; if (!b || !b.d) return []; const x = duFind(b.a), y = duFind(b.d); return x && y && pr(y.c) ? [x.c] : []; }, valFn: () => -(+m[2]) }); }],
  [/^(.+?) 몬스터가 공격할 때, 공격 몬스터의 공격력이 공격 대상 몬스터의 공격력보다도? 낮은 경우, 공격 몬스터의 공격력은 데미지 계산시에만 (\d+)/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: '공격력이 더 낮은 채로 공격할 때', tgFn: () => { const b = DU.battle; if (!b || !b.d) return []; const x = duFind(b.a), y = duFind(b.d); return x && y && pr(x.c) && duRaw(x.c, 'atk') < duRaw(y.c, 'atk') ? [x.c] : []; }, valFn: () => +m[2] }); }],
  [/^이 카드가 (.+?) 몬스터와 전투를 실행하는 데미지 계산시에만 이 카드의 공격력은 (\d+) 올린다/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], scope: 'self', manual: false, dyn: false, auto: m[1] + ' 몬스터와 전투를 실행하는 동안', tgFn: (src) => { const b = duBtl(src.id); return b && b.foe && pr(b.foe) ? [src] : []; }, valFn: () => +m[2] }); }],
  [/^자신의 패가 상대보다 적을 경우, 자신의 (.+?) 몬스터의 공격력은 상대 몬스터에 공격하는 데미지 계산시에만, 서로의 패의 수의 차 × (\d+) 올린다/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: '패가 상대보다 적고, 상대 몬스터에 공격할 때', tgFn: (src, p) => { const b = DU.battle; if (!b || !b.d || DU.p[p].hand.length >= DU.p[duOther(p)].hand.length) return []; const x = duFind(b.a); return x && x.c.ctrl === p && pr(x.c) ? [x.c] : []; }, valFn: (c, src, p) => (+m[2]) * Math.abs(DU.p[0].hand.length - DU.p[1].hand.length) }); }],
  [/^이 카드가 전투를 실행하는 데미지 스텝 동안, 이 카드의 공격력은, 이 턴에 턴 플레이어가 공격 선언한 횟수 × (\d+) 올린다/, (sp, m) => { Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: '이 카드가 전투를 실행하는 동안', tgFn: (src) => duBtl(src.id) ? [src] : [], valFn: () => (+m[1]) * (DU.atkN || 0) }); }],
  [/^그 경우, 이 카드의 공격력은 (?:그 )?데미지 계산시에만 절반이 된다/, (sp) => { Object.assign(sp, { op: 'mul', n: 0.5, ks: ['atk'], manual: false, dyn: false, auto: '이 카드가 직접 공격할 때', tgFn: (src) => { const b = duBtl(src.id); return b && b.atk && b.direct && duMons(duOther(src.ctrl)).length ? [src] : []; } }); }],
  [/^이 카드와 전투를 실행하는 몬스터는 그 전투로는 파괴되지 않는다/, (sp) => { Object.assign(sp, { key: 'noBD', manual: false, auto: '이 카드와 전투를 실행하는 몬스터', tgFn: (src) => { const b = duBtl(src.id); return b && b.foe ? [b.foe] : []; } }); }],
  // 전투 뒤에 남는 변화
  [/^장착 몬스터가 몬스터를 공격했을 경우, 데미지 계산 후에 공격 대상 몬스터의 공격력\/수비력은 (\d+) 포인트 내린다/, (sp, m) => { sp.after = { who: 'host', needAtk: true, op: 'add', ks: ['atk', 'def'], n: -(+m[1]) }; }],
  [/^이 카드가 공격을 실행한 데미지 계산 후, 이 카드와 전투를 실행한 몬스터는 공격력이 0 ?이 되고/, (sp) => { sp.after = { who: 'src', needAtk: true, op: 'set', ks: ['atk'], n: 0 }; }],
  [/^(?:또한, )?이 카드가 몬스터와 전투를 실행한 데미지 스텝 종료시, 그 몬스터의 공격력은 0 ?이 되고/, (sp) => { sp.after = { who: 'src', needAtk: false, op: 'set', ks: ['atk'], n: 0 }; }],
  // 소재로 쓰였을 때 · 소환했을 때 부여
  [/^이 카드를 싱크로 소재로서 (.+?)(?:을|를) 싱크로 소환했을 경우, 그 (?:싱크로 )?몬스터는 /, (sp, m) => { sp.matGrant = { pred: duPred(/^"[^"]+"$/.test(m[1].trim()) ? m[1] : m[1].replace(/싱크로 몬스터/, '몬스터')) }; }],
  [/^이 카드가 (융합|싱크로|엑시즈|링크) 소환에 성공했을 경우, 이 카드는 다음 자신 턴의 종료시까지/, (sp, m) => { sp.sumGrant = { kind: { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link' }[m[1]], until: 'next' }; }],
  // 개별 카드
  [/^자신의 묘지에 존재하는 몬스터의 원래 종족이 1종류뿐일 경우, 자신 필드(?: 위)?에 앞면 표시로 존재하는 그 종족의 몬스터 공격력은 (\d+)/, (sp, m) => { Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, auto: '묘지의 몬스터가 1종족뿐일 때', tgFn: (src, p) => { const rs = [...new Set(DU.p[p].gy.filter(c => c.kid && (duRow(c.kid) || {}).ct === 'monster').map(c => duRow(c.kid).race))]; return rs.length === 1 ? duFaceMons(p).filter(c => (duRow(c.kid) || {}).race === rs[0]) : []; }, valFn: () => +m[1] }); }],
  [/^자신 필드(?: 위)?에 몬스터가 앞면 공격 표시로 2장 이상 존재할 경우, 상대는 공격력이 가장 낮은 몬스터를 공격 대상으로 선택할 수 없다/, (sp) => { Object.assign(sp, { key: 'noAT', manual: false, auto: '앞면 공격 표시 몬스터가 2장 이상일 때', tgFn: (src, p) => { const a = duFaceMons(p).filter(c => c.pos === 'atk'); if (a.length < 2) return []; const lo = Math.min(...a.map(c => duRaw(c, 'atk'))); return a.filter(c => duRaw(c, 'atk') === lo); } }); }],
  [/^이 카드가 몬스터 존에 존재하는 한, (.+?카운터)가 놓여 있는 몬스터의 공격력 \/ 수비력은, 그 수 × (\d+) 내린다/, (sp, m) => { Object.assign(sp, { op: 'add', ks: ['atk', 'def'], manual: false, dyn: false, auto: '카운터가 놓인 몬스터', tgFn: () => duAll().filter(x => (x.z === 'mz' || x.z === 'emz') && x.c.face !== 'down' && (x.c.ctr || 0) > 0).map(x => x.c), valFn: (c) => -(+m[2]) * (c.ctr || 0) }); }],
  [/카운터가 (\d+)개가 되었을 때에, 이 카드의 공격력 \/ 수비력은 (\d+) ?이 된다/, (sp, m) => { Object.assign(sp, { op: 'set', n: +m[2], ks: ['atk', 'def'], scope: 'self', manual: false, dyn: false, auto: `카운터 ${m[1]}개`, cfn: (src) => (src.ctr || 0) >= +m[1] }); }],
  [/^자신의 펜듈럼 존에 카드가 2장 존재하고, 그 펜듈럼 스케일이 같을 경우, 이 카드의 공격력 \/ 수비력은 그 펜듈럼 스케일 × (\d+) 올리고, 이 카드는 직접 공격할 수 있다/, (sp, m) => { const cf = (src, p) => { const z = duPZ(p); return z.length === 2 && duScale(z[0]) === duScale(z[1]); }; Object.assign(sp, { manual: false, dyn: false, auto: '펜듈럼 스케일이 같을 때', cfn: cf }); if (sp.type === 'stat') { sp.op = 'add'; sp.valFn = (c, src, p) => (+m[1]) * duScale(duPZ(p)[0]); } }],
  [/^자신의 펜듈럼 존에 짝수의 펜듈럼 스케일이 존재하는 한, 자신 필드의 (.+?) 몬스터의 공격력은 자신의 펜듈럼 스케일 × (\d+) 올린다/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], manual: false, dyn: false, auto: '펜듈럼 존에 짝수 스케일', cfn: (src, p) => duPZ(p).some(c => duScale(c) % 2 === 0), tgFn: (src, p) => duFaceMons(p).filter(pr), valFn: (c) => (+m[2]) * (duScale(c) || 0) }); }],
  [/^이 카드의 공격력은, 이 카드의 링크 앞의 (.+?) 몬스터의 레벨의 합계 × (\d+) 올린다/, (sp, m) => { const pr = duPred(m[1] + ' 몬스터'); Object.assign(sp, { op: 'add', ks: ['atk'], scope: 'self', manual: false, dyn: false, auto: '링크 앞 몬스터의 레벨 합계', tgFn: (src) => [src], valFn: (c, src) => (+m[2]) * duLinkTargets(src).filter(y => y.face !== 'down' && duHasLv(y) && pr(y)).reduce((a, y) => a + duBase(y, 'lv') + ((y.mod && y.mod.lv && y.mod.lv.d) || 0), 0) }); }],
  [/^자신의 필드 존에 카드가 존재할 경우, 장착 몬스터는 공격력을 원래 수비력만큼 올리고/, (sp, m, specs) => { const cf = (src, p) => !!DU.p[p].fz; Object.assign(sp, { manual: false, auto: '자신의 필드 존에 카드가 존재할 때', cfn: cf }); if (!specs.some(x => x.fav)) specs.push({ type: 'stat', fav: true, op: 'add', ks: ['atk'], sign: 1, n: 0, scope: 'equip', whose: 'both', manual: false, auto: sp.auto, cfn: cf, valFn: (c) => duBase(c, 'def'), text: sp.text, label: sp.label }); }],
  [/^이 카드가 장착 카드를 장착하고 있지 않을 경우, 이 카드의 전투로 발생하는 자신에게로의 전투 데미지는 0 ?이 되고, 장착하고 있을 경우, 이 카드는 전투로는 파괴되지 않으며, 이 카드의 전투로 발생하는 자신에게로의 전투 데미지는 대신에 상대가 받는다/, (sp, m, specs) => {
    const has = (src) => duAll().some(x => duOnField(x.z) && x.c.eq === src.id);
    Object.assign(sp, { key: 'noBDmg', ko: '이 카드의 전투로 받는 전투 데미지 0', scope: 'self', manual: false, auto: '장착 카드를 장착하고 있지 않을 때', cfn: (src) => !has(src) });
    if (!specs.some(x => x.mik)) for (const [key, ko] of [['noBD', '전투로 파괴되지 않음'], ['reflect', '받을 전투 데미지를 상대가 대신 받음']]) specs.push({ type: 'prop', mik: true, key, ko, scope: 'self', whose: 'both', manual: false, auto: '장착 카드를 장착하고 있을 때', cfn: has, text: sp.text, label: sp.label });
  }],
  [/^이 효과로 발동한 카드가 필드 존에 존재하는 한, 서로 필드 존의 카드를 효과의 대상으로 할 수 없다/, (sp) => { Object.assign(sp, { manual: false, auto: '필드 존에 다른 카드가 있을 때', anyZone: true, tgFn: (src) => DU.p.map(P => P.fz).filter(c => c && c.id !== src.id).length ? DU.p.map(P => P.fz).filter(Boolean) : [] }); }],
  [/^이 카드의 [①-⑳]의 효과로 특수 소환한 몬스터는 공격 표시일 경우, 전투로는 파괴되지 않는다/, (sp) => { Object.assign(sp, { manual: false, auto: '이 카드의 효과로 특수 소환한 공격 표시 몬스터', tgFn: (src) => duAll().filter(x => (x.z === 'mz' || x.z === 'emz') && x.c.by === src.id && x.c.pos === 'atk' && x.c.face !== 'down').map(x => x.c) }); }],
  [/그 몬스터의 레벨은 (\d+)개 올라가고, 공격력 \/ 수비력은 (\d+) 올린다/, (sp) => { Object.assign(sp, { manual: false, dyn: false, auto: '이 카드의 대상 몬스터', tgFn: (src) => (src.tgt || []).map(duFind).filter(x => x && (x.z === 'mz' || x.z === 'emz')).map(x => x.c) }); }],
  [/^자신 필드(?: 위)?에 몬스터가 (\d+)장 이상 존재하고 모두 수비 표시일 경우, 선택한 몬스터의 수비력은 (\d+)/, (sp, m) => { Object.assign(sp, { op: 'add', ks: ['def'], manual: false, auto: m[0].split(',')[0], cfn: (src, p) => { const a = duMons(p).map(x => x.c); return a.length >= +m[1] && a.every(c => c.pos === 'def'); }, tgFn: (src) => (src.tgt || []).map(duFind).filter(x => x && (x.z === 'mz' || x.z === 'emz')).map(x => x.c), valFn: () => +m[2] }); }]
];
function duSpecFix(specs) {
  for (let i = specs.length - 1; i >= 0; i--) {
    const sp = specs[i]; if (sp.type === 'lock' || sp.acc || sp.fav || sp.mik) continue;
    for (const [re, fn] of DU_FIX) { const m = sp.text.match(re); if (!m) continue; if (fn(sp, m, specs) === 'drop') specs.splice(i, 1); break; }
  }
}
// 전투가 끝난 뒤 남는 수치 변화
function duAfterBattle(aId, dId) {
  if (!dId) return;
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.face === 'down' || x.c.neg || !x.c.kid) continue;
    const src = x.c;
    duContSpecs(src).forEach((sp, idx) => {
      const A = sp.after; if (!A || (src.auraOn && src.auraOn[idx] === false)) return;
      const me = A.who === 'host' ? duHostOf(src) : ((x.z === 'mz' || x.z === 'emz') ? src : null); if (!me || (me.id !== aId && me.id !== dId)) return;
      if (A.needAtk && me.id !== aId) return;
      const f = duFind(me.id === aId ? dId : aId); if (!f || !(f.z === 'mz' || f.z === 'emz')) return;
      A.ks.forEach(k => duMod(f.c, k, A.op === 'add' ? A.n : null, A.op === 'set' ? A.n : null, false));
      duMsg('info', `「${duName(src)}」의 효과: ${sp.text}`);
    });
  }
}
// 소재로 쓰인 카드 · 소환된 카드의 효과로 붙는 내성
function duGrantOnSummon(c, kind, mats, p) {
  const give = (sp, srcName, exp) => { const tmp = []; duPropSpecs(sp.text.replace(/^.*?(?:그 (?:싱크로 )?몬스터는|이 카드는 다음 자신 턴의 종료시까지)\s*/, '이 카드는 '), { label: sp.label }, tmp); tmp.forEach(t => (c.grant = c.grant || []).push({ key: t.key, ko: t.ko, src: srcName, oppOnly: t.oppOnly, kinds: t.kinds, other: t.other, exp, text: sp.text })); if (tmp.length) duMsg('info', `「${srcName}」의 효과로 「${duName(c)}」에 적용: ${tmp.map(t => t.ko).join(' · ')}`); };
  if (kind === 'synchro') for (const m of mats) { if (!m.kid) continue; const seen = new Set(); duContSpecs(m).forEach(sp => { if (sp.matGrant && !seen.has(sp.text) && sp.matGrant.pred(c)) { seen.add(sp.text); give(sp, duName(m), null); } }); }
  const seen2 = new Set();
  duContSpecs(c).forEach(sp => { if (sp.sumGrant && sp.sumGrant.kind === kind && !seen2.has(sp.text)) { seen2.add(sp.text); give(sp, duName(c), DU.turn === p ? DU.turnNo + 2 : DU.turnNo + 1); } });
}

// ---------- 조건 문구 → 카드 판별 ----------
// 「전사족 몬스터」「레벨 4 이하의 "X" 몬스터」「튜너 이외의 몬스터」 같은 문구를 카드 판별 함수로 바꾼다
const DU_TYPEW = ['일반', '효과', '융합', '싱크로', '엑시즈', '링크', '의식', '펜듈럼', '툰', '스피릿', '유니온', '듀얼', '리버스'];
const duHasLv = (c) => !c.token && !duIsXyz(c) && !duIsLink(c);
function duPred1(ph) {
  const tests = [], names = [];
  for (const m of ph.matchAll(/"([^"]+)"(\s*(?:(?:융합|싱크로|엑시즈|링크|의식|펜듈럼|효과|일반)?\s*몬스터|튜너|카드|(?:이)?라는 이름이 붙은))?/g)) {
    const n0 = m[1], n = n0.replace(/\([^)]*\)/g, '').trim() || n0;
    names.push(m[2] ? (c) => duNames(c).some(x => x.includes(n) || x.includes(n0)) : (c) => duNames(c).some(x => x === n || x === n0));
  }
  // 이름이 여러 개면 「그중 하나」 ("A" 또는 "B", "A", "B" 몬스터). 뒤쪽에만 「몬스터」가 붙은 나열은 전부 카드군으로 본다
  if (names.length > 1 && /"\s*(?:,|、|\/|또는|이나|나)\s*"/.test(ph) && /"[^"]+"\s*(?:(?:융합|싱크로|엑시즈|링크|의식|펜듈럼|효과|일반)?\s*몬스터|카드)\s*$/.test(ph.replace(/\s*(?:[×x]\s*\d+|\d+장).*$/, '').trim()) && /"\s*(?:,|、)\s*"/.test(ph)) {
    const ns = [...ph.matchAll(/"([^"]+)"/g)].map(m => m[1].replace(/\([^)]*\)/g, '').trim() || m[1]);
    tests.push((c) => duNames(c).some(x => ns.some(n => x.includes(n))));
  } else if (names.length) tests.push((c) => names.some(t => t(c)));
  const rest = ph.replace(/"[^"]*"/g, ' ');
  const races = [...rest.matchAll(/([가-힣]+족)(?![가-힣])/g)].map(m => m[1]);
  if (races.length) tests.push((c) => races.includes((duRow(c.kid) || {}).race));
  const AT = '(?:빛|어둠|땅|물|화염|바람|신)';
  const attrs = [...rest.matchAll(new RegExp('(' + AT + '(?:\\s*(?:\\/|·|또는)\\s*' + AT + ')*) 속성', 'g'))].flatMap(m => m[1].split(/\s*(?:\/|·|또는)\s*/));
  if (attrs.length) tests.push((c) => duAttrs(c).some(a => attrs.includes(a)));
  let m;
  if ((m = rest.match(/레벨(?:이)? (\d+) 이하/))) { const n = +m[1]; tests.push((c) => duHasLv(c) && duLv(c) <= n); }
  else if ((m = rest.match(/레벨(?:이)? (\d+) 이상/))) { const n = +m[1]; tests.push((c) => duHasLv(c) && duLv(c) >= n); }
  else if ((m = rest.match(/레벨 (\d+(?:\s*\/\s*\d+)+)(?!\s*\/?\s*랭크)/))) { const ns = m[1].split(/\s*\/\s*/).map(Number); tests.push((c) => duHasLv(c) && ns.includes(duLv(c))); }
  else if ((m = rest.match(/레벨 (\d+)\s*\/\s*랭크 (\d+)(?:\s*\/\s*링크 (\d+))?/))) { const a1 = +m[1], a2 = +m[2], a3 = m[3] ? +m[3] : -1; tests.push((c) => duIsLink(c) ? duLinkN(c) === a3 : duIsXyz(c) ? duLv(c) === a2 : duLv(c) === a1); }
  else if ((m = rest.match(/레벨(?:이)? (\d+)/))) { const n = +m[1]; tests.push((c) => duHasLv(c) && duLv(c) === n); }
  for (const mm of rest.matchAll(/(공격력|수비력)(?:이)? (\d+) ?(이상|이하)/g)) { const k = mm[1] === '수비력' ? 'def' : 'atk', n = +mm[2], ge = mm[3] === '이상'; tests.push((c) => ge ? duRaw(c, k) >= n : duRaw(c, k) <= n); }
  if ((m = rest.match(/(?:원래 )?공격력과 (?:원래 )?수비력이 (\d+) ?인/))) { const n = +m[1]; tests.push((c) => duRaw(c, 'atk') === n && duRaw(c, 'def') === n); }
  if ((m = rest.match(/공격력 (\d+)\s*\/\s*수비력 (\d+)/))) { const a1 = +m[1], d1 = +m[2]; tests.push((c) => duRaw(c, 'atk') === a1 && duRaw(c, 'def') === d1); }
  if (!/레벨 \d+\s*\/\s*랭크/.test(rest)) { if ((m = rest.match(/랭크 (\d+) (이상|이하)/))) { const n = +m[1], ge = m[2] === '이상'; tests.push((c) => duIsXyz(c) && (ge ? duLv(c) >= n : duLv(c) <= n)); } else if ((m = rest.match(/랭크 (\d+)/))) { const n = +m[1]; tests.push((c) => duIsXyz(c) && duLv(c) === n); } }
  if (!/랭크 \d+\s*\/\s*링크/.test(rest)) { if ((m = rest.match(/링크 (\d+) (이상|이하)/))) { const n = +m[1], ge = m[2] === '이상'; tests.push((c) => duIsLink(c) && (ge ? duLinkN(c) >= n : duLinkN(c) <= n)); } else if ((m = rest.match(/링크 (\d+)(?! ?장)/))) { const n = +m[1]; tests.push((c) => duIsLink(c) && duLinkN(c) === n); } }
  // 종류: 「융합 / 싱크로 / 엑시즈 몬스터」「싱크로 또는 엑시즈 몬스터」는 그중 하나, 따로 적힌 것은 모두
  const TW = '(?:' + DU_TYPEW.join('|') + ')';
  for (const mm of rest.matchAll(new RegExp('(?<![가-힣])(' + TW + '(?:\\s*(?:\\/|또는)\\s*' + TW + ')*)(?=\\s*몬스터|\\s*튜너|\\s*$)', 'g'))) { const ts = mm[1].split(/\s*(?:\/|또는)\s*/); tests.push((c) => { const ty = duTypes(c); return ts.some(t => ty.includes(t)); }); }
  if (/튜너/.test(rest)) tests.push((c) => duTypes(c).includes('튜너'));
  if (/토큰/.test(rest)) tests.push((c) => !!c.token);
  const f = (c) => tests.every(t => t(c));
  f.n = tests.length;
  return f;
}
function duPred(phrase) {
  // 「A 이외의 B」「A가 아닌, B」「A를 제외한 B」「A 이외로 B」: A는 빼고 B
  const mi = String(phrase).match(/^(.*?)\s*(?:이외의|이외로|이외인|이외이며|(?:가|이) 아닌|(?:를|을) 제외한|(?:를|을) 제외하고)[,，]?\s*(.*)$/);
  if (!mi) return duPred1(phrase);
  const neg = duPred1(mi[1]), pos = duPred1(mi[2]);
  const f = (c) => pos(c) && !(neg.n && neg(c));
  f.n = pos.n + neg.n;
  return f;
}

// ---------- 지속 효과 자동 적용 ----------
// 앞면 표시로 필드에 있는 카드의 「체인 블록을 만들지 않는 효과」에서 공격력 · 수비력 · 레벨 변동과 플레이어의 행동 제한을 읽어 보드에 반영한다
const duContCache = new Map();
const duIsPersist = (row) => row.ct !== 'monster' && ['equip', 'continuous', 'field'].includes(row.prop);
function duCountFn(mid) {
  if (!/[×x]|당|마다|의 수/.test(mid)) return null;
  const zone = /엑시즈 소재/.test(mid) ? 'mats' : /카운터/.test(mid) ? 'ctr' : /묘지/.test(mid) ? 'gy' : /제외/.test(mid) ? 'ban' : /패/.test(mid) ? 'hand' : /필드|몬스터|카드/.test(mid) ? 'field' : null;
  if (!zone) return null;
  const whose = /서로|양쪽/.test(mid) || (/자신/.test(mid) && /상대/.test(mid)) ? 'both' : /상대/.test(mid) ? 'opp' : /자신/.test(mid) ? 'self' : (zone === 'field' ? 'both' : 'self');
  const cat = /몬스터/.test(mid) ? 'mon' : /마법 \/ 함정|마법 · 함정/.test(mid) ? 'st' : /마법/.test(mid) ? 'spell' : /함정/.test(mid) ? 'trap' : 'any';
  const pred = duPred(mid.replace(/자신|상대|서로|양쪽|필드|묘지|제외|패/g, ' ')), exSelf = /이 카드 이외/.test(mid);
  return (src, p) => {
    if (zone === 'mats') return (src.mats || []).length;
    if (zone === 'ctr') return src.ctr || 0;
    const ps = whose === 'both' ? [0, 1] : [whose === 'self' ? p : duOther(p)];
    return duAll().filter(x => {
      const own = duOnField(x.z) ? x.c.ctrl : x.c.own;
      if (!ps.includes(own) || !x.c.kid || (exSelf && x.c.id === src.id)) return false;
      if (zone === 'field' ? !(duOnField(x.z) && x.c.face !== 'down') : x.z !== zone) return false;
      const row = duRow(x.c.kid) || {};
      if (cat === 'mon' ? row.ct !== 'monster' : cat === 'spell' ? row.ct !== 'spell' : cat === 'trap' ? row.ct !== 'trap' : cat === 'st' ? row.ct === 'monster' : false) return false;
      if (cat === 'mon' && zone === 'field' && !(x.z === 'mz' || x.z === 'emz')) return false;
      return pred(x.c);
    }).length;
  };
}
// 수치 변동 문장 속의 「상대 턴 동안」「데미지 계산시에만」「자신의 레벨 × N」을 떼어낸다
function duTiming(mid0) {
  const fns = [];
  let mid = mid0.replace(/(?:(자신|상대)(?:의)? 턴 동안(?:에)?)|(?:(자신|상대|서로의)?\s*(배틀|메인) 페이즈(?: (1|2))?(?: 및 (?:배틀|메인) 페이즈(?: [12])?)? 동안(?:에만|에)?)|(?:(?:자신의 공격력보다 높은 공격력을 가지는 |상대 )?(?:몬스터(?:에|와|과))?\s*(공격하는|전투를 실행하는)?\s*(?:그 )?데미지 (?:계산시에만|스텝 동안(?:에만)?))/g, (x, t, w, ph, n, bt) => {
    if (t) fns.push((src, p) => (t === '자신') === (DU.turn === p));
    else if (ph) fns.push((src, p) => (/및/.test(x) ? [...x.matchAll(/(배틀|메인) 페이즈(?: (1|2))?/g)].some(y => y[1] === '배틀' ? DU.phase === 'battle' : (y[2] ? DU.phase === 'main' + y[2] : duMain())) : ph === '배틀' ? DU.phase === 'battle' : (n ? DU.phase === 'main' + n : duMain())) && (w === '자신' ? DU.turn === p : w === '상대' ? DU.turn !== p : true));
    else { const atk = bt === '공격하는', vs = /몬스터(?:에|와|과)/.test(x); fns.push((src, p, c) => { const b = DU.battle; return !!b && (b.a === c.id || b.d === c.id) && (!atk || b.a === c.id) && (!vs || !!b.d); }); }
    return ' ';
  }).replace(/^[\s,、]+|[\s,、]+$/g, '');
  let per = null;
  if (/^(?:자신의|그|그 몬스터의|장착 몬스터의|이 카드의)?\s*(?:레벨|랭크)\s*[×x]\s*$/.test(mid)) { per = 'lv'; mid = ''; }
  return { mid, per, tfn: fns.length ? (src, p, c) => fns.every(f => f(src, p, c)) : null };
}
function duAccOf(s) {
  let m;
  if ((m = s.match(/(상대|자신|자신 또는 상대|자신이나 상대|서로)(?:가|이)? ?(몬스터의 효과|효과 몬스터의 효과|마법 카드|함정 카드|카운터 함정 카드|마법 \/ 함정 카드|마법 · 함정 카드|카드의 효과|마법 \/ 함정 \/ 몬스터의 효과)(?:를|을) 발동할 때마다/))) return { ev: 'act', who: m[1] === '상대' ? 'opp' : m[1] === '자신' ? 'self' : 'both', kind: /카운터 함정/.test(m[2]) ? 'counter' : /마법 \/ 함정 \/ 몬스터|카드의 효과/.test(m[2]) ? 'any' : /마법 \/ 함정|마법 · 함정/.test(m[2]) ? 'st' : /몬스터/.test(m[2]) ? 'monster' : /마법/.test(m[2]) ? 'spell' : 'trap' };
  if ((m = s.match(/(상대|자신|자신이나 상대|자신 또는 상대|서로)(?:가|이)? 효과를 발동할 때마다/))) return { ev: 'act', who: m[1] === '상대' ? 'opp' : m[1] === '자신' ? 'self' : 'both', kind: 'any' };
  if (/몬스터가 공격 선언할 때마다/.test(s)) return { ev: 'attack' };
  if ((m = s.match(/(자신|상대|서로의)?(?:의)?\s*(?:턴의 )?(스탠바이|스텐바이|엔드) 페이즈마다/))) return { ev: 'phase', ph: m[2] === '엔드' ? 'end' : 'standby', who: m[1] === '자신' ? 'self' : m[1] === '상대' ? 'opp' : 'both' };
  return null;
}
// 「~할 때마다 N 올린다 / 내린다」: 그 일이 일어날 때 수치를 누적한다
function duAccum(ev) {
  if (!DU) return;
  for (const x of duAll()) {
    if (!duOnField(x.z) || x.c.face === 'down' || x.c.neg || !x.c.kid) continue;
    const src = x.c, p = src.ctrl;
    duContSpecs(src).forEach((sp, idx) => {
      const a = sp.acc; if (!a || a.ev !== ev.ev || (src.auraOn && src.auraOn[idx] === false)) return;
      if (a.ev === 'act') { if (ev.cid === src.id && a.who !== 'self') return; if (a.who === 'opp' ? ev.p === p : a.who === 'self' ? ev.p !== p : false) return; if (a.kind !== 'any' && !(a.kind === 'st' ? ev.ct !== 'monster' : a.kind === 'counter' ? ev.prop === 'counter' && ev.ct === 'trap' : a.kind === ev.ct)) return; }
      else if (a.ev === 'phase') { if (a.ph !== ev.ph) return; if (a.who === 'self' ? DU.turn !== p : a.who === 'opp' ? DU.turn === p : false) return; }
      let tg = [];
      if (sp.scope === 'self') { if (x.z === 'mz' || x.z === 'emz') tg = [src]; }
      else if (sp.scope === 'equip') { const h = src.eq ? duFind(src.eq) : null; if (h && (h.z === 'mz' || h.z === 'emz')) tg = [h.c]; }
      else tg = duAll().filter(y => (y.z === 'mz' || y.z === 'emz') && y.c.face !== 'down' && (sp.whose === 'both' || (sp.whose === 'self') === (y.c.ctrl === p)) && !(sp.exSelf && y.c.id === src.id) && sp.pred(y.c)).map(y => y.c);
      tg.forEach(c => sp.ks.forEach(k => duMod(c, k, sp.sign * sp.n, null, false)));
      if (tg.length) duMsg('info', `「${duName(src)}」의 효과로 수치가 누적되었습니다: ${sp.text}`);
    });
  }
}
function duContSpecs(c) {
  const m = c && c.kid ? duM(c.kid) : null; if (!m) return [];
  const hit = duContCache.get(c.kid); if (hit && hit.m === m) return hit.specs;
  const row = duRow(c.kid) || {}, persist = duIsPersist(row), specs = [], misc = [], seen = new Set();
  let effs = []; try { effs = analyze(m).all || []; } catch (e) { effs = []; }
  for (const e of effs) {
    if (e.isChain && !(e.isAct && persist)) continue;
    const sp0 = specs.length;
    const txt = String(e.text || '').replace(/^[①-⑳]\s*[:：]\s*/, '');
    for (const s0 of txt.split(/(?<=[가-힣)\]"][.。])\s+/)) {
      const s = s0.trim().replace(/^[\u2460-\u2473]\s*[:：]\s*/, ''); if (!s || seen.has(s)) continue; seen.add(s);
      const tempS = /턴 종료시까지|엔드 페이즈(?: 종료)?(?:시)?까지|데미지 스텝 종료시까지/.test(s);
      { const n0 = misc.length; duMiscParse(s, e, misc); if (e.isChain || tempS) for (let i = misc.length - 1; i >= n0; i--) if (misc[i].kind === 'other') misc.splice(i, 1); }
      if (tempS) continue;
      if (duAmountSpec(s, e, specs)) continue;
      if (/발동할 수 있다|발동한다|대상으로 하고/.test(s) && !/장착 몬스터/.test(s)) { if (e.isChain) continue; }
      // 플레이어의 행동 제한
      if (/할 수 없다/.test(s) && /서로|양쪽 플레이어|플레이어(?:는|은)|상대(?: 플레이어)?(?:는|은|도)|자신(?:은|는|도)/.test(s) && !/이 카드(?:는|의 효과)/.test(s.split(/할 수 없다/)[0].split(/,|、/).pop())) {
        const who = /서로|양쪽 플레이어|(?<!상대 |자신 )플레이어(?:는|은)/.test(s) ? 'both' : /상대(?: 플레이어)?(?:는|은|도)/.test(s) && !/자신(?:은|는|도)/.test(s) ? 'opp' : /자신(?:은|는|도)/.test(s) ? 'self' : 'both';
        specs.push({ type: 'lock', who, text: s, label: e.label });
      }
      duPropSpecs(s, e, specs);
      // 공격력 · 수비력 · 레벨
      const re = /(공격력\s*\/\s*수비력|공격력과 수비력|공격력|수비력|레벨)(?:은|는|이|을|를)?\s*([^.]*?)(\d+)\s*(?:포인트|개)?\s*(올린다|올리고|오르고|오른다|올라간다|올라가고|내린다|내리고|내려간다|내려가고)/g;
      let mm, subj = null, first = true;
      while ((mm = re.exec(s))) {
        if (first) { subj = s.slice(0, mm.index); first = false; }
        const mid = mm[2].replace(/^[\s,、]+|[\s,、]+$/g, '').replace(/^각각$/, '');
        const ks = /\/|과/.test(mm[1]) ? ['atk', 'def'] : [mm[1] === '수비력' ? 'def' : mm[1] === '레벨' ? 'lv' : 'atk'];
        const sign = /올|오르|오른/.test(mm[4]) ? 1 : -1;
        const scope = /장착 몬스터|장착한 몬스터|장착하고 있는 몬스터|장착된 몬스터/.test(subj) ? 'equip' : /몬스터(?:의|는|도)?\s*$/.test(subj.replace(/[,、\s]+$/, '')) ? 'field' : /이 카드(?:의|는)?\s*[,、]?\s*$/.test(subj) ? 'self' : null;
        if (!scope) continue;
        const tmg = duTiming(mid), mid2 = tmg.mid, count = mid2 ? duCountFn(mid2) : null, acc = /마다/.test(s) ? duAccOf(s) : null;
        // 조건: 「이 카드가 ~ 존재하는 한」은 기본 조건. 턴 / 배틀 페이즈는 판정하고, 그 밖의 조건은 직접 켜고 끈다
        const tsj = duTiming(subj); if (tsj.tfn) tmg.tfn = tmg.tfn ? ((f1, f2) => (a, b, c) => f1(a, b, c) && f2(a, b, c))(tmg.tfn, tsj.tfn) : tsj.tfn;
        let cs = ((tsj.tfn ? tsj.mid : subj) + ' ' + (count ? '' : mid2)).replace(/이 카드가 [^,、]*?존재하는 한[,、]?/g, ' ').replace(/(?:필드 위에 )?앞면 표시로 존재하는/g, ' ');
        let cond = null;
        if (/자신(?:의)? 턴(?: 동안|에는| 중| 한정)/.test(cs)) { cond = 'my'; cs = cs.replace(/자신(?:의)? 턴(?: 동안|에는| 중| 한정)/, ' '); }
        else if (/상대(?:의)? 턴(?: 동안|에는| 중| 한정)/.test(cs)) { cond = 'opp'; cs = cs.replace(/상대(?:의)? 턴(?: 동안|에는| 중| 한정)/, ' '); }
        const manual = /경우|하는 한|있는 한|동안|때|마다|만큼|배가|절반|계산시|전투를 실행/.test(cs) || (!!mid2 && !count) || !!acc;
        const fsub = subj.replace(/이 카드 이외의/g, ' ').replace(/자신|상대|필드(?: 위)?|앞면 표시로 존재하는|모든|전부|존재하는/g, ' ');
        specs.push({ type: 'stat', ks, sign, n: +mm[3], scope, whose: /상대 필드|상대(?:의)? 몬스터/.test(subj) && !/자신/.test(subj) ? 'opp' : /자신 필드|자신(?:의)? 몬스터/.test(subj) && !/상대/.test(subj) ? 'self' : 'both',
          pred: scope === 'field' ? duPred(fsub) : null, exSelf: /이 카드 이외/.test(subj), count, cond, manual, dyn: (!!mid2 && !count) || !!acc, per: tmg.per, tfn: tmg.tfn, acc, text: s, label: e.label });
      }
      // 「N이 된다」「배가 된다」「절반이 된다」
      for (const [re2, op] of [[/(공격력\s*\/\s*수비력|공격력과 수비력|공격력|수비력|레벨)(?:은|는|이)?\s*([^.]*?)(\d+)\s*(?:이|가|으로|로)?\s*(?:된다|되고|되며)/g, 'set'], [/(공격력\s*\/\s*수비력|공격력과 수비력|공격력|수비력)(?:은|는|이)?\s*([^.]*?)(?:(\d+)배|(배)|(절반))(?:이|가|으로|로)?\s*(?:된다|되고|되며)/g, 'mul']]) {
        let m2;
        while ((m2 = re2.exec(s))) {
          const sj = s.slice(0, m2.index), mid = m2[2].replace(/^[\s,、]+|[\s,、]+$/g, '').replace(/^각각$/, '');
          if (op === 'set' && /[×x]\s*$/.test(mid) === false && /배$/.test(mid)) continue;
          if (op === 'set' && /올리|내리|전투 데미지/.test(m2[2])) continue;
          const scope = /장착 몬스터|장착한 몬스터|장착하고 있는 몬스터|장착된 몬스터/.test(sj) ? 'equip' : /몬스터(?:의|는|도)?\s*$/.test(sj.replace(/[,、\s]+$/, '')) ? 'field' : /이 카드(?:의|는)?\s*[,、]?\s*$/.test(sj) ? 'self' : null;
          if (!scope) continue;
          const tm2 = duTiming(mid), midB = tm2.mid, count = op === 'set' && midB ? duCountFn(midB) : null;
          let cs = (sj + ' ' + (count ? '' : midB.replace(/원래(?: 공격력| 수비력| 수치)?(?:의)?/g, ' '))).replace(/이 카드가 [^,、]*?존재하는 한[,、]?/g, ' ').replace(/(?:필드 위에 )?앞면 표시로 존재하는/g, ' ');
          let cond = null;
          if (/자신(?:의)? 턴(?: 동안|에는| 중)/.test(cs)) { cond = 'my'; cs = cs.replace(/자신(?:의)? 턴(?: 동안|에는| 중)/, ' '); }
          else if (/상대(?:의)? 턴(?: 동안|에는| 중)/.test(cs)) { cond = 'opp'; cs = cs.replace(/상대(?:의)? 턴(?: 동안|에는| 중)/, ' '); }
          const manual = /경우|하는 한|있는 한|동안|때|마다|만큼|수치|합계|계산시|전투를 실행/.test(cs) || (op === 'set' && !!midB && !count && !/^원래/.test(midB));
          const fsub = sj.replace(/이 카드 이외의/g, ' ').replace(/자신|상대|필드(?: 위)?|앞면 표시로 존재하는|모든|전부|존재하는/g, ' ');
          specs.push({ type: 'stat', op, ks: /\/|과/.test(m2[1]) ? ['atk', 'def'] : [m2[1] === '수비력' ? 'def' : m2[1] === '레벨' ? 'lv' : 'atk'], sign: 1, n: op === 'set' ? +m2[3] : (m2[3] ? +m2[3] : m2[5] ? 0.5 : 2), scope,
            whose: /상대 필드|상대(?:의)? 몬스터/.test(sj) && !/자신/.test(sj) ? 'opp' : /자신 필드|자신(?:의)? 몬스터/.test(sj) && !/상대/.test(sj) ? 'self' : 'both', pred: scope === 'field' ? duPred(fsub) : null, exSelf: /이 카드 이외/.test(sj), count, cond, manual, dyn: op === 'set' && !!midB && !count && !/^원래/.test(midB), tfn: tm2.tfn, text: s, label: e.label });
        }
      }
    }
    for (let i = sp0; i < specs.length; i++) specs[i].pk = String(e.key || '').startsWith('P');
  }
  duSpecFix(specs);
  duCondCompile(specs);
  { const st = new Set(specs.map(x => x.text)), rt = new Set(duSumRule(c).texts || []);
    for (let i = misc.length - 1; i >= 0; i--) { const r = misc[i]; if (r.kind !== 'other') continue; if (st.has(r.text) || rt.has(r.text)) misc.splice(i, 1); else if (/카드명(?:은|을)[^.]*취급|융합 소재 몬스터 1장(?:의)?\s*대(?:신|용)/.test(r.text)) r.kind = 'treated'; else if (/＋|[^가-힣]×\s*\d|^"[^"]+"에 의해 의식 소환/.test(r.text) && !/올린다|내린다/.test(r.text)) misc.splice(i, 1); else if (!(row.ct === 'monster' && /소환/.test(r.text) && /특수 소환할 수 (?:있|없)다|소환으로(?:만|밖에)|효과로 ?밖에|제물로 바(?:친|쳐)|릴리스했을 경우에|일반 소환할 수|소환할 수 없다|특수 소환(?:한다|해야 한다)\.?$/.test(r.text) && !/할 때마다|성공했을 때|소환했을 (?:때|경우)/.test(r.text)) && (r.when = duWhen(r.text))) r.kind = 'timed'; else if (row.ct === 'monster' && /소환/.test(r.text) && /특수 소환할 수 (?:있|없)다|소환으로(?:만|밖에)|효과로 ?밖에|제물로 바(?:친|쳐)|릴리스했을 경우에|일반 소환할 수|소환할 수 없다|특수 소환(?:한다|해야 한다)\.?$/.test(r.text) && !/할 때마다|성공했을 때|소환했을 (?:때|경우)/.test(r.text)) r.kind = 'sumCond'; else r.kind = /할 수 없/.test(r.text) ? 'forbid' : 'note'; } }
  duContCache.set(c.kid, { m, specs, misc });
  return specs;
}
let duAuraMemo = null;
const duAuraClear = () => { duAuraMemo = null; };
function duAuras() {
  if (duAuraMemo) return duAuraMemo;
  const map = new Map(), locks = [];
  const applied = new Set();
  duAuraMemo = { map, locks, applied };   // 장수를 세는 동안 다시 들어와도 돌지 않도록 먼저 둔다
  if (!DU) return duAuraMemo;
  const field = duAll().filter(x => duOnField(x.z));
  const mons = field.filter(x => (x.z === 'mz' || x.z === 'emz') && x.c.face !== 'down');
  const ent = (c) => { let a = map.get(c.id); if (!a) { a = { atk: 0, def: 0, lv: 0, set: {}, mul: {}, props: {}, list: [] }; map.set(c.id, a); } return a; };
  // 소재 · 소환으로 부여된 내성
  for (const x of field) (x.c.grant || []).forEach(g => { if (g.exp && DU.turnNo >= g.exp) return; const a = ent(x.c); (a.props[g.key] = a.props[g.key] || []).push({ src: g.src, ko: g.ko, oppOnly: g.oppOnly, kinds: g.kinds, other: g.other, ctrl: x.c.ctrl, text: g.text }); });
  for (const pass of ['prop', 'stat']) for (const x of field) {
    const src = x.c; if (src.face === 'down' || src.neg || !src.kid) continue;
    const p = src.ctrl, pend = duIsPend(src), inPZ = x.z === 'st' && !!src.pz, sct = (duRow(src.kid) || {}).ct;
    const asTrapOnly = x.z === 'st' && duIsMon(src) && !src.pz && !src.eq;
    duContSpecs(src).forEach((sp, idx) => {
      if (pend && (inPZ !== !!sp.pk)) return;
      const on = src.auraOn && src.auraOn[idx];
      if ((sp.type === 'stat') !== (pass === 'stat')) return;
      if (sp.acc || sp.after || sp.matGrant || sp.sumGrant) return;
      if ((asTrapOnly || sp.asTrap) && asTrapOnly !== !!sp.asTrap) return;
      // 장착 카드로 취급되어 장착된 몬스터: 몬스터로서의 지속 효과는 적용되지 않고, 장착 카드일 때의 효과(「장착 몬스터는 …」 등)만 적용된다
      if (x.z === 'st' && duIsMon(src) && !src.pz && !!src.eq && sp.scope !== 'equip' && !/장착/.test(sp.text || '')) return;
      if (sp.type === 'lock') { if (on !== false) applied.add(src.id + ':' + idx); if (on !== false) (sp.who === 'both' ? [0, 1] : [sp.who === 'self' ? p : duOther(p)]).forEach(q => locks.push({ p: q, text: sp.text, src: duName(src), cont: true })); return; }
      if (sp.manual ? !on : on === false) return;
      if (sp.cfn && on !== true && !sp.cfn(src, p)) return;
      if (sp.cond === 'my' && DU.turn !== p) return;
      if (sp.cond === 'opp' && DU.turn === p) return;
      let tg = [];
      if (sp.scope === 'self') { if (x.z === 'mz' || x.z === 'emz') tg = [src]; }
      else if (sp.scope === 'equip') { const h = src.eq ? mons.find(y => y.c.id === src.eq) : null; if (h) tg = [h.c]; }
      else tg = mons.filter(y => (sp.whose === 'both' || (sp.whose === 'self') === (y.c.ctrl === p)) && !(sp.exSelf && y.c.id === src.id) && sp.pred(y.c)).map(y => y.c);
      if (sp.tgFn) tg = (sp.tgFn(src, p) || []).filter(Boolean);
      if (sp.tfn) tg = tg.filter(c => sp.tfn(src, p, c));
      if (tg.length) applied.add(src.id + ':' + idx);
      if (sp.type === 'prop') { tg.forEach(c => { const a = ent(c); (a.props[sp.key] = a.props[sp.key] || []).push({ src: duName(src), ko: sp.ko, once: sp.once, n: sp.n, monOnly: sp.monOnly, oppOnly: sp.oppOnly, kinds: sp.kinds, other: sp.other, ph: sp.ph, ctrl: p, text: sp.text }); }); return; }
      tg = tg.filter(c => { if (c.id === src.id) return true; const a = map.get(c.id), im = a && a.props.immune; return !(im && im.some(y => (!y.oppOnly || p !== c.ctrl) && (!y.kinds || !y.kinds.length || y.kinds.includes(sct)))); });
      const op = sp.op || 'add', v = op === 'mul' ? sp.n : sp.sign * sp.n * (sp.count ? sp.count(src, p) : 1);
      if (op === 'add' && !v && !sp.valFn) return;
      tg.forEach(c => sp.ks.forEach(k => { const a = ent(c), v0 = v; { const v = sp.valFn ? sp.valFn(c, src, p) : sp.per ? v0 * duLv(c) : v0; if (op === 'add' && !v) return; if (op === 'add') a[k] += v; else if (op === 'set') a.set[k] = v; else a.mul[k] = (a.mul[k] == null ? 1 : a.mul[k]) * v; a.list.push({ k, v, op, src: duName(src), text: sp.text }); } }));
    });
  }
  if (DU.battle) for (const id of [DU.battle.a, DU.battle.d]) { const f = id ? duFind(id) : null; if (!f || !duOnField(f.z)) continue; (duMiscHas(f.c, 'btlLock') || []).forEach(L => { if (L.atk && f.c.id !== DU.battle.a) return; locks.push({ p: duOther(f.c.ctrl), text: `상대는 데미지 스텝 종료시까지 ${L.what}를 발동할 수 없다.`, src: duName(f.c), cont: true }); }); }
  return duAuraMemo;
}
const duAuraOf = (c) => (DU && c && duAuras().map.get(c.id)) || null;

// ---------- 엑스트라 덱 소환: 소재 · 존 검사 ----------
const DU_EX = { '융합': 'fusion', '싱크로': 'synchro', '엑시즈': 'xyz', '링크': 'link' };
const DU_EXKO = { fusion: '융합', synchro: '싱크로', xyz: '엑시즈', link: '링크', ritual: '의식' };
const duExKind = (c) => { const t = duTypes(c).find(t => DU_EX[t]); return t ? DU_EX[t] : null; };
const duLinkN = (c) => String((duRow(c.kid) || {}).link || '').length;
function duMatSpec(c) {
  let t = (duRow(c.kid) || {}).text || ''; const pi = t.indexOf('【몬스터 효과】'); if (pi >= 0) t = t.slice(pi + 8);
  let line = t.split('\n')[0].trim();
  if (/다\.|[\u2460-\u2473]\s*[:：]/.test(line)) line = '';   // 첫 줄이 소재가 아니라 효과 문장인 카드 (특수한 방법으로만 나오는 몬스터)
  const slots = line.split(/\s*[＋+]\s*/).map(ph0 => {
    let min = 1, max = 1, m, ph = ph0;
    const incl = ph.match(/^(.*?)(?: 중 어느 것)?(?:를|을) 포함하는\s*(.*)$/);
    const cntSrc = incl ? incl[2] : ph;
    if ((m = cntSrc.match(/합계 (\d+)장/))) { min = max = +m[1]; }
    else if ((m = cntSrc.match(/[×x]\s*(\d+)(?:장)?( 이상)?/)) || (m = cntSrc.match(/(\d+)장( 이상)?/))) { min = +m[1]; max = m[2] ? 99 : min; }
    if ((m = cntSrc.match(/최대 (\d+)장까지/))) max = +m[1];
    let body = cntSrc.replace(/\(최대 \d+장까지\)/g, ' ').replace(/(?:각각 )?\d+장(?: 이상|씩)? 합계 \d+장/g, ' ').replace(/[×x]\s*\d+(?:장)?(?: 이상)?|\d+장(?: 이상)?/g, ' ').trim();
    const same = [], diffs = [], extra = []; let sameAny = null, each = null;
    const take = (re, fn) => { const mm = body.match(re); if (!mm) return false; body = body.replace(re, ' '); if (fn) fn(mm); return true; };
    const KEY = { '종족': 'race', '속성': 'attr', '레벨': 'lv', '랭크': 'lv', '이름': 'name', '카드명': 'name' };
    take(/종족 또는 속성이 같은/, () => { sameAny = ['race', 'attr']; });
    take(/같은 종족 \/ 속성(?:의|으로)?/, () => same.push('race', 'attr'));
    for (let g = 0; g < 3; g++) take(/같은 (종족|속성|랭크|레벨|이름)(?:의|으로)?/, (mm) => same.push(KEY[mm[1]]));
    take(/종족과 속성이 다른/, () => diffs.push('race', 'attr'));
    for (let g = 0; g < 3; g++) take(/(종족|속성|레벨|카드명|이름)이 다른/, (mm) => diffs.push(KEY[mm[1]]));
    // 어디의 몬스터인지
    take(/(자신|상대)?\s*(필드|패|묘지)\s*\/\s*(필드|패|묘지) 이외의/, (mm) => { const zs = [mm[2], mm[3]]; extra.push((c) => { const f = duFind(c.id); if (!f) return true; const z = duOnField(f.z) ? '필드' : f.z === 'hand' ? '패' : f.z === 'gy' ? '묘지' : ''; return !zs.includes(z); }); });
    take(/엑스트라 덱에서 특수 소환된/, () => extra.push((c) => duIsExtra(c) || c.fromEx || ['fusion', 'synchro', 'xyz', 'link'].includes(c.sum)));
    take(/엑스트라 몬스터 존의/, () => extra.push((c) => { const f = duFind(c.id); return !f || f.z === 'emz'; }));
    take(/(자신|상대)?\s*(필드|패|묘지)의(?: 앞면 표시)?/, (mm) => { const z = mm[2], who = mm[1]; extra.push((c) => { const f = duFind(c.id); if (!f) return true; const zz = duOnField(f.z) ? '필드' : f.z === 'hand' ? '패' : f.z === 'gy' ? '묘지' : ''; if (zz !== z) return false; if (!who) return true; const me = duFind(c.id) && DUI.matP != null ? DUI.matP : null; if (me == null) return true; const ow = duOnField(f.z) ? c.ctrl : c.own; return who === '자신' ? ow === me : ow !== me; }); });
    take(/뒷면 수비 표시/, () => extra.push((c) => c.face === 'down'));
    take(/앞면 표시/, () => extra.push((c) => c.face !== 'down'));
    take(/통상 소환된/, () => extra.push((c) => c.sum === 'ns' || c.sum === 'adv' || c.sum === 'flip' || c.sum == null && false));
    take(/이 턴에 특수 소환된/, () => extra.push((c) => c.sumTurn === DU.turnNo && c.sum && !['ns', 'adv', 'flip'].includes(c.sum)));
    take(/통상 소환할 수 없는/, () => extra.push((c) => /통상 소환할 수 없|일반 소환(?:\s*\/\s*세트)?할 수 없/.test((duRow(c.kid) || {}).text || '') || duIsExtra(c)));
    take(/엑시즈 소재를 가진/, () => extra.push((c) => (c.mats || []).length > 0));
    take(/(?:장착 카드|몬스터 카드|카드)를 장착하고 있는/, () => extra.push((c) => duAll().some(y => y.c.eq === c.id)));
    take(/("[^"]+")의 카드명이 쓰여진/, (mm) => { const n = mm[1].slice(1, -1); extra.push((c) => ((duRow(c.kid) || {}).text || '').includes('"' + n + '"')); });
    take(/원래(?:의)? 공격력이 (\d+) ?(이상|이하)인?/, (mm) => { const n = +mm[1], ge = mm[2] === '이상'; extra.push((c) => ge ? duRaw(c, 'atk') >= n : duRaw(c, 'atk') <= n); });
    take(/원래의 레벨이 (\d+) ?(이상|이하)인?/, (mm) => { const n = +mm[1], ge = mm[2] === '이상'; extra.push((c) => { const l = (duRow(c.kid) || {}).lv || 0; return duHasLv(c) && (ge ? l >= n : l <= n); }); });
    // 「A / B / C 몬스터 1장씩 합계 N장」「"A", "B", "C" 몬스터 각각 1장 이상 합계 N장」: 종류마다 1장 이상
    if (/\d+장씩 합계|각각 \d+장(?: 이상)? 합계/.test(cntSrc)) {
      const nm = [...body.matchAll(/"([^"]+)"/g)].map(x => x[1].replace(/\([^)]*\)/g, '').trim() || x[1]);
      const tl = body.match(new RegExp('((?:' + DU_TYPEW.join('|') + ')(?:\\s*\\/\\s*(?:' + DU_TYPEW.join('|') + '))+)\\s*몬스터'));
      if (nm.length > 1) each = nm.map(n => (c) => duNames(c).some(x => x.includes(n)));
      else if (tl) each = tl[1].split(/\s*\/\s*/).map(t => (c) => duTypes(c).includes(t));
    }
    const pr0 = duPred(body), pred = extra.length ? Object.assign((c) => pr0(c) && extra.every(t => t(c)), { n: pr0.n + extra.length }) : pr0;
    const left = body.replace(/\([^)]*\)/g, (x) => /또는/.test(x) ? x : ' ').replace(/"[^"]*"/g, ' ').replace(/[가-힣]+족|(?:빛|어둠|땅|물|화염|바람|신)(?= 속성|\s*\/|\s*또는)| 속성|원래 공격력과 원래 수비력이 \d+ ?인|공격력과 수비력이 \d+ ?인|공격력 \d+\s*\/\s*수비력 \d+|(?:공격력|수비력)(?:이)? \d+ ?(?:이하|이상)(?:인)?|레벨(?:이)? \d+(?:\s*\/\s*\d+)*(?: 이하| 이상)?|랭크 \d+(?: 이하| 이상)?|링크 \d+(?: 이하| 이상)?|일반|효과|융합|싱크로|엑시즈|링크|의식|펜듈럼|툰|스피릿|유니온|듀얼|리버스|튜너|토큰|몬스터나|몬스터|카드|이외의|이라는 이름이 붙은|라는 이름이 붙은|또는|이나|(?<=\s)나(?=\s)|[\/／,、·]|의|인|\s/g, '');
    return { text: ph0, named: /^"[^"]+"$/.test(body), min, max, pred, incl: incl ? duPred(incl[1].replace(/\d+장(?: 이상)?/g, ' ')) : null, diff: diffs[0] || null, diffs, same, sameAny, each, left };
  });
  return { line, slots };
}
// 소재를 조건 칸에 나눠 넣을 수 있는지 (되돌아가며 찾기)
function duMatAssign(slots, mats) {
  const cnt = slots.map(() => 0), asg = [];
  const fin = () => slots.every((s, i) => {
    if (cnt[i] < s.min) return false;
    const mine = mats.filter((_, k) => asg[k] === i);
    if (s.incl && !mine.some(s.incl)) return false;
    const key = (k) => (c) => k === 'name' ? duName(c) : k === 'lv' ? duLv(c) : k === 'attr' ? duAttrs(c).join('/') : (duRow(c.kid) || {})[k];
    for (const k of s.diffs || (s.diff ? [s.diff] : [])) if (new Set(mine.map(key(k))).size !== mine.length) return false;
    for (const k of s.same || []) if (new Set(mine.map(key(k))).size > 1) return false;
    if (s.sameAny && mine.length && !s.sameAny.some(k => new Set(mine.map(key(k))).size === 1)) return false;
    if (s.each) { const used = new Set(); const mt = (i) => { if (i === s.each.length) return true; for (let k2 = 0; k2 < mine.length; k2++) { if (used.has(k2) || !s.each[i](mine[k2])) continue; used.add(k2); if (mt(i + 1)) return true; used.delete(k2); } return false; }; if (!mt(0)) return false; }
    return true;
  });
  const go = (k) => {
    if (k === mats.length) return fin();
    for (let i = 0; i < slots.length; i++) { if (cnt[i] >= slots[i].max || !slots[i].pred(mats[k])) continue; cnt[i]++; asg[k] = i; if (go(k + 1)) return true; cnt[i]--; }
    return false;
  };
  return go(0);
}
function duMatCheck(c, kind, ids, opt) {
  const r = { err: [], warn: [] }, spec = duMatSpec(c), xs = ids.map(duFind).filter(Boolean), mats = xs.map(x => x.c);
  const need = spec.slots.reduce((a, s) => a + s.min, 0), most = spec.slots.reduce((a, s) => a + s.max, 0);
  if (!spec.line) { r.warn.push('이 카드의 소재 조건을 찾지 못했습니다. 직접 확인하세요.'); return r; }
  if (spec.slots.some(s => s.left)) r.warn.push(`소재 조건 「${spec.line}」 중 일부(${spec.slots.map(s => s.left).filter(Boolean).join(', ')})는 자동으로 확인하지 못했습니다.`);
  if (mats.length < need) r.err.push(`소재가 부족합니다. 「${spec.line}」 — 최소 ${need}장이 필요한데 ${mats.length}장을 골랐습니다.`);
  else if (mats.length > most) r.err.push(`소재가 너무 많습니다. 「${spec.line}」 — 최대 ${most}장인데 ${mats.length}장을 골랐습니다.`);
  else if (kind === 'fusion' && !duMatAssign(spec.slots, mats) && mats.some(m => duIsSub(m) && duMatAssign(spec.slots.map(s => s.named ? Object.assign({}, s, { pred: (x) => x === m || s.pred(x) }) : s), mats))) r.warn.push(`${mats.filter(duIsSub).map(m => '「' + duName(m) + '」').join(' · ')}을(를) 융합 소재 몬스터 1장의 대용으로 사용합니다. 대용은 1장까지이고, 나머지 소재는 카드에 적힌 그대로여야 합니다.`);
  else if (kind === 'synchro' && !duMatAssign(spec.slots, mats) && mats.some(m => duMiscHas(m, 'nonTuner') && (() => { duTypes.nt = m.id; try { return duMatAssign(spec.slots, mats); } finally { duTypes.nt = null; } })())) r.warn.push(`${mats.filter(m => duMiscHas(m, 'nonTuner')).map(m => '「' + duName(m) + '」').join(' · ')}을(를) 튜너 이외의 몬스터로 취급해 싱크로 소재로 합니다.`);
  else if (!duMatAssign(spec.slots, mats)) {
    const bad = mats.filter(m => !spec.slots.some(s => s.pred(m)));
    r.err.push(bad.length ? `소재 조건 「${spec.line}」에 맞지 않는 카드가 있습니다: ${bad.map(m => '「' + duName(m) + '」').join(' · ')}` : `고른 카드의 조합이 소재 조건 「${spec.line}」에 맞지 않습니다.`);
  }
  for (const x of xs) {
    r.warn.push(...duRuleWarn(x.c, 'mat'));
    if (duOnField(x.z) && x.c.face === 'down') r.err.push(`「${duName(x.c)}」: 뒷면 표시 몬스터는 ${DU_EXKO[kind]} 소재로 쓸 수 없습니다.`);
    if (kind !== 'fusion' && !duOnField(x.z) && !(opt && opt.hand && x.z === 'hand')) r.err.push(`「${duName(x.c)}」: ${DU_EXKO[kind]} 소재는 필드의 앞면 표시 몬스터여야 합니다 (${DU_ZKO[x.z]}에 있음). 카드의 효과로 허용되는 경우만 진행하세요.`);
    if (kind === 'fusion' && !duOnField(x.z) && x.z !== 'hand') r.warn.push(`「${duName(x.c)}」: ${DU_ZKO[x.z]}의 카드를 융합 소재로 쓰는 것은 그렇게 적힌 효과일 때만 가능합니다.`);
    if (kind === 'xyz' && x.c.token) r.err.push('토큰은 엑시즈 소재로 쓸 수 없습니다.');
    if ((kind === 'synchro' || kind === 'xyz') && !x.c.token && !duHasLv(x.c)) r.err.push(`「${duName(x.c)}」: 레벨이 없는 몬스터(엑시즈 · 링크)는 ${DU_EXKO[kind]} 소재로 쓸 수 없습니다.`);
  }
  if (kind === 'synchro') {
    const sum = mats.reduce((a, m) => a + duLv(m), 0), lv = duLv(c);
    if (sum !== lv) r.err.push(`소재의 레벨 합계가 ${sum}입니다. 「${duName(c)}」의 레벨 ${lv}과(와) 같아야 합니다.`);
  }
  if (kind === 'link') {
    const n = duLinkN(c);
    let sums = new Set([0]);
    for (const m of mats) { const ns = new Set(), ln = duIsLink(m) ? duLinkN(m) : 0; for (const v of sums) { ns.add(v + 1); if (ln > 1) ns.add(v + ln); } sums = ns; }
    if (!sums.has(n)) r.err.push(`링크 소재의 수가 맞지 않습니다. LINK-${n}이므로 소재 ${n}장이 필요합니다 (링크 몬스터는 1장 또는 그 링크 수만큼으로 셀 수 있습니다). 고른 카드로 만들 수 있는 수: ${[...sums].sort((a, b) => a - b).join(' / ')}`);
  }
  return r;
}
// 링크 마커가 가리키는 메인 몬스터 존. 좌표는 플레이어 1(아래쪽) 기준: 행 0 = 위쪽 플레이어, 1 = 엑스트라 몬스터 존, 2 = 아래쪽 플레이어
const DU_ARROW = { 7: [-1, -1], 8: [-1, 0], 9: [-1, 1], 4: [0, -1], 6: [0, 1], 1: [1, -1], 2: [1, 0], 3: [1, 1] };
function duLinked(p) {
  const out = new Set();
  const each = (c, row, col) => {
    if (!c || c.face === 'down' || !duIsLink(c)) return;
    for (const d of String((duRow(c.kid) || {}).link || '')) {
      const a = DU_ARROW[d]; if (!a) continue;
      const s = c.ctrl === 0 ? 1 : -1, r = row + a[0] * s, cc = col + a[1] * s;
      if (cc < 0 || cc > 4) continue;
      if (r === 2 && p === 0) out.add(cc);
      if (r === 0 && p === 1) out.add(4 - cc);
    }
  };
  DU.p[0].mz.forEach((c, i) => each(c, 2, i));
  DU.p[1].mz.forEach((c, i) => each(c, 0, 4 - i));
  DU.emz.forEach((c, j) => each(c, 1, j === 0 ? 1 : 3));
  return out;
}
// 엑스트라 덱에서 나오는 몬스터를 놓을 수 있는 존
function duExZones(c, p) {
  const fx = duFind(c.id), fromExtra = !!fx && fx.z === 'extra', zones = [], needLink = fromExtra && (duIsLink(c) || !!c.fu);
  if (fromExtra && !DU.emz.some(x => x && x.ctrl === p)) DU.emz.forEach((x, j) => { if (!x) zones.push({ z: 'emz', i: j, p }); });
  const linked = duLinked(p);
  DU.p[p].mz.forEach((x, i) => { if (!x && (!needLink || linked.has(i))) zones.push({ z: 'mz', i, p }); });
  return zones;
}
// 카드의 효과로 하는 싱크로 · 엑시즈 · 링크 소환에서 「무엇을 소재로」 하는지 읽는다.
//  예: 「이 카드와 패의 "메르피" 몬스터만을 소재로서」 「이 카드를 포함하는 자신 필드의 몬스터를 소재로서」 「그 상대 몬스터와 자신 필드의 이 카드만을 소재로서」
function duEffMats(ctx, p, ko) {
  const r = { text: '', self: null, hand: false, opp: false, handOk: () => true, errs: () => [] };
  const m = String(ctx.clause || '').match(/([^,，]*?)(만)?(?:을|를) *(?:(?:융합|싱크로|엑시즈|링크) )?소재로/);
  if (!m) return r;
  const t = m[1].replace(/^[●\u2460-\u2473:：\s]+/, '').trim(), only = !!m[2], bare = t.replace(/"[^"]*"/g, '');
  r.text = t + (m[2] || '');
  if (/이 카드/.test(bare) && !/이 카드의/.test(bare)) r.self = ctx.src;
  r.opp = /상대/.test(bare);
  const pred = (ph) => { try { const f = duObjPred(ph); return f.n ? f : null; } catch (er) { return null; } };
  const hm = t.match(/패의 ((?:"[^"]*"|[^"와과])*?몬스터)/), hp = hm ? pred(hm[1]) : null;
  if (hm) { r.hand = true; if (hp) r.handOk = hp; }
  const fm = t.match(/^(?:이 카드를 포함하는 )?자신 필드의 ((?:"[^"]*"|[^"와과])*?몬스터)$/), fp = fm && only ? pred(fm[1]) : null;
  const refs = /그|대상|선택한|링크 앞/.test(bare), fldWord = /필드/.test(bare);
  r.errs = (ids) => {
    const out = [], xs = ids.map(duFind).filter(Boolean), nm = (l) => l.map(x => '「' + duName(x.c) + '」').join(' · ');
    if (r.self != null && !ids.includes(r.self)) { const sx = duFind(r.self); out.push(`이 효과로 하는 ${ko} 소환은 「${sx ? duName(sx.c) : '이 카드'}」을(를) 소재에 포함해야 합니다 (${r.text}).`); }
    if (r.hand && only && !refs && !fldWord) { const bad = xs.filter(x => x.c.id !== r.self && !(x.z === 'hand' && r.handOk(x.c))); if (bad.length) out.push(`이 효과로는 「${r.text}」을 소재로 할 수 있습니다. 맞지 않는 카드: ${nm(bad)}`); }
    else if (r.hand) { const bad = xs.filter(x => x.z === 'hand' && x.c.id !== r.self && !r.handOk(x.c)); if (bad.length) out.push(`패에서 소재로 할 수 있는 것은 「${hm[1]}」입니다. 맞지 않는 카드: ${nm(bad)}`); }
    if (fp) { const bad = xs.filter(x => x.c.id !== r.self && !fp(x.c)); if (bad.length) out.push(`이 효과로는 「${r.text}」을 소재로 할 수 있습니다. 맞지 않는 카드: ${nm(bad)}`); }
    if (!r.opp) { const bad = xs.filter(x => duOnField(x.z) && x.c.ctrl !== p); if (bad.length) out.push(`상대 필드의 몬스터는 이 효과의 소재로 할 수 없습니다: ${nm(bad)}`); }
    return out;
  };
  return r;
}
// ctx: 카드의 효과로 하는 소환일 때 { eff: true, src: 그 효과의 카드, clause: 「…소환」 앞의 문장, done: 끝난 뒤 부를 함수 }
function duExSummon(id, kind, ctx) {
  const f = duFind(id); if (!f) { if (ctx && ctx.done) ctx.done(); return; }
  const c = f.c, p = c.own, ko = DU_EXKO[kind];
  const eff = !!(ctx && ctx.eff), mr = eff ? duEffMats(ctx, p, ko) : null, fin = (scan) => { if (ctx && ctx.done) { if (scan !== false) duTrigScan(false); ctx.done(); } else duAfter(scan); };
  const chk = duCheckSummon(c, p, 'ss', { how: kind });
  if (kind === 'ritual') { /* 의식 마법의 효과 처리 중인지는 릴리스를 고른 뒤에 확인 */ }
  else if (eff) { /* 카드의 효과로 하는 소환: 누구의 턴 · 어느 페이즈인지, 체인이 쌓여 있는지와 상관없이 효과 처리 중에 한다 */ }
  else if (kind !== 'fusion') {
    if (p !== DU.turn || !duMain()) chk.err.push(`${ko} 소환은 자신의 메인 페이즈에 합니다. (카드의 효과로 하는 ${ko} 소환이라면 그대로 진행하세요)`);
    if (DU.chain.length || DU.res) chk.err.push(`체인이 쌓여 있는 동안에는 ${ko} 소환을 시작할 수 없습니다. (효과 처리로 하는 경우만 진행하세요)`);
  } else if (!DU.res) chk.warn.push('융합 소환은 「융합」 같은 카드의 효과를 처리하면서 합니다. 그 효과를 처리하는 중인지 확인하세요.');
  const spec = duMatSpec(c);
  const pick = () => {
    DUI.pick = { title: kind === 'ritual' ? `의식 소환 「${duName(c)}」 — 릴리스할 몬스터를 고르세요 (레벨 합계 ${duLv(c)})` : `${ko} 소환 「${duName(c)}」 — 소재를 고르세요: ${spec.line || '(조건을 찾지 못함)'}${mr && mr.text ? ` · 이 효과의 소재: ${mr.text}` : ''}`, max: 12, min: 1, sel: [], many: true, cond: !!(mr && mr.hand),
      prog: (sel) => { const ms = sel.map(duFind).filter(Boolean).map(y => y.c); if (kind === 'synchro' || kind === 'ritual') return `레벨 합계 ${ms.reduce((a, m) => a + duLv(m), 0)} / ${duLv(c)} · ${ms.length}장`; if (kind === 'link') return `링크 소재 ${ms.reduce((a, m) => a + 1, 0)}장 (LINK-${duLinkN(c)})`; const need = spec.slots.reduce((a, q) => a + q.min, 0), most = spec.slots.reduce((a, q) => a + q.max, 0); return `${ms.length}장 / ${most >= 99 ? need + '장 이상' : need === most ? need + '장' : need + '~' + most + '장'}`; },
      ok: (x) => x.c.id !== c.id && ((x.c.token || duIsMon(x.c)) && ((duOnField(x.z) && (x.z === 'mz' || x.z === 'emz') && (x.c.ctrl === p || kind === 'fusion' || !!(mr && mr.opp))) || ((kind === 'fusion' || kind === 'ritual') && x.z === 'hand' && x.c.own === p))
        // 효과가 패의 몬스터를 소재로 하게 하는 경우 (무슨 카드인지 모르는 패는 지정한 뒤 고른다)
        || (!!(mr && mr.hand) && x.z === 'hand' && x.c.own === p && (!x.c.kid ? !x.c.token : duIsMon(x.c) && mr.handOk(x.c)))),
      piles: kind === 'fusion' ? ['gy', 'deck', 'ban'] : [],
      done: (ids) => duConfirm(kind === 'ritual' ? duRitualCheck(c, ids) : (() => { const r = duMatCheck(c, kind, ids, { hand: !!(mr && mr.hand) }); if (mr) r.err.push(...mr.errs(ids)); return r; })(), () => {
        duSnap();
        const xs = ids.map(duFind).filter(Boolean);
        const matK = xs.map(x => ({ id: x.c.id, kid: x.c.kid, lv: duHasLv(x.c) ? duLv(x.c) : 0 }));
        if (kind === 'xyz') {
          const stack = [];
          for (const x of xs) { const y = duRemove(x.c.id); if (!y) continue; (y.c.mats || []).forEach(mc => stack.push(mc)); if (!y.c.token) stack.push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); }
          c.mats = stack;
          duLog(`${duPN(p)}: ${xs.map(x => '「' + duName(x.c) + '」').join(' · ')}을(를) 겹쳐 엑시즈 소환.`);
        } else {
          duLog(`${duPN(p)}: ${ko} 소재 — ${xs.map(x => '「' + duName(x.c) + '」').join(' · ')}.`);
          xs.forEach(x => duSend(x.c.id, kind === 'ritual' ? 'release' : 'send', { by: p, cause: 'material', as: kind + 'Material' }));
        }
        duAuraClear();
        const place = (zn) => {
          const ok = zn ? duMove(c.id, zn.z, { p, i: zn.i, face: 'up', pos: 'atk' }) : duMove(c.id, 'mz', { p, face: 'up', pos: 'atk' });
          if (!ok) { fin(false); return; }
          const posGo = (v) => {
            c.pos = duIsLink(c) ? 'atk' : v; c.sum = kind; c.sumTurn = DU.turnNo; c.turn = DU.turnNo; c.proper = true; c.matK = matK; duGrantOnSummon(c, kind, matK, p); duAuraClear();
            duLog(`${duPN(p)}: 「${duName(c)}」을(를) ${ko} 소환.`);
            duEv('summon', c, { sub: 'special', as: ko, by: duCtrl(p) });
            if (!DU.chain.length && !DU.res) { DU.ev = { type: 'summoned', sub: 'special', ctrl: duCtrl(p), kid: c.kid }; DU.prio = DU.turn; DU.passes = 0; }
            duMsg('info', `「${duName(c)}」의 ${ko} 소환에 성공했습니다. 소환 성공시에 유발되는 효과가 있으면 「유발된 효과」에 순서대로 표시됩니다.`);
            if (DU.res) DU.res.lastSS = c.id;
            fin();
          };
          if (duIsLink(c)) posGo('atk');
          else { DUI.modal = { type: 'choice', title: `「${duName(c)}」의 표시 형식`, opts: [['atk', '앞면 공격 표시'], ['def', '앞면 수비 표시']], done: posGo }; renderDuel(); }
        };
        const zones = duExZones(c, p);
        if (!zones.length) {
          duConfirm({ err: [duIsLink(c) ? '링크 몬스터를 낼 수 있는 존이 없습니다. 엑스트라 몬스터 존이 비어 있거나, 링크 마커가 가리키는 자신의 메인 몬스터 존이 비어 있어야 합니다.' : '몬스터를 낼 수 있는 빈 존이 없습니다.'], warn: [] }, () => place(null));
        } else if (zones.length === 1) place(zones[0]);
        else { DUI.zpick = { title: `「${duName(c)}」을(를) 놓을 존을 고르세요${duIsLink(c) ? ' (엑스트라 몬스터 존 또는 링크 마커가 가리키는 존)' : ''}`, zones, done: place }; renderDuel(); }
      }) };
    renderDuel();
  };
  duConfirm(chk, pick);
}

// ---------- 카드별 행동 ----------
function duActs(x) {
  const c = x.c, A = [], row = duRow(c.kid) || {}, mon = duIsMon(c) && x.z !== 'st' && x.z !== 'fz', onF = duOnField(x.z), p = onF ? c.ctrl : c.own;
  const a = (k, label, icon, cls) => A.push({ k, label, icon, cls });
  const rule = duSumRule(c), pend = !!c.kid && duIsPend(c);
  if (!c.kid && !c.token) { a('ident', '카드 지정 (무슨 카드인지 고르기)', 'fa-magnifying-glass', 'pri'); a('deck', '덱으로 되돌리기', 'fa-layer-group'); a('del', '보드에서 지우기', 'fa-trash'); return A; }
  const effs = duEffs(c);
  // 지금 발동할 수 있는 효과만 발동 버튼으로 내고, 나머지는 이유와 함께 따로 모아 둔다
  const effBtns = () => effs.forEach((e, i) => {
    if (pend && onF && (String(e.key || '').startsWith('P') !== (x.z === 'st'))) return; if (pend && x.z === 'hand' && String(e.key || '').startsWith('P')) return;
    if (e.isAct && !(!mon && (x.z === 'hand' || (onF && c.face === 'down')))) return;
    const st = duCanAct(c, i), nm = e.isAct ? '카드의 발동' : `${e.label} 발동 · ${KIND_KO[e.kind] || ''}`;
    if (st.ok) a('eff:' + i, nm, 'fa-bolt', 'pri'); else A.push({ k: 'eff:' + i, label: nm, icon: 'fa-bolt', cls: 'off', why: st.why[0] || '' });
  });
  if (x.z === 'hand') {
    if (mon) { a('ns', `일반 소환${duTributes(c) ? ' (릴리스 ' + duTributes(c) + '장)' : ''}`, 'fa-arrow-up', 'pri'); a('mset', '세트 (뒷면 수비)', 'fa-arrow-down'); if (duTributes(c)) a('nsfree', '릴리스 없이 일반 소환', 'fa-arrow-up'); if (duTypes(c).includes('의식')) a('ex:ritual', '의식 소환 (릴리스 고르기)', 'fa-star', 'pri'); if (rule.proc.some(q => q.from.includes('hand'))) a('proc', '이 카드의 방법으로 특수 소환', 'fa-star', 'pri'); a('ss', '효과로 특수 소환', 'fa-star'); if (pend) a('pz', `펜듈럼 존에 놓기 (스케일 ${duScale(c)})`, 'fa-scale-balanced'); }
    else { a('stset', '세트', 'fa-arrow-down'); }
    if (mon && duMiscHas(c, 'setAsSpell')) a('stset', '마법 카드로 취급해 마법 & 함정 존에 세트', 'fa-arrow-down');
    effBtns();
    if (mon && c.kid) a('asST', '지속 마법 / 함정 카드로 취급해 마법 & 함정 존에 놓기', 'fa-table-cells');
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
      if (!c.token) { a('asEq', '장착 카드로 취급해 장착', 'fa-link'); a('asST', '지속 마법 / 함정 카드로 취급해 마법 & 함정 존에 놓기', 'fa-table-cells'); a('asSTo', '지속 마법 / 함정 카드로 취급해 상대의 마법 & 함정 존에 놓기', 'fa-table-cells'); }
    } else {
      effBtns();
      if (c.pz) a('psum', '펜듈럼 소환', 'fa-star', 'pri');
      if (c.face !== 'down') { a('equipTo', c.eq ? '장착 대상 바꾸기' : '장착 대상 지정', 'fa-link'); a('stat', '카운터 변경', 'fa-sliders'); a('keep', c.keep ? '처리 후 묘지로 보내기' : '처리 후에도 필드에 남기기', 'fa-thumbtack'); }
      a('destroy', '파괴', 'fa-burst'); a('send', '묘지로 보내기', 'fa-skull'); a('banish', '제외', 'fa-ban'); a('hand', '패로 되돌리기', 'fa-hand'); a('deck', '덱으로 되돌리기', 'fa-layer-group');
      if (c.face !== 'down') a('facedown', '다시 세트 (뒷면으로)', 'fa-eye-slash');
    }
  } else {
    effBtns();
    if (rule.proc.some(q => q.from.includes(x.z))) a('proc', '이 카드의 방법으로 특수 소환', 'fa-star', 'pri');
    const exk = x.z === 'extra' && mon ? duExKind(c) : null;
    if (exk) a('ex:' + exk, `${DU_EXKO[exk]} 소환 (소재 고르기)`, 'fa-star', 'pri');
    if (mon) a('ss', exk ? '효과로 특수 소환 (소재 없이)' : '특수 소환', 'fa-star', exk ? '' : 'pri'); else a('stset', '필드에 세트', 'fa-arrow-down');
    if (x.z !== 'hand') a('hand', duIsExtra(c) ? '엑스트라 덱으로' : '패에 넣기', 'fa-hand');
    if (x.z !== 'gy') a('send', '묘지로 보내기', 'fa-skull');
    if (x.z !== 'ban') { a('banish', '제외', 'fa-ban'); a('banishD', '뒷면으로 제외', 'fa-ban'); }
    if (x.z !== 'deck' && x.z !== 'extra') a('deck', duIsExtra(c) ? '엑스트라 덱으로' : '덱으로 되돌리기', 'fa-layer-group');
    if (x.z === 'gy' || x.z === 'ban') a('asMat', '엑시즈 소재로 겹치기', 'fa-layer-group');
    if (mon && c.kid) a('asST', '지속 마법 / 함정 카드로 취급해 마법 & 함정 존에 놓기', 'fa-table-cells');
  }
  if (onF && c.face !== 'down' && c.kid) a('neg', c.neg ? '효과 무효 표시 해제' : '효과 무효로 표시 (지속 효과 적용 안 함)', 'fa-ban');
  a('info', '카드 상세 · FAQ 보기', 'fa-circle-info');
  return A;
}
const DU_MANUAL = new Set(['discard', 'banish', 'banishD', 'deck', 'deckB', 'give', 'release', 'destroy', 'send', 'hand', 'ctrl', 'asEq', 'asST', 'asSTo', 'asMat', 'mat', 'detach', 'stat', 'facedown', 'neg', 'del']);
function duAct(k, id, arg) {
  const x = duFind(id); if (!x) return;
  const c = x.c, onF = duOnField(x.z), p = onF ? c.ctrl : c.own;
  DUI.sheet = null;
  if (k.startsWith('eff:')) { duActivate(id, Number(k.slice(4))); return; }
  if (k.startsWith('ex:')) { duExSummon(id, k.slice(3)); return; }
  if (k === 'pz') { duPlacePZ(id); return; }
  if (k === 'psum') { duPendSummon(p); return; }
  if (k === 'proc') { duProc(id); return; }
  if (k.startsWith('aura:')) { const i = Number(k.slice(5)), sp = duContSpecs(c)[i]; if (!sp) return; duSnap(); c.auraOn = c.auraOn || {}; const on = sp.type !== 'lock' && sp.manual && !(sp.acc || sp.after || sp.matGrant || sp.sumGrant) ? !!c.auraOn[i] : c.auraOn[i] !== false; c.auraOn[i] = !on; DUI.sheet = { id }; duAfter(false); return; }
  if (k === 'neg') { duSnap(); c.neg = !c.neg; duLog(`「${duName(c)}」: 효과 무효 ${c.neg ? '표시' : '표시 해제'}.`); duAfter(false); return; }
  if (DU_MANUAL.has(k) && !['stat', 'mat', 'asMat', 'asEq', 'asST', 'asSTo', 'ctrl'].includes(k)) duLog(`[수동 조작] ${duPN(p)}: 「${duName(c)}」 — 효과 · 코스트 처리 없이 직접 옮김.`);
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
      duConfirm(chk, () => { duSnap(); c.face = 'up'; c.pos = 'atk'; c.flipT = DU.turnNo; DU.posd[c.id] = 1; duCtrAcc({ ev: 'flip' }); duLog(`${duPN(p)}: 「${duName(c)}」을(를) 반전 소환.`); duEv('summon', c, { sub: 'flip', by: duCtrl(p) }); DU.ev = { type: 'summoned', sub: 'flip', ctrl: duCtrl(p), kid: c.kid }; duAfter(); });
      return;
    }
    case 'ss': duSnap(); duSpecial(id, p, null); return;
    case 'stset': {
      const chk = { err: [], warn: [] };
      if (x.z === 'hand' && (p !== DU.turn || !duMain())) chk.err.push('마법 · 함정의 세트는 자신의 메인 페이즈에만 할 수 있습니다.');
      chk.err.push(...duLockCheck(p, 'set', c, x.z));
      duConfirm(chk, () => { const row = duRow(c.kid) || {}; const put = (zn) => { duSnap(); if (duMove(id, row.prop === 'field' ? 'fz' : 'st', { p, i: zn ? zn.i : undefined, face: 'down' })) duLog(`${duPN(p)}: 마법 / 함정 카드 1장 세트.`); duAfter(false); }; if (row.prop === 'field') put(null); else duZoneAsk(c, p, 'st', put); });
      return;
    }
    case 'attack': duAttack(id); return;
    case 'pos': {
      const chk = { err: [], warn: [] };
      if (p !== DU.turn || !duMain()) chk.err.push('표시 형식 변경은 자신의 메인 페이즈에만 할 수 있습니다.');
      chk.warn.push(...duRuleWarn(c, 'pos'));
      if (duProp(c, 'noPos')) chk.err.push(`「${duName(c)}」은(는) 표시 형식을 변경할 수 없습니다 (${duProp(c, 'noPos').map(y => y.src).join(' · ')}).`);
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
    case 'detach': {
      const rm = (ids) => { duSnap(); ids.forEach(mid => { const i = c.mats.findIndex(y => y.id === mid); if (i < 0) return; const mc = c.mats.splice(i, 1)[0]; DU.p[mc.own].gy.push(mc); duLog(`「${duName(c)}」의 엑시즈 소재 「${duName(mc)}」 제거.`); duEv('gy', mc, { fromField: false }); }); duAfter(); };
      if (c.mats.length > 1) duMatPick(c, 1, '제거할 엑시즈 소재', rm); else rm([c.mats[0].id]);
      return;
    }
    case 'mat': DUI.pick = { title: `「${duName(c)}」 아래에 겹칠 카드를 고르세요`, max: 9, min: 1, sel: [], ok: (y) => y.c.id !== id && y.z !== 'deck' && y.z !== 'extra' && !!y.c.kid, piles: ['gy', 'ban'], done: (ids) => { duSnap(); ids.forEach(t => { const y = duRemove(t); if (!y) return; (y.c.mats || []).forEach(mc => (c.mats = c.mats || []).push(mc)); (c.mats = c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); }); duLog(`「${duName(c)}」: 엑시즈 소재 ${ids.length}장 겹침.`); duAfter(false); } }; renderDuel(); return;
    case 'asMat': DUI.pick = { title: '어느 엑시즈 몬스터의 소재로 할까요?', max: 1, min: 1, sel: [], ok: (y) => (y.z === 'mz' || y.z === 'emz') && duIsXyz(y.c), done: (ids) => { duSnap(); const h = duFind(ids[0]), y = duRemove(id); if (h && y) { (h.c.mats = h.c.mats || []).push({ id: y.c.id, kid: y.c.kid, own: y.c.own, ctrl: y.c.own, face: 'up', pos: 'atk' }); duLog(`「${duName(h.c)}」: 「${duName(c)}」을(를) 엑시즈 소재로.`); } duAfter(false); } }; renderDuel(); return;
    case 'equipTo': case 'asEq': DUI.pick = { title: '장착할 몬스터를 고르세요', max: 1, min: 1, sel: [], ok: (y) => (y.z === 'mz' || y.z === 'emz') && y.c.face !== 'down' && y.c.id !== id, done: (ids) => { duSnap(); const fin = () => { c.eq = ids[0]; const h = duFind(ids[0]); duLog(`「${duName(c)}」을(를) 「${h ? duName(h.c) : ''}」에 장착.`); duAfter(false); }; if (k === 'asEq') duPutST(id, p, { face: 'up' }, (ok) => { if (!ok) { duAfter(false); return; } c.asSpell = true; fin(); }); else fin(); } }; renderDuel(); return;
    case 'asST': case 'asSTo': { const q = k === 'asSTo' ? duOther(p) : p; duSnap(); duPutST(id, q, { face: 'up' }, (ok) => { if (ok) { c.asSpell = true; delete c.eq; duLog(`「${duName(c)}」을(를) 지속 마법 / 함정 카드로 취급해 ${duPN(q)}의 마법 & 함정 존에 앞면 표시로 놓음.`); } duAuraClear(); duAfter(false); }); return; }
    case 'info': goCard(c.kid); return;
    default: if (simple[k]) { const rc2 = duResCtx(); if (k === 'destroy' && onF && rc2 && (duPropHit(c, 'noED', rc2) || duPropHit(c, 'immune', rc2))) { duConfirm({ err: [`「${duName(c)}」은(는) 「${rc2.name}」의 효과로는 파괴되지 않습니다 (${(duPropHit(c, 'noED', rc2) || duPropHit(c, 'immune', rc2)).map(y => y.src + ': ' + y.ko).join(' · ')}).`], warn: [] }, () => { duSnap(); duSend(id, 'destroy', {}); duAfter(); }); return; } if (k === 'destroy' && onF && !rc2 && duProp(c, 'noED')) duMsg('warn', `「${duName(c)}」에는 「효과로는 파괴되지 않는다」가 적용 중입니다 (${duProp(c, 'noED').map(y => y.src).join(' · ')}). 그 효과가 막는 파괴인지 확인하세요.`); if (k === 'release' && onF) duRuleWarn(c, 'release').forEach(t => duMsg('warn', t)); if (k === 'release' && onF && duMiscHas(c, 'noRelease')) { duConfirm({ err: [`「${duName(c)}」은(는) 릴리스할 수 없습니다.`], warn: [] }, () => { duSnap(); duSend(id, 'release', {}); duAfter(); }); return; } if (k === 'destroy' && onF) { duSnap(); duDestroy(id, arg != null ? arg : undefined, 'effect', () => duAfter()); return; } duSnap(); duSend(id, simple[k], { by: arg != null ? arg : undefined }); duAfter(); }
  }
}

// ---------- 화면 ----------
const duSearch = (q) => {
  q = String(q || '').trim(); if (!q || !DK.db) return [];
  const choOnly = /^[ㄱ-ㅎ]+$/.test(q.replace(/\s/g, '')), nq = choOnly ? q.replace(/\s/g, '') : norm(q);
  return DK.db.filter(c => choOnly ? c.cho.includes(nq) : c.nk.includes(nq)).sort((a, b) => (a.nk.startsWith(nq) ? 0 : 1) - (b.nk.startsWith(nq) ? 0 : 1) || a.name.length - b.name.length).slice(0, 24);
};
// 지금 발동할 수 있는 효과가 있는 카드인가 (그릴 때마다 한 번만 계산)
let duActMemo = new Map();
function duHasAct(c, x) {
  if (!c.kid || DU.res) return false;
  if (duActMemo.has(c.id)) return duActMemo.get(c.id);
  let ok = false;
  try { const mon = duIsMon(c) && x.z !== 'st' && x.z !== 'fz', onF = duOnField(x.z), pend = duIsPend(c); ok = duEffs(c).some((e, i) => { if (pend && onF && (String(e.key || '').startsWith('P') !== (x.z === 'st'))) return false; if (pend && x.z === 'hand' && String(e.key || '').startsWith('P')) return false; if (e.isAct && !(!mon && (x.z === 'hand' || (onF && c.face === 'down')))) return false; return duCanAct(c, i).ok; }); } catch (e) { ok = false; }
  duActMemo.set(c.id, ok); return ok;
}
function duCardHtml(c, x, opt = {}) {
  const row = duRow(c.kid), img = row ? dkImg(row) : '', hidden = DU.hide && (duOnField(x.z) ? c.ctrl : c.own) !== DU.pov && (x.z === 'hand' || c.face === 'down') && !(x.z === 'hand' && duRevealed(c.own));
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
  if (c.pz && !hidden) badge.push(`<span class="absolute bottom-0 inset-x-0 text-center text-[9px] font-black leading-3 bg-sky-900/90 text-sky-100 rounded-b">스케일 ${duScale(c)}</span>`);
  if (!hidden && !down && duOnField(x.z) && c.kid && duPropKo(c).length) badge.push('<span class="absolute top-3 left-0 text-[8px] px-0.5 bg-sky-700 text-white rounded"><i class="fa-solid fa-shield-halved"></i></span>');
  if ((x.z === 'mz' || x.z === 'emz') && mon && !down && !hidden) badge.push(`<span class="absolute bottom-0 inset-x-0 text-center text-[9px] font-black leading-3 bg-black/75 ${(c.mod && (c.mod.atk || c.mod.def)) || duAuraOf(c) ? 'text-amber-300' : 'text-white'} rounded-b">${duStat(c, 'atk')}${duIsLink(c) ? '' : '/' + duStat(c, 'def')}</span>`);
  if (down && !hidden) badge.push('<span class="absolute top-0 left-0 text-[8px] font-bold px-0.5 bg-black/80 text-slate-300 rounded">뒷면</span>');
  if (!hidden && (x.z === 'hand' || duOnField(x.z)) && duHasAct(c, x)) badge.push('<span class="absolute -top-1 -left-1 w-4 h-4 rounded-full bg-emerald-400 text-ink-900 text-[9px] font-black leading-4 text-center shadow" title="지금 발동할 수 있는 효과가 있습니다"><i class="fa-solid fa-bolt"></i></span>');
  if (cl >= 0) badge.push(`<span class="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-ink-900 text-[10px] font-black leading-4 text-center">${cl + 1}</span>`);
  if ((c.mats || []).length) badge.push(`<span class="absolute top-0 right-0 text-[8px] font-bold px-0.5 bg-slate-950/90 text-white rounded">소재 ${c.mats.length}</span>`);
  if (c.ctr) badge.push(`<span class="absolute top-3 left-0 text-[8px] font-bold px-0.5 bg-violet-600 text-white rounded">C${c.ctr}</span>`);
  if (c.eq) badge.push('<span class="absolute top-3 right-0 text-[8px] px-0.5 bg-emerald-700 text-white rounded"><i class="fa-solid fa-link"></i></span>');
  const under = duOnField(x.z) && (c.mats || []).length ? c.mats.slice(0, 5).map((mc, k, arr) => { const d = (arr.length - k) * 4, r2 = duRow(mc.kid), im = r2 ? dkImg(r2) : ''; return `<span class="absolute inset-0 rounded border border-slate-400/70 bg-slate-800 overflow-hidden pointer-events-none" style="transform:translate(${d}px,${-d}px)">${im ? `<img src="${im}" alt="" loading="lazy" class="w-full h-full object-cover opacity-80">` : ''}</span>`; }).join('') : '';
  return `<button type="button" data-du="card" data-id="${c.id}" class="relative block ${opt.cls || 'w-full h-full md:w-auto md:aspect-[3/4]'} ${ring} rounded ${def ? 'rotate-90 scale-[0.8]' : ''}" title="${hidden ? '' : esc(duName(c)) + ((c.mats || []).length ? ' — 엑시즈 소재: ' + c.mats.map(mc => esc(duName(mc))).join(', ') : '')}">${under}<span class="relative block w-full h-full">${face}</span>${badge.join('')}</button>`;
}
function duZoneHtml(p, z, i) {
  const c = z === 'emz' ? DU.emz[i] : z === 'fz' ? DU.p[p].fz : DU.p[p][z][i];
  const lab = z === 'fz' ? '필드' : z === 'emz' ? 'EX' : '';
  const bg = z === 'mz' || z === 'emz' ? 'bg-orange-950/30 border-orange-900/50' : z === 'fz' ? 'bg-emerald-950/40 border-emerald-900/50' : 'bg-teal-950/30 border-teal-900/50';
  const zp = !c && DUI.zpick && DUI.zpick.zones.some(q => q.z === z && q.i === i && (z === 'emz' || q.p === p));
  return `<div class="relative aspect-[3/4] md:aspect-square rounded border ${bg} ${zp ? 'ring-2 ring-emerald-400 animate-pulse' : ''} flex items-center justify-center">${c ? duCardHtml(c, { c, p: z === 'emz' ? c.ctrl : p, z, i }) : `<button type="button" data-du="zone" data-p="${p}" data-z="${z}" data-i="${i}" class="w-full h-full text-[9px] ${zp ? 'text-emerald-300' : 'text-slate-700'} font-bold">${zp ? '여기' : lab}</button>`}</div>`;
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
  if (DU.ev && DU.ev.type === 'summoned' && !DU.chain.length && !DU.res && !DU.battle) {
    const pend = DUI.trig.some(t => !t.missed);
    out.push(`<div class="rounded-xl border border-sky-800 bg-[#0f1f2e] p-2.5 flex items-center gap-2"><i class="fa-solid fa-star text-sky-300"></i><span class="text-xs text-slate-100 flex-1 break-keep">소환 성공 직후입니다. ${pend ? '소환으로 유발된 효과를 먼저 체인에 올리세요.' : '이 소환에 대응해 발동할 카드 · 효과(상대 포함)가 있으면 지금 발동하고, 없으면 「대응 없음」을 누르세요. 그 뒤에 기동 효과 · 일반 마법을 쓸 수 있습니다.'}</span>${pend ? '' : '<button type="button" data-du="pass" class="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-black">대응 없음</button>'}</div>`);
  }
  if (DU.battle && !DU.chain.length && !DU.res) {
    const a = duFind(DU.battle.a), d = DU.battle.d ? duFind(DU.battle.d) : null;
    out.push(`<div class="rounded-xl border border-rose-800 bg-[#2a0f17] p-2.5 flex items-center gap-2"><i class="fa-solid fa-hand-fist text-rose-400"></i><span class="text-xs text-slate-100 flex-1 break-keep">공격: 「${a ? esc(duName(a.c)) : '?'}」 → ${d ? '「' + esc(d.c.face === 'down' ? '뒷면 몬스터' : duName(d.c)) + '」' : '직접 공격'}</span>
      <button type="button" data-du="${DU.battle.step === 'dmg' ? 'calc' : 'dmgstep'}" class="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black">${DU.battle.step === 'dmg' ? '데미지 계산' : '데미지 스텝으로'}</button><button type="button" data-du="noatk" class="px-2 py-1.5 rounded-lg bg-slate-700 text-slate-200 text-xs font-bold">공격 취소</button></div>`);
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
      const l = DU.chain[R.i], steps = duSteps(), f = duFind(l.cid), e = l.synth ? { text: l.synth } : (f ? duEffs(f.c)[l.eff] : null);
      ctl = `<div class="mt-2 rounded-lg bg-slate-900/80 border border-amber-600/50 p-2.5">
        <p class="text-xs font-black text-amber-300 mb-1">체인 ${R.i + 1} 처리: 「${esc(l.name)}」 ${esc(l.label)}</p>
        ${e ? `<p class="text-[11px] text-slate-300 leading-relaxed break-keep mb-1.5">${esc(e.text)}</p>` : ''}
        ${R.st[R.i].s !== 'ok' ? '<p class="text-[11px] text-rose-300 mb-1.5">이 효과는 적용되지 않습니다. 필요한 처리가 있으면 보드에서 직접 옮기세요.</p>' : ''}
        ${steps.choose ? '<p class="text-[11px] text-amber-200 mb-1">여러 효과 중 하나를 고르는 카드입니다. 고른 효과에 해당하는 단계만 누르세요.</p>' : ''}
        ${steps.length ? `<div class="flex flex-col gap-1 mb-2">${steps.map((s, i) => `<button type="button" data-du="step" data-i="${i}" ${s.done ? 'disabled' : ''} class="text-left px-2 py-1.5 rounded text-[11px] font-bold ${s.done ? 'bg-slate-800 text-slate-500 line-through' : 'bg-emerald-900/60 text-emerald-100 border border-emerald-700'}"><i class="fa-solid ${s.done ? 'fa-check' : s.auto ? 'fa-play' : 'fa-hand-pointer'} mr-1"></i>${esc(s.label)}${s.src === 'file' ? '<span class="ml-1 px-1 rounded bg-sky-900 text-sky-200 text-[9px] font-black align-middle" title="효과 정리 파일로 처리">파일</span>' : ''}</button>`).join('')}</div>` : (R.st[R.i].s === 'ok' ? '<p class="text-[11px] text-slate-400 mb-2">자동으로 처리할 수 있는 부분을 찾지 못했습니다. 효과 텍스트대로 보드의 카드를 직접 옮긴 뒤 다음으로 넘어가세요.</p>' : '')}
        <div class="flex gap-2">${steps.choose ? '' : steps.some(s => !s.done) ? '<button type="button" data-du="stepall" class="flex-1 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-black">제안대로 처리</button>' : ''}<button type="button" data-du="resnext" class="flex-1 px-3 py-2 rounded-lg bg-amber-500 text-ink-900 text-xs font-black">${R.i > 0 ? '다음 (체인 ' + R.i + ')' : '체인 처리 끝'}</button></div></div>`;
    }
    out.push(`<div class="rounded-xl border border-amber-700/60 bg-ink-800 p-2.5"><p class="text-xs font-black text-amber-400 mb-1.5"><i class="fa-solid fa-link mr-1"></i>체인 ${R ? '처리 중' : '(발동 순서)'}</p>${R ? ctl.replace('class="mt-2 ', 'class="mb-2 ') : ''}<div class="flex flex-col gap-1">${links}</div>${R ? '' : ctl}</div>`);
  }
  if ((DUI.rules || []).length && !DU.res) {
    DUI.rules = DUI.rules.filter(r => !!duFind(r.cid));
    if (DUI.rules.length) out.push(`<div class="rounded-xl border border-sky-700/60 bg-[#0f1f33] p-2.5"><p class="text-xs font-black text-sky-300"><i class="fa-solid fa-gavel mr-1"></i>처리할 효과 · 체인 블록을 만들지 않음</p><p class="text-[11px] text-slate-400 break-keep mb-1">지금 일어난 일에 해당하는 효과입니다. 「처리」를 누르면 텍스트에서 읽은 처리가 버튼으로 나옵니다.</p>${DUI.rules.map((r, i) => { const x = duFind(r.cid); return `<div class="flex items-start gap-2 px-2 py-1.5 mt-1 rounded-lg bg-slate-800/70 border border-slate-700"><div class="flex-1 min-w-0"><p class="text-xs font-bold text-white break-keep">「${esc(duName(x.c))}」 <span class="text-slate-400 font-normal">${esc(duPN(r.p))}</span></p><p class="text-[11px] text-slate-300 break-keep">${esc(r.text)}</p></div><button type="button" data-du="rule" data-i="${i}" class="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-black">처리</button><button type="button" data-du="ruleskip" data-i="${i}" class="px-2 py-1.5 rounded-lg bg-slate-700 text-slate-300 text-xs font-bold">넘김</button></div>`; }).join('')}</div>`);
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
function duContHtml(x) {
  const c = x.c, out = [];
  if (!duOnField(x.z) || c.face === 'down' || !c.kid) return '';
  if (x.z === 'mz' || x.z === 'emz') {
    const a = duAuraOf(c), fm = (v) => (v > 0 ? '+' : '') + v;
    const line = (k, ko) => { const m = (c.mod && c.mod[k]) || {}, parts = ['원래 ' + duBase(c, k)]; if (m.set != null) parts.push('= ' + m.set); if (m.tset != null) parts.push('턴 종료시까지 = ' + m.tset); if (m.d) parts.push('효과 ' + fm(m.d)); if (m.t) parts.push('턴 종료시까지 ' + fm(m.t)); if (a) a.list.filter(y => y.k === k).forEach(y => parts.push(`「${esc(y.src)}」 ${y.op === 'set' ? '= ' + y.v : y.op === 'mul' ? '× ' + y.v : fm(y.v)}`)); return parts.length > 1 ? `<p class="text-[11px] text-slate-300 break-keep">${ko} <b class="text-amber-300">${k === 'lv' ? duLv(c) : duStat(c, k)}</b> <span class="text-slate-500">(${parts.join(' · ')})</span></p>` : ''; };
    const h = line('atk', '공격력') + (duIsLink(c) ? '' : line('def', '수비력')) + line('lv', duIsXyz(c) ? '랭크' : '레벨');
    if (h) out.push(h);
  }
  duPropKo(c).forEach(q => out.push(`<p class="text-[11px] text-sky-200 break-keep"><i class="fa-solid fa-shield-halved mr-1"></i>${esc(q.ko)}${q.once ? ' (1턴에 1번)' : ''} <span class="text-slate-500">(${esc(q.src)})</span></p>`));
  const specs = duContSpecs(c);
  if (c.neg) out.push('<p class="text-[11px] text-rose-300 font-bold">효과 무효로 표시됨 — 이 카드의 지속 효과는 적용하지 않습니다.</p>');
  else specs.forEach((sp, i) => {
    const cur = c.auraOn && c.auraOn[i], auto2 = !!(sp.acc || sp.after || sp.matGrant || sp.sumGrant), on = sp.type !== 'lock' && sp.manual && !auto2 ? !!cur : cur !== false, live = on && duAuras().applied.has(c.id + ':' + i), lit = on && (live || auto2);
    out.push(`<button type="button" data-du="act" data-k="aura:${i}" data-id="${c.id}" class="w-full text-left px-2 py-1.5 rounded-lg border ${lit ? 'border-emerald-600 bg-emerald-950/50' : 'border-slate-600 bg-slate-800'} mt-1"><span class="text-[10px] font-black ${lit ? 'text-emerald-300' : 'text-slate-400'}"><i class="fa-solid ${on ? 'fa-toggle-on' : 'fa-toggle-off'} mr-1"></i>${sp.acc ? '누적 효과 (일어날 때마다 자동 반영)' : sp.after ? '전투 뒤 자동 반영' : sp.matGrant ? '싱크로 소재로 쓰이면 자동 부여' : sp.sumGrant ? '소환하면 자동 부여' : sp.type === 'lock' ? '행동 제한' : sp.type === 'prop' ? (sp.manual ? '조건부 · ' : '') + sp.ko : sp.manual ? '조건부 지속 효과' : '지속 효과'} · ${!on ? (sp.manual && !auto2 ? '조건을 만족하면 눌러서 적용' : '꺼짐') : auto2 ? '때가 되면 자동 반영' : live ? '적용 중' : '지금은 적용되지 않음 (조건 불충족 · 적용 대상 없음)'}</span><br><span class="text-[11px] text-slate-200 break-keep">${esc(sp.text)}</span></button>`);
  });
  duMisc(c).forEach((r, ri) => { const man = ['timed', 'forbid', 'note', 'other'].includes(r.kind); out.push(`<div class="text-[11px] mt-1 px-2 py-1.5 rounded-lg border ${man ? 'border-sky-900 bg-slate-900/60' : 'border-emerald-800 bg-emerald-950/40'} break-keep flex items-start gap-2"><p class="flex-1 min-w-0"><span class="text-[10px] font-black ${man ? 'text-sky-300' : 'text-emerald-300'}">${c.neg ? '무효' : r.kind === 'timed' ? '그 시점이 되면 처리 안내' : r.kind === 'forbid' ? '해당 행동을 할 때 경고' : r.kind === 'note' || r.kind === 'other' ? '필요할 때 「처리」로 실행' : r.kind === 'sumCond' ? '소환 조건 · 특수 소환할 때 안내' : '자동 적용'}</span><br><span class="text-slate-200">${esc(r.text)}</span></p>${man && r.kind !== 'forbid' && !c.neg ? `<button type="button" data-du="ruledo" data-id="${c.id}" data-i="${ri}" class="shrink-0 px-2 py-1 rounded-lg bg-sky-700 text-white text-[10px] font-black">처리</button>` : ''}</div>`); });
  return out.length ? `<div class="mb-2">${out.join('')}</div>` : '';
}
function duMatPick(host, n, title, done) {
  DUI.modal = { type: 'pick2', title: `「${duName(host)}」 — ${title} ${n}개를 고르세요`, items: (host.mats || []).map(y => ({ id: y.id, label: duName(y) })), n, sel: [], done };
  renderDuel();
}
function duSheetHtml() {
  const sh = DUI.sheet; if (!sh) return '';
  const x = duFind(sh.id); if (!x) { DUI.sheet = null; return ''; }
  const c = x.c, row = duRow(c.kid), acts = duActs(x);
  const head = c.token ? esc(c.name) : row ? `${esc(row.name)} <span class="text-[11px] text-slate-400 font-normal">${esc(dkType(row))}${row.ct === 'monster' ? ' · ' + (row.atk ?? '?') + (row.def != null && !duIsLink(c) ? '/' + row.def : '') : ''}</span>` : '모르는 카드';
  return `<div data-du="sheetbg" class="fixed inset-0 z-50 bg-black/50 flex items-end justify-center"><div class="w-full max-w-2xl max-h-[78vh] overflow-y-auto rounded-t-2xl bg-ink-800 border-t border-slate-600 p-3 pb-6" data-du="noop">
    <div class="flex items-start gap-2 mb-2"><p class="flex-1 text-sm font-black text-white break-keep">${head}<br><span class="text-[11px] text-slate-400 font-normal">${esc(duPN(duOnField(x.z) ? c.ctrl : c.own))}의 ${DU_ZKO[x.z]}</span></p><button type="button" data-du="sheetx" class="w-8 h-8 rounded-full bg-slate-700 text-slate-200"><i class="fa-solid fa-xmark"></i></button></div>
    ${duContHtml(x)}
    ${(() => { const R = duSumRule(c); const st = [c.proper && duSumRule(c).needProper ? '<p class="text-[11px] text-emerald-300">정규 소환됨 — 묘지 · 제외 상태에서 효과로 특수 소환할 수 있습니다.</p>' : '', c.fu ? '<p class="text-[11px] text-sky-300">엑스트라 덱에 앞면 표시로 있음 (펜듈럼 소환 가능)</p>' : ''].join(''); return (R.texts && R.texts.length ? `<div class="mb-2 rounded-lg border border-rose-900/60 bg-rose-950/30 p-2"><p class="text-[10px] font-black text-rose-300 mb-0.5">소환 조건</p>${R.texts.map(t => `<p class="text-[11px] text-slate-200 break-keep">${esc(t)}</p>`).join('')}</div>` : '') + st; })()}
    ${row && row.text ? `<details class="mb-2"><summary class="text-[11px] text-amber-300 font-bold cursor-pointer">효과 텍스트 보기</summary><p class="text-[12px] text-slate-200 leading-relaxed break-keep mt-1 whitespace-pre-line">${esc(row.text)}</p></details>` : ''}
    ${(c.mats || []).length ? `<p class="text-[11px] text-slate-300 mb-2">엑시즈 소재: ${c.mats.map(m => '「' + esc(duName(m)) + '」').join(' · ')}</p>` : ''}
    <div class="grid grid-cols-2 gap-1.5">${acts.filter(a => a.cls !== 'off' && !DU_MANUAL.has(a.k)).map(a => `<button type="button" data-du="act" data-k="${a.k}" data-id="${c.id}" class="text-left px-2.5 py-2.5 rounded-lg text-xs font-bold break-keep ${a.cls === 'pri' ? 'bg-amber-500 text-ink-900 col-span-2' : 'bg-slate-700 text-slate-100'}"><i class="fa-solid ${a.icon} mr-1.5"></i>${esc(a.label)}</button>`).join('')}</div>
    ${acts.some(a => DU_MANUAL.has(a.k)) ? `<details class="mt-2" ${DUI.manOpen ? 'open' : ''}><summary class="text-[11px] text-slate-400 font-bold cursor-pointer">수동 조작 — 효과 · 코스트 없이 카드를 직접 옮기기 (기록 · 정정용)</summary><p class="mt-1 text-[10px] text-amber-300/90 break-keep">룰에서는 효과나 코스트 없이 카드를 버리거나 옮길 수 없습니다. 앱이 자동으로 처리하지 못한 효과를 직접 반영하거나 입력을 바로잡을 때만 쓰세요.</p><div class="mt-1.5 grid grid-cols-2 gap-1.5">${acts.filter(a => DU_MANUAL.has(a.k)).map(a => `<button type="button" data-du="act" data-k="${a.k}" data-id="${c.id}" class="text-left px-2.5 py-2.5 rounded-lg text-xs font-bold break-keep ${a.cls === 'pri' ? 'bg-amber-500 text-ink-900 col-span-2' : 'bg-slate-700 text-slate-100'}"><i class="fa-solid ${a.icon} mr-1.5"></i>${esc(a.label)}</button>`).join('')}</div></details>` : ''}
    ${acts.some(a => a.cls === 'off') ? `<details class="mt-2"><summary class="text-[11px] text-slate-400 font-bold cursor-pointer">지금은 발동할 수 없는 효과 ${acts.filter(a => a.cls === 'off').length}개 (이유 보기)</summary>${acts.filter(a => a.cls === 'off').map(a => `<div class="mt-1 px-2 py-1.5 rounded-lg bg-slate-900/70 border border-slate-700 flex items-start gap-2"><p class="flex-1 min-w-0 text-[11px] break-keep"><span class="font-black text-slate-300">${esc(a.label)}</span><br><span class="text-rose-300">${esc(a.why)}</span></p><button type="button" data-du="act" data-k="${a.k}" data-id="${c.id}" class="shrink-0 px-2 py-1 rounded-lg bg-slate-700 text-slate-300 text-[10px] font-bold">그래도 발동</button></div>`).join('')}</details>` : ''}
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
    '<button type="button" data-du="mx" class="flex-1 px-3 py-2.5 rounded-lg bg-slate-700 text-white text-xs font-black">취소</button><button type="button" data-du="mgo" class="flex-1 px-3 py-2.5 rounded-lg ' + (m.okLabel ? 'bg-sky-600' : 'bg-rose-600') + ' text-white text-xs font-black">' + (m.okLabel || '그래도 진행') + '</button>');
  if (m.type === 'conts') { const L = duAllCont(); return wrap(`필드에 적용 중인 지속 효과 (${L.length})`, L.length ? L.map(r => `<div class="mb-1.5 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700"><p class="text-[10px] font-black ${/안내|경고|직접 실행/.test(r.how) ? 'text-sky-300' : /무효/.test(r.how) ? 'text-rose-300' : /적용되지 않음|꺼짐/.test(r.how) ? 'text-slate-400' : 'text-emerald-300'}">「${esc(duName(r.c))}」 · ${esc(duPN(r.c.ctrl))} · ${r.how}</p><p class="text-[11px] text-slate-200 break-keep">${esc(r.text)}</p></div>`).join('') : '<p class="text-xs text-slate-500">앞면 표시 카드의 지속 효과가 없습니다.</p>'); }
  if (m.type === 'pick2') return wrap(m.title, `<div class="flex flex-col gap-1.5">${m.items.map(o => `<button type="button" data-du="p2" data-id="${o.id}" class="text-left px-3 py-2.5 rounded-lg text-sm font-bold ${m.sel.includes(o.id) ? 'bg-amber-500 text-ink-900' : 'bg-slate-700 text-white'}">${esc(o.label)}</button>`).join('')}</div>`, `<button type="button" data-du="p2ok" ${m.sel.length === m.n ? '' : 'disabled'} class="flex-1 px-3 py-2.5 rounded-lg ${m.sel.length === m.n ? 'bg-amber-500 text-ink-900' : 'bg-slate-700 text-slate-500'} text-xs font-black">확인 (${m.sel.length}/${m.n})</button>`);
  if (m.type === 'choice') return wrap(m.title, `<div class="flex flex-col gap-1.5">${m.opts.map(o => `<button type="button" data-du="mopt" data-v="${o[0]}" class="px-3 py-3 rounded-lg bg-slate-700 text-white text-sm font-bold">${esc(o[1])}</button>`).join('')}</div>`);
  if (m.type === 'search') {
    const res = duSearch(m.q);
    return wrap(m.title, `<input data-dum="q" value="${esc(m.q || '')}" placeholder="카드명 · 초성" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2" autocomplete="off">
      <div class="flex flex-col gap-1" id="duRes">${res.map(c => cardRow(esc(c.name), esc(dkType(c)), `data-du="mkid" data-kid="${c.kid}"`)).join('') || '<p class="text-xs text-slate-500">카드 이름을 입력하세요.</p>'}</div>`);
  }
  if (m.type === 'pile') {
    const items = (m.both ? [0, 1] : [m.p]).flatMap(pp => m.zones.flatMap(z => DU.p[pp][z].map(c => ({ c, z })))).filter(x => (!m.q || !x.c.kid || norm(duName(x.c)).includes(norm(m.q))) && (!m.ok || m.ok(x.c)));
    const res = (m.q ? duSearch(m.q) : []).filter(r => !m.ok || m.ok({ id: -1, kid: r.kid }));
    const canAdd = !m.browse || true;
    return wrap(`${m.title} · ${duPN(m.p)}`, `<input data-dum="q" value="${esc(m.q || '')}" placeholder="이름으로 찾기 · 목록에 없으면 검색해서 추가" class="w-full px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-600 text-sm text-white mb-2" autocomplete="off">
      <div class="flex flex-col gap-1" id="duRes">${items.map(x => cardRow(esc(duName(x.c)), DU_ZKO[x.z] + (x.c.face === 'down' ? ' · 뒷면' : '') + (x.c.fu ? ' · 앞면 표시' : '') + ((x.z === 'gy' || x.z === 'ban') && duHasAct(x.c, x) ? ' · ⚡ 지금 발동할 수 있는 효과 있음' : ''), `data-du="mcard" data-id="${x.c.id}"`, m.sel.includes(x.c.id))).join('') || '<p class="text-xs text-slate-500">카드가 없습니다.</p>'}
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
  duActMemo = new Map();
  
  if (!DK.db) { root.innerHTML = '<p class="text-sm text-slate-400 py-10 text-center"><i class="fa-solid fa-circle-notch spin mr-2"></i>카드 목록을 불러오는 중…</p>'; dkLoad().then(() => { if (state.view === 'duel') renderDuel(); }).catch(() => { root.innerHTML = '<p class="text-sm text-rose-300 py-10 text-center">카드 목록을 불러오지 못했습니다.</p>'; }); return; }
  if (!DU || DUI.setup) { root.innerHTML = duSetupHtml(); return; }
  const pk = DUI.pick, me = DU.pov, op = duOther(me);
  const phases = DU_PH.map(([k, ko]) => `<button type="button" data-du="ph" data-v="${k}" class="flex-1 px-0.5 py-1.5 rounded text-[10px] font-black ${DU.phase === k ? 'bg-amber-500 text-ink-900' : 'bg-slate-800 text-slate-400'}">${ko}</button>`).join('');
  const msgs = DUI.msgs.slice(-6).map(m => `<p class="text-[11px] leading-relaxed break-keep ${m.t === 'err' ? 'text-rose-300' : m.t === 'warn' ? 'text-amber-300' : 'text-slate-300'}"><i class="fa-solid ${m.t === 'err' ? 'fa-circle-xmark' : m.t === 'warn' ? 'fa-triangle-exclamation' : 'fa-scale-balanced'} mr-1"></i>${esc(m.x)}</p>`).join('');
  duAuraClear();
  const locks = duAuras().locks.map(k => `<p class="text-[11px] text-amber-200 break-keep"><b>${esc(duPN(k.p))}</b> · ${esc(k.text)} <span class="text-slate-500">(지속 효과 · ${esc(k.src)})</span></p>`).join('') + DU.locks.map((k, i) => `<p class="text-[11px] text-amber-200 break-keep flex gap-1"><span class="flex-1"><b>${esc(duPN(k.p))}</b> · ${esc(k.text)} <span class="text-slate-500">(${esc(k.src || '')})</span></span><button type="button" data-du="unlock" data-i="${i}" class="text-slate-500"><i class="fa-solid fa-xmark"></i></button></p>`).join('');
  root.innerHTML = `<div class="flex flex-col gap-2 md:grid md:grid-cols-[clamp(300px,min(calc(100vh-450px),56vw),640px)_minmax(0,1fr)] xl:grid-cols-[clamp(300px,min(calc((100vh-450px)/1.15),48vw),640px)_minmax(0,1fr)] md:gap-4 md:items-start xl:[zoom:1.15]">
    <div class="contents md:flex flex-col gap-2 min-w-0">
    ${DUI.zpick ? `<div class="sticky top-0 z-30 rounded-xl border border-emerald-500 bg-emerald-950 p-2.5 flex flex-wrap items-center gap-2"><span class="text-xs text-emerald-100 font-bold flex-1 break-keep">${esc(DUI.zpick.title)}</span><button type="button" data-du="zpauto" class="px-2.5 py-1.5 rounded-lg bg-slate-700 text-white text-xs font-bold">자동으로 놓기</button></div>` : ''}
    ${pk ? `<div class="sticky top-0 z-30 rounded-xl border border-emerald-500 bg-emerald-950 p-2.5 flex flex-wrap items-center gap-2"><span class="text-xs text-emerald-100 font-bold flex-1 break-keep">${esc(pk.title)} <span class="text-emerald-300">(${pk.prog ? pk.prog(pk.sel) : pk.max >= 90 ? pk.sel.length + '장' : pk.sel.length + '/' + pk.max})</span></span>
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
    ${DUI.more ? `<div class="order-first md:order-none grid grid-cols-2 gap-1.5"><button type="button" data-du="pov" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">시점 바꾸기 (위아래 뒤집기)</button><button type="button" data-du="hide" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">${DU.hide ? '상대 패 · 세트 카드 보이기' : '상대 패 · 세트 카드 가리기'}</button><button type="button" data-du="conts" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">필드의 지속 효과 전체 보기</button><button type="button" data-du="token" class="px-2 py-2 rounded-lg bg-slate-700 text-white text-[11px] font-bold">토큰 만들기</button><button type="button" data-du="newduel" class="px-2 py-2 rounded-lg bg-rose-800 text-white text-[11px] font-bold">새 듀얼</button></div>` : ''}
    <div class="order-first md:order-none flex gap-1">${phases}<button type="button" data-du="endturn" class="px-2 py-1.5 rounded bg-sky-700 text-white text-[10px] font-black whitespace-nowrap">턴 종료</button></div>
    ${(() => { const h = duChainHtml(); if (!h) return ''; const n = DUI.trig.filter(t => !t.missed).length;
      return `<div class="${pk || DUI.zpick ? 'hidden md:flex' : 'flex'} sticky bottom-[68px] md:static z-20 flex-col gap-1 rounded-xl shadow-2xl shadow-black md:shadow-none"><button type="button" data-du="dock" class="md:hidden self-end px-2.5 py-1 rounded-full bg-slate-700 border border-slate-500 text-[10px] font-black text-white"><i class="fa-solid ${DUI.dockMin ? 'fa-chevron-up' : 'fa-chevron-down'} mr-1"></i>${DUI.dockMin ? `펼치기 · 체인 ${DU.chain.length}${n ? ' · 유발 ' + n : ''}${DU.battle ? ' · 전투' : ''}` : '접고 필드 보기'}</button><div class="${DUI.dockMin ? 'hidden md:flex' : 'flex'} max-h-[44vh] md:max-h-none overflow-y-auto flex-col gap-2">${h}</div></div>`; })()}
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
    case 'add': { const p = num(d.p); DUI.modal = { type: 'search', title: `${duPN(p)}의 패에 카드 추가`, q: '', done: (kid) => { duSnap(); const c = duMk(kid, p); if (duIsExtra(c)) { DU.p[p].extra.push(c); duMsg('warn', `「${duName(c)}」은(는) 패에 둘 수 없는 몬스터입니다. 엑스트라 덱에 넣었습니다.`); } else { const u = DU.p[p].hand.findIndex(x => !x.kid && !x.token); if (u >= 0) DU.p[p].hand.splice(u, 1); DU.p[p].hand.push(c); } DUI.modal = null; DUI.sheet = { id: c.id }; duAfter(false); } }; renderDuel(); return; }
    case 'zone': { const p = num(d.p), z = d.z, i = num(d.i); if (DUI.zpick) { const zp = DUI.zpick, q = zp.zones.find(q => q.z === z && q.i === i && (z === 'emz' || q.p === p)); if (!q) return; DUI.zpick = null; zp.done(q); return; } if (DUI.pick) return; DUI.modal = { type: 'search', title: `${duPN(p)}의 ${DU_ZKO[z]}에 카드 놓기 (상황 재현)`, q: '', done: (kid) => { duSnap(); const c = duMk(kid, p, { turn: DU.turnNo - 1 }); if (z === 'emz') DU.emz[i] = c; else if (z === 'fz') DU.p[p].fz = c; else DU.p[p][z][i] = c; duLog(`${duPN(p)}의 ${DU_ZKO[z]}에 「${duName(c)}」을(를) 놓았습니다 (직접 배치).`); DUI.modal = null; duAfter(false); } }; renderDuel(); return; }
    case 'pile': DUI.modal = { type: 'pile', browse: true, title: DU_ZKO[d.z], p: num(d.p), zones: [d.z], sel: [], q: '' }; renderDuel(); return;
    case 'shuffle': duSnap(); duShuffle(DU.p[m.p].deck); duLog(`${duPN(m.p)}: 덱을 섞었습니다.`); DUI.modal = null; duAfter(false); return;
    case 'card': {
      const id = num(d.id), x = duFind(id); if (!x) return;
      const pk = DUI.pick;
      if (pk && !x.c.kid && !x.c.token && pk.ok(x) && !pk.sel.includes(id) && (!duOnField(x.z) || pk.cond)) {
        // 조건을 따져야 하거나 공개되는 카드: 무슨 카드인지 지정해야 고를 수 있다
        DUI.modal = { type: 'search', title: '이 카드는 무엇인가요? (지정해야 고를 수 있습니다)', q: '', done: (kid) => { duSnap(); x.c.kid = kid; DUI.modal = null; duLog(`${duPN(x.c.own)}의 카드가 「${duName(x.c)}」(으)로 확인되었습니다.`); duZoneFix(); const y = duFind(id); if (!y || !pk.ok(y)) { duMsg('err', `「${duName(x.c)}」은(는) 조건에 맞지 않아 고를 수 없습니다.`); renderDuel(); return; } if (pk.sel.length >= pk.max) pk.sel.shift(); pk.sel.push(id); if (pk.max === 1 && pk.min === 1) { DUI.pick = null; pk.done(pk.sel); return; } renderDuel(); } };
        renderDuel(); return;
      }
      if (pk) { if (!pk.ok(x)) return; const i = pk.sel.indexOf(id); if (i >= 0) pk.sel.splice(i, 1); else { if (pk.sel.length >= pk.max) pk.sel.shift(); pk.sel.push(id); } if (pk.max === 1 && pk.min === 1 && pk.sel.length === 1) { DUI.pick = null; pk.done(pk.sel); return; } renderDuel(); return; }
      DUI.sheet = { id }; renderDuel(); return;
    }
    case 'sheetbg': if (ev.target === t) { DUI.sheet = null; renderDuel(); } return;
    case 'sheetx': DUI.sheet = null; renderDuel(); return;
    case 'act': duAct(d.k, num(d.id)); return;
    case 'pkok': { const pk = DUI.pick; DUI.pick = null; pk.done(pk.sel); return; }
    case 'pkx': DUI.pick = null; duAfter(false); return;
    case 'zpauto': { const zp = DUI.zpick; DUI.zpick = null; zp.done(zp.zones[0]); return; }
    case 'pkextra': { const pk = DUI.pick; DUI.pick = null; pk.extra.go(); return; }
    case 'pkpile': { const pk = DUI.pick;
      // 묘지 · 제외 등에서 고르기: 고를 수 있는 장수와 조건은 고르기 창(pk)의 것을 그대로 쓴다. 1장만 고르는 경우는 고르는 즉시 확정
      DUI.modal = { type: 'pile', title: pk.title, p: DU.pov, zones: [d.z], both: true, n: Math.max(1, pk.max - pk.sel.length) || 1, sel: [], q: '', pickFor: true, ok: (cc) => { if (!cc.kid) return true; const x = duFind(cc.id); return !x || pk.ok(x); },
        done: (ids) => { ids.forEach(id => { if (!pk.sel.includes(id)) pk.sel.push(id); }); while (pk.sel.length > pk.max) pk.sel.shift(); if (pk.max === 1 && pk.min === 1 && pk.sel.length === 1 && DUI.pick === pk) { DUI.pick = null; pk.done(pk.sel); return; } renderDuel(); } }; renderDuel(); return; }
    case 'mx': if (DUI.modal && DUI.modal.must) { duMsg('warn', '공개된 카드는 무엇인지 지정해야 진행할 수 있습니다.'); renderDuel(); return; } DUI.modal = null; renderDuel(); return;
    case 'mgo': { const go = m.go; DUI.modal = null; go(); return; }
    case 'rule': { const r = DUI.rules[num(d.i)]; if (r) duRuleRun(r.cid, r.text, r.tg, r.label); return; }
    case 'ruleskip': DUI.rules.splice(num(d.i), 1); renderDuel(); return;
    case 'ruledo': { const x = duFind(num(d.id)), r = x && duMisc(x.c)[num(d.i)]; if (!r) return; DUI.sheet = null; duRuleRun(x.c.id, r.text, [], r.label); return; }
    case 'conts': DUI.more = false; DUI.modal = { type: 'conts' }; renderDuel(); return;
    case 'p2': { const id = num(d.id), i = m.sel.indexOf(id); if (i >= 0) m.sel.splice(i, 1); else { if (m.sel.length >= m.n) m.sel.shift(); m.sel.push(id); } renderDuel(); return; }
    case 'p2ok': { if (m.sel.length !== m.n) return; const f = m.done, ids = m.sel.slice(); DUI.modal = null; f(ids); return; }
    case 'mopt': { const f = m.done; DUI.modal = null; f(d.v); return; }
    case 'mkid': { const f = m.done; f(num(d.kid)); return; }
    case 'mnew': { duSnap(); const c = duMk(num(d.kid), m.p); DU.p[m.p][m.zones[0]].push(c); if (m.browse) { DUI.modal = null; DUI.sheet = { id: c.id }; } else m.sel.push(c.id); m.q = ''; duAfter(false); return; }
    case 'mcard': { const id = num(d.id); if (m.browse) { DUI.modal = null; DUI.sheet = { id }; renderDuel(); return; }
      { const y = duFind(id); if (y && !y.c.kid && !y.c.token && !m.sel.includes(id)) { const back = m; DUI.modal = { type: 'search', title: '이 카드는 무엇인가요? (지정해야 고를 수 있습니다)', q: '', done: (kid) => { duSnap(); y.c.kid = kid; duLog(`${duPN(y.c.own)}의 카드가 「${duName(y.c)}」(으)로 확인되었습니다.`); duZoneFix(); DUI.modal = back; if (duFind(id) && (!back.ok || back.ok(y.c))) { if (back.n === 1) back.sel.length = 0; if (back.n >= 99 || back.sel.length < back.n) back.sel.push(id); } else duMsg('err', `「${duName(y.c)}」은(는) 조건에 맞지 않아 고를 수 없습니다.`); renderDuel(); } }; renderDuel(); return; } }
      const i = m.sel.indexOf(id); if (i >= 0) m.sel.splice(i, 1); else { if (m.n === 1) m.sel.length = 0; if (m.n >= 99 || m.sel.length < m.n) m.sel.push(id); else duMsg('warn', `${m.n}장까지만 고를 수 있습니다.`); } renderDuel(); return; }
    case 'mdone': { const f = m.done, ids = m.sel.slice(); if (m.check) { const avail = (m.both ? [0, 1] : [m.p]).flatMap(pp => m.zones.flatMap(z => DU.p[pp][z])).filter(cc => !m.ok || m.ok(cc)).length; const er = m.check(ids, avail); if (er) { duMsg('err', er); renderDuel(); return; } } DUI.modal = null; f(ids); if (DUI.modal == null && !DU.res) duAfter(); else renderDuel(); return; }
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
    case 'dmgstep': duSnap(); DU.battle.step = 'dmg'; DU.ev = { type: 'battle' }; DU.prio = DU.turn; DU.passes = 0; duLog('데미지 스텝 개시.'); duMsg('info', '데미지 스텝입니다. 이 시점에는 데미지 스텝에 발동할 수 있는 효과(공격력 · 수비력을 바꾸는 효과, 카운터 함정 등)만 발동할 수 있습니다. 없으면 「데미지 계산」으로 진행하세요.'); duAfter(false); return;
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
return { version: VERSION, render: renderDuel, get DU() { return DU; }, get fx() { return DFX; }, fxReady: duFxReady, duDef, duNpOk, duWhenTest, duActCond, DUI, duStart, duFind, duAll, duActivate, duSummon, duAct, duJudge, duSteps, renderDuel, duRunSteps, duEndTurn, duSetPhase, duPass, duResolveStart, duResNext, duLP, duDraw, duStat, duLv, duOptKey, duEffs, resolvePart, duContSpecs, duAuraOf, duAuras, duMatSpec, duMatCheck, duExSummon, duLinked, duExZones, duExKind, duSumRule, duSumCheck, duLockCheck, duProp, duNames, duProc, duPlacePZ, duPendSummon, duRitualCheck, duBattleCalc, duAttack, duSpecial, duMove, duCondC, duPropHit, duCostParse, duLinkTargets, duAccum, duTiming, duPayCosts, duSetPhaseRaw: duSetPhase, duAfterBattle, duGrantOnSummon, duCanAct, duActPre, duActs, duSend, duAfter, duTrigScan, duPickSpec, duObjPred, duSteps, duRunSteps, duPred, duOnFieldPublic: duOnField, duMisc, duMiscHas, duLimitCheck, duDestroy, duPhaseLP, duWhen, duRuleEv, duRuleRun, duRuleWarn, duAllCont, duTypes, duRevealed, duEndTurnRaw: duEndTurn };

}
global.YGODuel = { version: VERSION, requires: REQUIRES, init };
})(window);
