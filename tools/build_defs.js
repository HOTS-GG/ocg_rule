// 1단계: 카드 효과 정의 목록 (data/defs) 만들기 — 문장 층
//   node tools/build_defs.js
// 카드 효과 정의 목록 만들기
// 기준: 일본어 원문(공식 DB) + 공식 FAQ. 효과마다 「종류 · 발동 위치 · 조건 · 코스트 · 대상 · 처리」를 한 번만 읽어 정리한다.
// 출력: data/defs/<묶음>.json (앱은 이 목록을 한국어로 보여 준다)
const fs = require('fs'), path = require('path'), { boot } = require('./harness.js');
const OUT = path.join(__dirname, '.out'); fs.mkdirSync(OUT, { recursive: true });   // 보고서 (저장소에 넣지 않는다)
const Z = (s) => String(s || '').replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).replace(/[Ａ-Ｚａ-ｚ]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0));
const RACES = { 'ドラゴン族': '드래곤족', '魔法使い族': '마법사족', 'アンデット族': '언데드족', '戦士族': '전사족', '獣戦士族': '야수전사족', '獣族': '야수족', '鳥獣族': '비행야수족', '悪魔族': '악마족', '天使族': '천사족', '昆虫族': '곤충족', '恐竜族': '공룡족', '爬虫類族': '파충류족', '魚族': '어류족', '海竜族': '해룡족', '水族': '물족', '炎族': '화염족', '雷族': '번개족', '岩石族': '암석족', '植物族': '식물족', '機械族': '기계족', 'サイキック族': '사이킥족', '幻神獣族': '환신야수족', '創造神族': '창조신족', '幻竜族': '환룡족', 'サイバース族': '사이버스족', '幻想魔族': '환상마족' };
const RACE_RE = new RegExp('(' + Object.keys(RACES).sort((a, b) => b.length - a.length).join('|') + ')', 'g');
const ATTR = { '闇': '어둠', '光': '빛', '地': '땅', '水': '물', '炎': '화염', '風': '바람', '神': '신' };
const TYPES = [['装備魔法', '장착 마법'], ['フィールド魔法', '필드 마법'], ['永続魔法', '지속 마법'], ['速攻魔法', '속공 마법'], ['儀式魔法', '의식 마법'], ['通常魔法', '일반 마법'], ['永続罠', '지속 함정'], ['カウンター罠', '카운터 함정'], ['通常罠', '일반 함정'], ['魔法・罠', '마법 / 함정'], ['魔法', '마법'], ['罠', '함정'], ['チューナー', '튜너'], ['効果モンスター', '효과 몬스터'], ['通常モンスター', '일반 몬스터'], ['融合モンスター', '융합 몬스터'], ['Sモンスター', '싱크로 몬스터'], ['Xモンスター', '엑시즈 몬스터'], ['リンクモンスター', '링크 몬스터'], ['Pモンスター', '펜듈럼 몬스터'], ['儀式モンスター', '의식 몬스터'], ['トークン', '토큰'], ['モンスター', '몬스터'], ['カード', '카드']];
const ZONES = [['EXデッキ', 'extra', '엑스트라 덱'], ['デッキ', 'deck', '덱'], ['手札', 'hand', '패'], ['墓地', 'gy', '묘지'], ['除外', 'ban', '제외 상태'], ['魔法＆罠ゾーン', 'st', '마법 & 함정 존'], ['Pゾーン', 'pz', '펜듈럼 존'], ['フィールドゾーン', 'fz', '필드 존'], ['モンスターゾーン', 'mz', '몬스터 존'], ['フィールド', 'field', '필드']];
const ZKO = Object.fromEntries(ZONES.map(z => [z[1], z[2]]));
const VERBS = [
  [/(融合|S|シンクロ|X|エクシーズ|リンク|儀式)召喚(?:する|し|できる|を行う|を行い)?$/, 'exsummon'], [/特殊召喚(?:する|し|できる)?$/, 'ss'], [/(?:通常)?召喚(?:する|し|できる)$/, 'ns'],
  [/(?:発動|効果|召喚|特殊召喚|攻撃|その発動|それ)(?:を|は)無効に(?:する|し|なる|され)(?:破壊(?:する|し))?$/, 'negate'], [/無効(?:化)?(?:にする|にし|になる|化される|になり)$/, 'negate'],
  [/破壊(?:する|し)$/, 'destroy'], [/裏側表示で除外(?:する|し)$/, 'banishFD'], [/除外(?:する|し)$/, 'banish'], [/墓地へ送(?:る|り)$/, 'send'], [/手札に加え(?:る)?$/, 'add'], [/手札に戻(?:す|し)$/, 'bounce'],
  [/EXデッキに(?:表側(?:表示)?で)?(?:戻|加え)(?:す|し|る)?$/, 'toextra'], [/デッキ(?:の一番[上下]|の上|の下)?に(?:戻|加え)(?:す|し|る|てシャッフルする)?$/, 'todeck'], [/デッキに戻してシャッフルする$/, 'todeck'],
  [/(\d+)枚(?:を)?ドロー(?:する|し)|ドロー(?:する|し)$/, 'draw'], [/捨て(?:る)?$/, 'discard'], [/セット(?:する|し)$/, 'set'], [/装備(?:する|し)$/, 'equip'], [/X素材(?:に|と)(?:する|し)$/, 'attach'], [/取り除(?:く|き)$/, 'remove'], [/リリース(?:する|し)$/, 'release'],
  [/コントロールを(?:.*?まで)?得(?:る)?$/, 'control'], [/ダメージ(?:ステップ)?(?:中)?でも発動(?:できる|可能|する)$/, 'dmgok'], [/ダメージを(?:相手|自分|お互い)?(?:の)?(?:ライフ)?(?:に)?与え(?:る)?$|ダメージを(?:相手が|自分が)?受け(?:る)?$/, 'damage'], [/回復(?:する|し)$/, 'recover'], [/(?:アップ|ダウン)(?:する|し)$/, 'stat'], [/(?:攻撃力|守備力|レベル|ランク).*(?:になる|になり|にする|となる)$/, 'statset'], [/(?:レベル|ランク)を.*(?:上げ|下げ)(?:る)?$/, 'stat'],
  [/表示形式を変更(?:する|し)$|(?:裏側守備表示|表側守備表示|守備表示|表側攻撃表示|攻撃表示)に(?:する|し|なる)$/, 'pos'], [/カウンターを.*置(?:く|き)$/, 'counter'], [/置(?:く|き)$/, 'place'], [/確認(?:する|し)$|見(?:る)$/, 'look'], [/めく(?:る|り)$/, 'excavate'], [/宣言(?:する|し)$/, 'declare'], [/選(?:ぶ|び|んで|択する|択し)$/, 'choose'],
  [/(?:ダメージ|LP)(?:は|を)(?:0|半分|倍)に(?:なる|する)$|ダメージは.*になる$/, 'dmgmod'], [/スキップ(?:する|し)$/, 'skip'], [/(?:フェイズ|ターン|ステップ)を終了(?:する|させる)$/, 'endphase'], [/勝利(?:する)$/, 'win'], [/LPを失(?:う|い)$/, 'pay'], [/相手に移(?:す|し)$/, 'control'], [/見せ(?:る)?$|公開(?:する|し)$/, 'reveal'], [/なければならない$/, 'must'], [/ダメージ計算を行(?:う|い)$/, 'calc'], [/(?:無効化されない|無効にならない|無効にされない)$/, 'protect'], [/扱わない$/, 'treat'], [/使用(?:する|し)$/, 'use'], [/同じになる$/, 'copy'],
  [/適用(?:する|し)$/, 'apply'], [/効果を得(?:る)?$/, 'gain'], [/(?:できない|できず|行えない)$/, 'restrict'], [/破壊されない$/, 'protect'], [/受けない$/, 'immune'], [/対象にならない$|対象にできない$/, 'untarget'], [/として扱(?:う|い)$|扱いとなる$|扱いになる$/, 'treat'], [/シャッフルする$/, 'shuffle'], [/攻撃(?:できる|する)$/, 'attack'], [/発動(?:する|し)$/, 'activate'], [/得(?:る)$/, 'gainMisc'], [/払(?:う|い)$/, 'pay'], [/戻(?:す|し|る)$/, 'return'], [/移動(?:する|し)$/, 'move'], [/入れ替え(?:る)?$/, 'swap'], [/変更(?:する|し)$/, 'change'], [/コイントスを\d+回行(?:う|い)$|サイコロを\d+回振(?:る|り)$/, 'random'], [/続けて攻撃できる$/, 'attack'] ];
const VKO = { exsummon: '소환', ss: '특수 소환', ns: '일반 소환', negate: '무효', destroy: '파괴', banishFD: '뒷면으로 제외', banish: '제외', send: '묘지로 보내기', add: '패에 넣기', bounce: '패로 되돌리기', toextra: '엑스트라 덱으로', todeck: '덱으로 되돌리기', draw: '드로우', discard: '버리기', set: '세트', equip: '장착', attach: '엑시즈 소재로 하기', remove: '제거', release: '릴리스', control: '컨트롤 얻기', damage: '데미지', recover: 'LP 회복', stat: '수치 변동', statset: '수치 변경', pos: '표시 형식', counter: '카운터 놓기', place: '놓기', look: '확인', excavate: '넘기기', declare: '선언', choose: '고르기', apply: '적용', gain: '효과를 얻음', restrict: '제한', protect: '파괴되지 않음', immune: '효과를 받지 않음', untarget: '대상이 되지 않음', treat: '취급', shuffle: '셔플', attack: '공격', activate: '발동', dmgok: '데미지 스텝에도 발동 가능', dmgmod: '데미지 변경', skip: '스킵', endphase: '종료', win: '승리', must: '반드시 해야 함', calc: '데미지 계산', use: '사용', copy: '같은 효과가 됨', reveal: '보여주기', gainMisc: '얻음', pay: '지불', return: '되돌리기', move: '이동', swap: '교체', change: '변경', random: '코인 / 주사위' };
const COST_RE = /(裏側表示で除外して|裏側表示で除外し|捨てて|墓地へ送って|除外して|リリースして|払って|取り除いて|手札に戻して|持ち主の手札に戻して|デッキに戻して|デッキの一番[上下]に戻して|EXデッキに戻して|相手に見せて|見せて|公開して|取り除き|墓地へ送り|除外し|リリースし|捨て|払い|手札に戻し|デッキに戻し|公開し|見せ)$/;
const COST_ACT = (v) => /裏側/.test(v) ? 'banishFD' : /捨て/.test(v) ? 'discard' : /墓地/.test(v) ? 'send' : /除外/.test(v) ? 'banish' : /リリース/.test(v) ? 'release' : /払/.test(v) ? 'pay' : /取り除/.test(v) ? 'remove' : /手札に戻/.test(v) ? 'bounce' : /EX/.test(v) ? 'toextra' : /デッキ/.test(v) ? 'todeck' : 'reveal';
let NAME = new Map(), ARCH = new Map();
const splitJa = (t) => { const out = []; let d = 0, buf = ''; for (const ch of t) { if (ch === '（' || ch === '(' || ch === '「') d++; else if (ch === '）' || ch === ')' || ch === '」') d = Math.max(0, d - 1); if (ch === '。' && d === 0) { if (buf) out.push(buf); buf = ''; } else buf += ch; } if (buf.trim()) out.push(buf); return out; };
const splitKo = (t) => { const out = []; let d = 0, buf = ''; const a = String(t || '').replace(/\[(?:펜듈럼|몬스터) 효과\]|【[^】]*】/g, ' '); for (let i = 0; i < a.length; i++) { const ch = a[i]; if (ch === '(') d++; else if (ch === ')') d = Math.max(0, d - 1); buf += ch; if ((ch === '.' || ch === '。') && d === 0 && (i + 1 >= a.length || /\s/.test(a[i + 1])) && !/\d$/.test(buf.slice(0, -1).slice(-1) + '') ) { out.push(buf.trim()); buf = ''; } else if (ch === '\n' && d === 0) { if (buf.trim()) out.push(buf.trim()); buf = ''; } } if (buf.trim()) out.push(buf.trim()); return out.filter(Boolean); };
// 두 문장이 같은 내용인지: 숫자와 이름(따옴표)의 수가 같아야 한다
const nums = (x) => (Z(x).replace(/攻[／\/]守(\d+)/g, '攻$1守$1').match(/\d+/g) || []).sort().join(',');
const { termMiss } = require('./terms.js');
const pairOk0 = (ja, ko) => !!ja && !!ko && nums(ja) === nums(String(ko).replace(/[\u2460-\u2473]/g, '')) && (ja.match(/「/g) || []).length === (String(ko).match(/"/g) || []).length / 2;
// 사람이 읽고 「같은 뜻」이라고 확인한 쌍 (tools/ko_pairs_ok.json)
let WL = new Set(); try { WL = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_pairs_ok.json'), 'utf8')).map(x => x[0] + '\t' + x[1])); } catch (e) {}
const SUS = new Map();
const pairOk = (ja, ko) => { if (!pairOk0(ja, ko)) return false; if (WL.has(ja + '\t' + ko)) return true; const miss = termMiss(ja, ko); if (!miss.length) return true; SUS.set(ja + '\t' + ko, miss); return false; };
// 번역 기억: 같은 판의 카드에서 얻은 「일본어 문장 틀 → 한국어 공식 문장 틀」. 이름과 숫자는 자리표로 바꿔 둔다.
const TM = new Map();
const tJa = (x0) => { const names = [], vals = []; let t = x0.replace(/攻[／\/]守(\d+)/g, '攻$1／守$1').replace(/\d+/g, (v) => { let i = vals.indexOf(v); if (i < 0) { vals.push(v); i = vals.length - 1; } return '\u27EA' + String.fromCharCode(97 + i) + '\u27EB'; }); t = t.replace(/「([^」]+)」/g, (m, n) => { let i = names.indexOf(n); if (i < 0) { names.push(n); i = names.length - 1; } return '\u27E6' + String.fromCharCode(65 + i) + '\u27E7'; }); return { t, names, vals }; };
const tKo = (x, vals) => { const names = []; let bad = false; let t = String(x).replace(/"([^"]+)"/g, (m, n) => { const b = n.replace(/\([^)]*\)/g, '').trim() || n; let i = names.indexOf(b); if (i < 0) { names.push(b); i = names.length - 1; } return '\u27E6' + String.fromCharCode(65 + i) + '\u27E7'; }); t = t.replace(/\d+/g, (v) => { const i = vals.indexOf(v); if (i < 0) bad = true; return '\u27EA' + String.fromCharCode(97 + i) + '\u27EB'; }); return bad ? null : { t, names }; };
const addTM = (ja, ko) => { const a = tJa(ja), b = tKo(ko, a.vals); if (!b || a.names.length !== b.names.length) return; const v = TM.get(a.t) || new Map(); v.set(b.t, (v.get(b.t) || 0) + 1); TM.set(a.t, v); a.names.forEach((n, i) => { if (!NAME.has(n) && !ARCH.has(n)) ARCH.set(n, b.names[i]); }); };
const josa = (x) => x.replace(/([가-힣])"(이라는|라는)(?= )/g, (m, ch) => ch + '"' + ((ch.charCodeAt(0) - 0xAC00) % 28 ? '이라는' : '라는')).replace(/([가-힣])"(을|를|이|가|은|는|과|와|으로|로)(?=[\s,.]|$)/g, (m, ch, j) => { const c = ch.charCodeAt(0) - 0xAC00, bat = c % 28, has = bat !== 0, rieul = bat === 8; const pair = { '을': ['을', '를'], '를': ['을', '를'], '이': ['이', '가'], '가': ['이', '가'], '은': ['은', '는'], '는': ['은', '는'], '과': ['과', '와'], '와': ['과', '와'] }[j]; return ch + '"' + (pair ? pair[has ? 0 : 1] : (has && !rieul ? '으로' : '로')); });
const lookTM = (ja) => { const a = tJa(ja), v = TM.get(a.t); if (!v) return null; let t = [...v].sort((p, q) => q[1] - p[1])[0][0], ok = true; t = t.replace(/\u27E6([A-Z])\u27E7/g, (m, c) => { const n = a.names[c.charCodeAt(0) - 65], k = NAME.get(n) || ARCH.get(n); if (!k) ok = false; return '"' + (k || n) + '"'; }).replace(/\u27EA([a-z])\u27EB/g, (m, c) => a.vals[c.charCodeAt(0) - 97]); return ok ? josa(t) : null; };
const PEND = [], DIAG = [], DIAG2 = [];
function alignKo(x, koText) {
  const ks = splitKo(koText); let rest = ks;
  if (x.act) { const i = ks.findIndex(q => /(?:발동할 수 있다|발동한다)\.?$/.test(q)); if (i >= 0 && pairOk(x.act.ja, ks[i]) && i === (x.pre || []).length) { x.actKo = ks[i]; addTM(x.act.ja, ks[i]); if (i > 0) { x.preKo = ks.slice(0, i); x.pre.forEach((pj, k) => { if (pairOk(pj, ks[k])) addTM(pj, ks[k]); }); } rest = ks.slice(i + 1); } else { PEND.push([x, 'actKo', x.act.ja]); (x.pre || []).length && PEND.push([x, 'preKo1', x.pre.join('。')]); x.koDiff = true; rest = i >= 0 ? ks.slice(i + 1) : ks; } }
  const st = x.steps || [];
  if (x.act && x.act.note) { if (rest.length === st.length + 1 && pairOk(x.act.note, rest[rest.length - 1])) { x.act.noteKo = rest[rest.length - 1]; addTM(x.act.note, x.act.noteKo); rest = rest.slice(0, -1); } else PEND.push([x.act, 'noteKo', x.act.note]); }
  if (rest.length === st.length) st.forEach((q, i) => { if (!pairOk(q.ja, rest[i])) DIAG.push(q.ja + '\t' + rest[i] + '\t' + nums(q.ja) + ' vs ' + nums(rest[i])); }); else if (st.length) DIAG2.push(st.length + ' vs ' + rest.length + '\t' + st.map(q => q.ja).join(' / ') + '\t' + rest.join(' / '));
  if (rest.length === st.length && st.every((q, i) => pairOk(q.ja, rest[i]))) st.forEach((q, i) => { q.ko = rest[i]; addTM(q.ja, rest[i]); });
  else { if (st.length) x.koDiff = true; st.forEach(q => PEND.push([q, 'ko', q.ja])); }
}
// 문구 → 무엇을 가리키는지
function parseObj(t0) {
  const t = t0, o = { ja: t0 };
  const names = [...t.matchAll(/「([^」]+)」(?!以外|を除)/g)].map(m => ({ ja: m[1], set: /^(?:モンスター|カード|魔法|罠|[SXP]モンスター|融合モンスター|リンクモンスター|儀式モンスター|通常モンスター|効果モンスター|チューナー|装備魔法|永続魔法|永続罠|フィールド魔法|速攻魔法|カウンター罠|魔法・罠)/.test(t.slice(m.index + m[0].length)) }));
  if (names.length) o.names = names;
  const ex = [...t.matchAll(/「([^」]+)」(?:以外の?|を除く)/g)].map(m => m[1]); if (ex.length) o.excl = ex;
  if (/このカード以外|他の|自身以外/.test(t)) o.notSelf = true;
  const bare = t.replace(/「[^」]*」/g, '');
  if (/^(?:フィールドの|墓地の|手札の|除外されている)?このカード(?!以外|の|に|が)/.test(bare) || /このカード(?:を|は)?$/.test(bare.replace(/[をは]$/, ''))) o.self = true;
  if (/(?:その|それら|対象の|選んだ|その対象)(?:の)?(?:自分の|相手の)?(?:表側表示)?(?:モンスター|カード|魔法|罠|X素材)?|^それ/.test(bare) && !/その(?:数|数値|攻撃力|守備力|レベル|ターン|効果|発動|後)/.test(bare)) o.ref = true;
  const exR = [...bare.matchAll(new RegExp(RACE_RE.source + '以外', 'g'))].map(m => m[1]); const rc = [...bare.matchAll(RACE_RE)].map(m => m[1]).filter(r => !exR.includes(r)); if (rc.length) o.races = [...new Set(rc)]; if (exR.length) o.notRaces = exR;
  const am = [...bare.matchAll(/((?:[闇光地水炎風神]・)*[闇光地水炎風神])属性(以外)?/g)]; const at = am.filter(m => !m[2]).flatMap(m => m[1].split('・')), nat = am.filter(m => m[2]).flatMap(m => m[1].split('・')); if (at.length) o.attrs = [...new Set(at)]; if (nat.length) o.notAttrs = nat;
  let m; if ((m = bare.match(/レベル(\d+)(以下|以上)?/))) o.lv = [m[2] === '以下' ? '<=' : m[2] === '以上' ? '>=' : '=', +m[1]]; if ((m = bare.match(/ランク(\d+)(以下|以上)?/))) o.rank = [m[2] === '以下' ? '<=' : m[2] === '以上' ? '>=' : '=', +m[1]]; if ((m = bare.match(/リンク(\d+)(以下|以上)?(?!体|召喚|素材|モンスター・)/))) o.link = [m[2] === '以下' ? '<=' : m[2] === '以上' ? '>=' : '=', +m[1]];
  if (/このカードのレベルと同じ(?:数値の)?ランク/.test(bare)) o.rel = '이 카드의 레벨과 같은 랭크'; else if (/(?:その|対象の)モンスターと同じ(種族|属性|レベル)/.test(bare)) o.rel = '그 몬스터와 같은 ' + { '種族': '종족', '属性': '속성', 'レベル': '레벨' }[bare.match(/と同じ(種族|属性|レベル)/)[1]]; else if (/同名(?:カード|モンスター)/.test(bare)) o.rel = '같은 이름의 카드';
  if ((m = bare.match(/攻撃力(\d+)(以下|以上)/))) o.atk = [m[2] === '以下' ? '<=' : '>=', +m[1]]; if ((m = bare.match(/守備力(\d+)(以下|以上)/))) o.def = [m[2] === '以下' ? '<=' : '>=', +m[1]];
  const ty = []; let rest = bare; for (const [j, k] of TYPES) { if (rest.includes(j)) { ty.push(k); rest = rest.split(j).join(' '); } } const tyc = ty.filter(x => x !== '카드'); if (tyc.length) o.types = tyc.length > 1 ? tyc.filter(x => x !== '몬스터' || !tyc.some(y => / 몬스터$/.test(y))) : tyc; else if (ty.length) o.types = ty;
  if ((m = bare.match(/(\d+)(?:体|枚|つ)(まで)?/))) { o.n = +m[1]; if (m[2]) o.upto = true; } if (/全て|全部/.test(bare)) o.all = true; if (/任意の数/.test(bare)) o.any = true;
  const zs = []; for (const [j, c] of ZONES) { if (c === 'ban' ? /除外されている|除外状態/.test(bare) : c === 'deck' ? /(?<!EX)デッキ/.test(bare) : bare.includes(j)) zs.push(c); } if (zs.length) o.zones = zs;
  o.whose = /お互い/.test(bare) ? 'both' : /相手/.test(bare) && !/自分/.test(bare) ? 'opp' : /自分/.test(bare) && !/相手/.test(bare) ? 'self' : /自分/.test(bare) && /相手/.test(bare) ? 'both' : undefined; if (!o.whose) delete o.whose;
  if (/表側表示|表側/.test(bare)) o.face = 'up'; else if (/裏側表示|セットされた|裏側/.test(bare)) o.face = 'down';
  return o;
}
const nameKo = (ja, per) => NAME.get(ja) || (per && per.get(ja)) || ARCH.get(ja) || null;
function objKo(o, per) {
  if (!o) return ''; const p = [];
  if (o.self) p.push('이 카드'); if (o.ref) p.push('그 카드(앞에서 가리킨 카드)');
  if (o.zones) p.push((o.whose === 'self' ? '자신의 ' : o.whose === 'opp' ? '상대의 ' : o.whose === 'both' ? '서로의 ' : '') + o.zones.map(z => ZKO[z]).join(' / '));
  else if (o.whose) p.push(o.whose === 'self' ? '자신' : o.whose === 'opp' ? '상대' : '서로');
  if (o.face) p.push(o.face === 'up' ? '앞면 표시' : '뒷면 표시');
  const c = [];
  (o.names || []).forEach(n => c.push('"' + (nameKo(n.ja, per) || n.ja) + '"' + (n.set ? ' (카드군)' : '')));
  if (o.races) c.push(o.races.map(r => RACES[r]).join(' / ')); if (o.notRaces) c.push(o.notRaces.map(r => RACES[r]).join(' / ') + ' 이외');
  if (o.attrs) c.push(o.attrs.map(a => ATTR[a]).join(' / ') + ' 속성'); if (o.notAttrs) c.push(o.notAttrs.map(a => ATTR[a]).join(' / ') + ' 속성 이외');
  const cmp = (v) => v[1] + (v[0] === '<=' ? ' 이하' : v[0] === '>=' ? ' 이상' : '');
  if (o.rel) c.push(o.rel); if (o.lv) c.push('레벨 ' + cmp(o.lv)); if (o.rank) c.push('랭크 ' + cmp(o.rank)); if (o.link) c.push('링크 ' + cmp(o.link)); if (o.atk) c.push('공격력 ' + cmp(o.atk)); if (o.def) c.push('수비력 ' + cmp(o.def));
  if (o.types && !((o.self || o.ref) && o.types.every(x => x === '카드' || x === '몬스터'))) c.push(o.types.join(' · '));
  if (o.excl) c.push(o.excl.map(n => '"' + (nameKo(n, per) || n) + '" 제외').join(', ')); if (o.notSelf) c.push('이 카드 제외');
  if (c.length) p.push(c.join(' · '));
  if (o.all) p.push('전부'); else if (o.any) p.push('임의의 수'); else if (o.n) p.push(o.n + '장' + (o.upto ? '까지' : ''));
  return p.join(' — ');
}
function parseAct(chunk) {
  let c = chunk.replace(/^(?:その後|さらに|また|ただし|そして)、?/, ''), opt = false, note = null;
  { const pm = c.match(/[（(]([^（）()]*)[）)]$/); if (pm) { note = pm[1]; c = c.slice(0, pm.index); } }
  // 가능형 · 수동형을 기본형으로: 「破壊できる」「加える事ができる」「X素材にできる」→ 〜する (할 수 있다) / 「破壊される」→ 〜する (수동)
  let passive = false;
  if (/(?:する|す|る|く|う|ぶ)?(?:事|こと)(?:が|も)できる$/.test(c)) { opt = true; c = c.replace(/(?:事|こと)(?:が|も)できる$/, ''); if (!/(?:する|す|る|く|う|ぶ)$/.test(c)) c += 'する'; }
  else if (/にできる$/.test(c)) { opt = true; c = c.replace(/にできる$/, 'にする'); }
  else if (/[^発動]できる$/.test(c) && !/発動できる$/.test(c)) { opt = true; c = c.replace(/できる$/, 'する'); }
  else if (/発動できる$/.test(c)) opt = true;
  if (/(?:破壊|除外|無効化?|送ら|戻さ|リリース)(?:さ)?れる$/.test(c)) { passive = true; c = c.replace(/破壊される$/, '破壊する').replace(/除外される$/, '除外する').replace(/墓地へ送られる$/, '墓地へ送る').replace(/戻される$/, '戻す').replace(/リリースされる$/, 'リリースする'); }
  let must = false; if (/なければならない$/.test(c)) { must = true; c = c.replace(/しなければならない$/, 'する').replace(/送らなければならない$/, '送る').replace(/捨てなければならない$/, '捨てる').replace(/払わなければならない$/, '払う').replace(/戻さなければならない$/, '戻す').replace(/選ばなければならない$/, '選ぶ').replace(/行わなければならない$/, '行う').replace(/捧げなければならない$/, '捧げる'); }
  c = c.replace(/生け贄[にを]捧げる$/, 'リリースする').replace(/召喚を行う$/, '召喚する').replace(/ライフに与える$/, '相手に与える');
  for (const [re, v] of VERBS) { const m = c.match(re); if (!m) continue; const a = { v, ja: chunk }; if (opt) a.opt = true; if (passive) a.passive = true; if (must) a.must = true; if (note) a.note = note;
    let body = c.slice(0, m.index); { const tm0 = body.match(/(装備魔法カード|装備カード|永続魔法カード|永続罠カード|通常モンスター|効果モンスター)扱い(?:で|として|の)?/); if (tm0) { a.treat = { '装備魔法カード': '장착 마법 카드', '装備カード': '장착 카드', '永続魔法カード': '지속 마법 카드', '永続罠カード': '지속 함정 카드', '通常モンスター': '일반 몬스터', '効果モンスター': '효과 몬스터' }[tm0[1]] + '로 취급'; body = body.replace(tm0[0], ''); } }
    const o = parseObj(body); if (Object.keys(o).length > 1) a.obj = o;
    if (v === 'exsummon') a.kind = { '融合': 'fusion', 'S': 'synchro', 'シンクロ': 'synchro', 'X': 'xyz', 'エクシーズ': 'xyz', 'リンク': 'link', '儀式': 'ritual' }[m[1]];
    const asm = c.match(/(融合|S|X|リンク|儀式)召喚扱い/); if (asm) a.as = { '融合': 'fusion', 'S': 'synchro', 'X': 'xyz', 'リンク': 'link', '儀式': 'ritual' }[asm[1]];
    if (v === 'draw') { const d = c.match(/(\d+)枚/); if (d) a.n = +d[1]; } if (v === 'damage' || v === 'recover' || v === 'stat' || v === 'pay') { const d = c.match(/(\d+)(?:LP|ダメージ|アップ|ダウン)?/); const dd = c.match(/(\d{3,5})/); if (dd) a.amt = +dd[1]; if (/半分/.test(c)) a.half = true; if (/ダウン/.test(c)) a.down = true; }
    if (/守備表示で/.test(body)) a.pos = 'def'; if (/攻撃表示で/.test(body)) a.pos = 'atk'; if (/効果を無効にして/.test(body)) a.negated = true; if (/召喚条件を無視して/.test(body)) a.ignore = true;
    const to = body.match(/(自分|相手)フィールドに|このカードに|そのモンスターに|(?:自分の)?(魔法＆罠ゾーン|Pゾーン|フィールドゾーン)に/); if (to) a.to = to[0];
    if (/ターン終了時まで|エンドフェイズまで/.test(c)) a.until = 'eot'; return a; }
  return { v: null, ja: chunk };
}
function parseSentence(s) {
  const seq = /^その後、?/.test(s) ? 'then' : /^さらに、?/.test(s) ? 'also' : 'do';
  const chunks = []; let buf = '';
  for (const part of s.split('、')) { buf = buf ? buf + '、' + part : part; if (VERBS.some(([re]) => re.test(buf.replace(/できる$/, 'できる'))) || VERBS.some(([re]) => re.test(buf))) { chunks.push(buf); buf = ''; } }
  if (buf) { if (chunks.length) chunks[chunks.length - 1] += '、' + buf; else chunks.push(buf); }
  return { seq, ja: s, acts: chunks.map(parseAct) };
}
function parseEffect(ja0) {
  const t = Z(ja0).replace(/[\s　]+/g, ''), def = { }; if (!t) return def;
  const [main, ...bul] = t.split('●'); let actNote = null; const sents = splitJa(main).map(x => { const pm = x.match(/^(.*(?:発動できる|発動する))[（(](.*)[）)]$/); if (pm && actNote == null) { actNote = pm[2].replace(/。$/, ''); return pm[1]; } return x; });
  const ai = sents.findIndex(s => /(?:発動できる|発動する)$/.test(s) && !/発動できない/.test(s));
  let resol = sents;
  if (ai >= 0) { let head = sents[ai].replace(/(?:発動できる|発動する)$/, ''); { const pk = head.match(/以下の効果(?:から(\d+)つを選択して|を)?$/); if (pk) { if (pk[1]) def.pick = +pk[1]; head = head.slice(0, pk.index); } } def.act = { ja: sents[ai], opt: /発動できる$/.test(sents[ai]) }; if (actNote) def.act.note = actNote; if (ai > 0) def.pre = sents.slice(0, ai);
    let buf = ''; const cl = [];
    for (const part of head.split('、')) { if (!part) continue; buf = buf ? buf + '、' + part : part; if (/(?:場合に?|時に?|ターンに(?:\d度)?|フェイズ(?:\d)?に?|ステップに?|を対象として|として|度)$/.test(buf) || COST_RE.test(buf)) { cl.push(buf); buf = ''; } } if (buf) cl.push(buf);
    for (const c of cl) { let m;
      if (/を対象として$/.test(c)) { def.target = parseObj(c.replace(/を対象として$/, '')); }
      else if ((m = c.match(COST_RE)) && !/場合に?$|時に?$/.test(c)) { const body = c.slice(0, m.index).replace(/を$/, ''); const it = { act: COST_ACT(m[1]), ja: c }; const o = parseObj(body); if (/LP/.test(body)) { const d = body.match(/(\d+)/); if (d) it.amt = +d[1]; if (/半分/.test(body)) it.half = true; } else if (/X素材/.test(body)) { it.act = 'detach'; const d = body.match(/(\d+)つ/); it.n = d ? +d[1] : 1; } else if (/カウンター/.test(body)) { it.act = 'counter'; const d = body.match(/(\d+)つ/); if (d) it.n = +d[1]; it.what = (body.match(/([^の、]*カウンター)/) || [])[1]; } else it.obj = o; (def.cost = def.cost || []).push(it); }
      else if (/場合に?$/.test(c)) (def.cond = def.cond || []).push({ t: 'if', ja: c });
      else if (/時に?$/.test(c)) (def.cond = def.cond || []).push({ t: 'when', ja: c });
      else if (/ターンに(?:\d度)?$|フェイズ(?:\d)?に?$|ステップに?$/.test(c)) (def.cond = def.cond || []).push({ t: 'phase', ja: c });
      else if (/^\d+ターンに\d+度$/.test(c)) def.opt1 = c; else if (c && !/^以下の効果を?$|^以下の効果から\d+つを選択して$/.test(c)) (def.cond = def.cond || []).push({ t: 'other', ja: c });
      if (/以下の効果から(\d+)つを選択して/.test(c)) def.pick = +c.match(/以下の効果から(\d+)つ/)[1]; }
    resol = sents.slice(ai + 1); }
  def.steps = resol.map(parseSentence);
  if (bul.length) def.bullets = bul.map(b => { const bs = b.split('。').filter(Boolean); const sub = parseEffect(b.replace(/^[^：:]{1,14}[：:]/, '')); const lab = (b.match(/^([^：:。]{1,14})[：:]/) || [])[1]; return Object.assign({ ja: b }, lab ? { label: lab } : {}, sub); });
  return def;
}
(async () => {
  const { D, Y, DB, cards } = await boot({ quiet: true });
  for (const j of cards.values()) if (j.ja && j.ja.name && j.ko && j.ko.name) NAME.set(Z(j.ja.name).replace(/[\s　]+/g, ''), j.ko.name);
  // 카드군 이름: 일본어 원문과 한국어 텍스트의 따옴표를 순서대로 맞춰 가장 많이 나온 짝을 쓴다
  const votes = new Map();
  for (const j of cards.values()) { const a = [...Z(j.ja.effectText || '').replace(/[\s　]+/g, '').matchAll(/「([^」]+)」/g)].map(m => m[1]), b = [...String(j.ko.effectText || '').matchAll(/"([^"]+)"/g)].map(m => m[1].replace(/\([^)]*\)/g, '').trim() || m[1]); if (a.length !== b.length) continue; a.forEach((x, i) => { if (NAME.has(x)) return; const v = votes.get(x) || new Map(); v.set(b[i], (v.get(b[i]) || 0) + 1); votes.set(x, v); }); }
  for (const [x, v] of votes) ARCH.set(x, [...v].sort((p, q) => q[1] - p[1])[0][0]);
  const split = (text) => { const t = Z(text || ''); const lines = t.split('\n'); const res = { pre: '', effs: {} }; const body = lines.join('\n'); const ms = [...body.matchAll(/([①-⑳])：/g)];
    if (!ms.length) { res.effs.M = body; return res; } res.pre = body.slice(0, ms[0].index); ms.forEach((m, i) => { res.effs[m[1]] = body.slice(m.index + 2, i + 1 < ms.length ? ms[i + 1].index : body.length); }); return res; };
  const out = new Map(); const stat = { cards: 0, effs: 0, noJa: 0, acts: 0, unparsed: 0, costs: 0, targets: 0 }; const unp = new Map();
  for (const row of DB) { const j = cards.get(row.kid); if (!j) continue; stat.cards++;
    const per = new Map(); { const a = [...Z(j.ja.effectText || '').replace(/[\s　]+/g, '').matchAll(/「([^」]+)」/g)].map(m => m[1]), b = [...String(j.ko.effectText || '').matchAll(/"([^"]+)"/g)].map(m => m[1].replace(/\([^)]*\)/g, '').trim() || m[1]); if (a.length === b.length) a.forEach((x, i) => per.set(x, b[i])); }
    const sm = split(j.ja.effectText), sp = split(j.ja.pendulumEffectText); const isMon = row.ct === 'monster', persist = !isMon && ['continuous', 'field', 'equip'].includes(row.prop);
    const rec = { kid: row.kid, name: { ko: j.ko.name, ja: j.ja.name }, effs: [] };
    if (row.extra && sm.effs.M) { const ls = sm.effs.M.split('\n'); if (ls.length > 1 && !/。/.test(ls[0])) { rec.matJa = ls[0].trim(); const k1 = String(j.ko.effectText || '').split('\n')[0].trim(); rec.mat = pairOk(rec.matJa, k1) ? k1 : null; if (!rec.mat) PEND.push([rec, 'mat', rec.matJa]); sm.effs.M = ls.slice(1).join('\n'); } }
    const preAll = sm.pre.split('\n').flatMap(splitJa).map(x => x.trim()).filter(Boolean); const lim = preAll.filter(s => /ターンに\d+(?:度|枚)|デュエル中に\d+度/.test(s)), rules = preAll.filter(s => !lim.includes(s));
    // 머리 부분의 한국어 공식 문장: 자리와 숫자 · 이름이 모두 맞을 때만 붙인다
    const koPre = splitKo(String(j.ko.effectText || '').split(/[\u2460-\u2473]\s*[:：]/)[0]), koOf = new Map();
    if (Object.keys(sm.effs).length && !sm.effs.M) { if (koPre.length === preAll.length && preAll.every((x, i) => pairOk(x, koPre[i]))) preAll.forEach((x, i) => { koOf.set(x, koPre[i]); addTM(x, koPre[i]); }); else preAll.forEach(x => { const hit = koPre.find(k => pairOk(x, k) && nums(x)); if (hit && koPre.filter(k => pairOk(x, k)).length === 1) koOf.set(x, hit); }); }
    if (row.extra && !rec.matJa && rules.length && !/。/.test(rules[0]) && !/できない|できず|扱う/.test(rules[0])) { const mj = rules.shift(); rec.matJa = mj; rec.mat = koOf.get(mj) || null; if (!rec.mat) PEND.push([rec, 'mat', mj]); }
    if (rules.length) rec.rules = rules.map(x => { const r = { ja: x, ko: koOf.get(x) || null }; if (!r.ko) PEND.push([r, 'ko', x]); return r; }); if (lim.length) rec.limits = lim.map(s0 => { const s = s0; const r0 = (() => { const m = s.match(/このカード名の([①-⑳]*)(?:の)?効果は(それぞれ)?(\d+)ターンに(\d+)度しか/); return m ? { ja: s, effs: m[1] ? [...m[1]] : ['*'], n: +m[4], each: !!m[2], scope: 'name' } : { ja: s }; })(); r0.ko = koOf.get(s) || (r0.effs && /しか使用できない$/.test(s) && !/、/.test(s) ? `이 카드명의 ${r0.effs[0] === '*' ? '' : r0.effs.join('') + '의 '}효과는 ${r0.each ? '각각 ' : ''}1턴에 ${r0.n}번밖에 사용할 수 없다.` : null); if (!r0.ko) PEND.push([r0, 'ko', s]); return r0; });
    let effs = []; try { effs = D.duEffs({ id: -1, kid: row.kid }); } catch (e) {}
    for (const e of effs) { stat.effs++; const isP = String(e.key || '').startsWith('P'), num = String(e.key || '').replace(/^P/, ''), pool = isP ? sp.effs : sm.effs;
      let ja = e.isAct ? (persist ? '' : (pool['①'] || pool.M || '')) : (pool[num] || (num === 'M' || !num ? pool.M : '') || (Object.keys(pool).length === 1 ? Object.values(pool)[0] : ''));
      const d = { key: e.key || (e.isAct ? 'act' : 'M'), label: e.label, ko: e.text, ja, kind: e.isAct ? 'act' : e.kind, ss: e.ss, chain: e.isChain !== false, opt: e.opt !== false, src: e.src };
      let z = null; try { z = Y.actZone(Y.cardCache.get(row.kid), e); } catch (er) {} if (z) d.zone = z; if (e.dmgOK === true || e.dmgOK === false) d.dmg = e.dmgOK;
      if (!ja) { if (!(e.isAct && persist)) stat.noJa++; }
      else { const p = parseEffect(ja); Object.assign(d, p);
        // 한국어 공식 텍스트를 문장 단위로 맞춘다. 숫자 · 이름이 다르면 같은 문장이 아니라고 본다 (한국어판이 예전 판인 카드가 있다)
        { const koBody = String(e.text || '').replace(/^[\u2460-\u2473]\s*[:：]\s*/, ''); const kp = koBody.split('●'); alignKo(d, kp[0]);
          if ((d.bullets || []).length) { if (kp.length - 1 === d.bullets.length) d.bullets.forEach((bl, i) => alignKo(bl, kp[i + 1].replace(/^[^:：.]{1,16}[:：]\s*/, ''))); else d.bullets.forEach(bl => { if (bl.act) PEND.push([bl, 'actKo', bl.act.ja]); (bl.steps || []).forEach(q => PEND.push([q, 'ko', q.ja])); bl.koDiff = true; }); } }
        const fl = (e.faqLines || []).join('\n'); if (/対象を取る効果ではありません|対象を取りません/.test(fl) && !/対象を取る効果です/.test(fl)) d.tgt = false; else if (/対象を取る効果です|対象を取ります/.test(fl)) d.tgt = true; else d.tgt = !!d.target || (d.bullets || []).some(b => b.target); if (fl && /対象を取/.test(fl)) d.tgtSrc = 'faq';
        if (/同時に行われません|同時ではありません/.test(fl)) d.simul = false; else if (/同時に行われ(?:ます|る扱い)/.test(fl)) d.simul = true;
        const walk = (x) => { (x.steps || []).forEach(s => s.acts.forEach(a => { stat.acts++; if (!a.v) { stat.unparsed++; const k = a.ja.slice(-7); unp.set(k, (unp.get(k) || 0) + 1); } else { a.ko = VKO[a.v] + (a.kind ? ' (' + { fusion: '융합', synchro: '싱크로', xyz: '엑시즈', link: '링크', ritual: '의식' }[a.kind] + ')' : '') + (a.as ? ' (' + { fusion: '융합', synchro: '싱크로', xyz: '엑시즈', link: '링크', ritual: '의식' }[a.as] + ' 소환으로 취급)' : '') + (a.treat ? ' (' + a.treat + ')' : '') + (a.obj ? ': ' + objKo(a.obj, per) : '') + (a.n && a.v === 'draw' ? ' ' + a.n + '장' : '') + (a.amt ? ' ' + a.amt : '') + (a.half ? ' 절반' : '') + (a.opt ? ' (할 수 있다)' : '') + (a.passive ? ' (그렇게 된다)' : '') + (a.must && a.v !== 'must' ? ' (반드시 해야 한다)' : ''); } })); (x.cost || []).forEach(c => { stat.costs++; c.ko = ({ discard: '버리기', send: '묘지로 보내기', banish: '제외', banishFD: '뒷면으로 제외', release: '릴리스', pay: 'LP 지불', remove: '제거', bounce: '패로 되돌리기', toextra: '엑스트라 덱으로', todeck: '덱으로 되돌리기', reveal: '보여주기', detach: '엑시즈 소재 제거', counter: '카운터 제거' }[c.act]) + (c.obj ? ': ' + objKo(c.obj, per) : '') + (c.amt ? ' ' + c.amt : '') + (c.half ? ' 절반' : '') + (c.n ? ' ' + c.n + '개' : ''); }); if (x.target) { stat.targets++; x.targetKo = objKo(x.target, per); } (x.bullets || []).forEach(walk); };
        walk(d); }
      rec.effs.push(d); }
    { const nj = (Z(j.ja.effectText || '').match(/[\u2460-\u2473]：/g) || []).length, nk = (String(j.ko.effectText || '').match(/[\u2460-\u2473]\s*[:：]/g) || []).length; if (nj !== nk) rec.koOld = true; }
    out.set(row.kid, rec); }
  const markDiff = () => { for (const rec of out.values()) { const any = (x) => !!x.koDiff || (x.bullets || []).some(any); if (rec.effs.some(any)) rec.koDiff = true; } };
  // 자리로 맞추지 못한 문장: 같은 틀의 문장이 다른 카드의 한국어 공식 텍스트에 있으면 그 문장을 쓴다
  const left = []; let filled = 0;
  // 한국어판에 해당 문장이 없는 경우: 일본어 원문을 직접 옮긴 문장 (tools/ko_manual.json). 이름은 공식 한국어 이름으로 바꾼다.
  let MAN = {}; try { MAN = JSON.parse(fs.readFileSync(path.join(__dirname, 'ko_manual.json'), 'utf8')); } catch (e) {}
  const manual = (ja) => { const t = MAN[ja]; if (!t) return null; return josa(t.replace(/「((?:[^「」]|「[^「」]*」)+)」/g, (m, n) => { const key = Z(n).replace(/[\s\u3000]+/g, ''); return '"' + (NAME.get(key) || ARCH.get(key) || NAME.get(n) || ARCH.get(n) || n) + '"'; })); };
  let manN = 0;
  for (const [o, f, ja] of PEND) { const mk0 = manual(ja); if (mk0) { o[f] = mk0; o[f + 'Src'] = 'manual'; manN++; continue; } const k = lookTM(ja); if (k) { o[f] = k; o[f + 'Src'] = 'tm'; filled++; } else left.push(ja); }
  fs.writeFileSync(path.join(OUT, 'defs_diag.txt'), DIAG.join('\n')); fs.writeFileSync(path.join(OUT, 'defs_diag2.txt'), DIAG2.join('\n')); stat.diagSameCount = DIAG.length; stat.diagDiffCount = DIAG2.length;
  markDiff(); stat.koDiffCards = [...out.values()].filter(r => r.koDiff || r.koOld).length;
  stat.koManual = manN; stat.suspects = SUS.size; stat.koPending = PEND.length;
  { const items = []; const seen = new Set(); for (const [k, miss] of SUS) { const [ja, ko] = k.split('\t'); items.push({ ja, ko, flags: miss.join(', ') }); seen.add(ja); } for (const x of new Set(left)) if (!seen.has(x)) items.push({ ja: x, ko: null }); items.forEach((it, i) => { it.id = i; }); if (process.env.REVIEW_OUT) fs.writeFileSync(path.join(OUT, process.env.REVIEW_OUT), JSON.stringify(items)); stat.reviewItems = items.length; } stat.koFromOtherCards = filled; stat.koLeft = left.length; stat.koOldCards = [...out.values()].filter(r => r.koOld).length;
  { const cnt = new Map(); left.forEach(x => cnt.set(x, (cnt.get(x) || 0) + 1)); fs.writeFileSync(path.join(OUT, 'defs_noko.txt'), [...cnt].sort((p, q) => q[1] - p[1]).map(x => x[1] + '\t' + x[0]).join('\n')); stat.koLeftDistinct = cnt.size; }
  const dir = path.join(__dirname, '..', 'data', 'defs'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const buckets = new Map(); for (const [kid, rec] of out) { const b = Math.floor(kid / 400); if (!buckets.has(b)) buckets.set(b, {}); buckets.get(b)[kid] = rec; }
  let bytes = 0; for (const [b, o] of buckets) { const s = JSON.stringify(o); bytes += s.length; fs.writeFileSync(path.join(dir, b + '.json'), s); }
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ schema: 2, built: new Date().toISOString().slice(0, 10), per: 400, cards: out.size, basis: '일본어 원문 + 공식 FAQ' }));
  console.log(JSON.stringify(stat), 'files', buckets.size, 'MB', (bytes / 1e6).toFixed(1));
  console.log([...unp].sort((a, b) => b[1] - a[1]).slice(0, 60).map(x => x[1] + ' ' + x[0]).join(' | '));
  fs.writeFileSync(path.join(OUT, 'defs_unparsed.txt'), [...unp].sort((a, b) => b[1] - a[1]).map(x => x[1] + ' ' + x[0]).join('\n'));
  process.exit(0);
})().catch(e => { console.error(e.stack); process.exit(1); });
