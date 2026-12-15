"""카드 효과 정리 파일 생성: data/defs/*.json → data/effects.json

듀얼 보드가 읽는 「카드 효과를 정리한 파일」 하나를 만든다.
  - data/defs  : 화면에 보여 주는 문장(일본어 원문 · 한국어) 중심. 카드 상세 화면용.
  - data/effects.json : 판정에 쓰는 구조만. 문장은 구조로 읽지 못한 부분에만 남긴다.

효과마다 적는 것
  kind · ss · zone · opt     효과의 종류 / 스펠 스피드 / 발동 위치 / 임의 · 강제
  limit                      횟수 제한: per(turn | duel | faceup) · scope(name | card) · n · group(어느 쪽이든 1개)
  when[]                     어떤 상황에 발동하는가 (phase | state | event | happened)
  cost[] · target            코스트 · 대상
  steps[].acts[]             처리 동작. 이동이면 mv { from, to, how }, 제약이면 lock { who, what, only, until, since }
읽지 못한 부분은 ok: false 와 원문(ja)을 남긴다 — 맞다고 간주하지 않는다.

사용법
  python tools/build_effects.py            # data/effects.json 생성 + 읽은 비율 출력
  python tools/build_effects.py --report   # 읽지 못한 문장을 많이 나오는 순으로 출력
"""
import argparse, collections, glob, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFS = os.path.join(ROOT, 'data', 'defs')
OUT = os.path.join(ROOT, 'data', 'effects.json')

Z2H = str.maketrans('０１２３４５６７８９', '0123456789')
CIRC = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'

# ---------------------------------------------------------------- 명사구: 「누구의 · 어디의 · 어떤 카드」
ZONES = [('EXモンスターゾーン', 'emz'), ('エクストラモンスターゾーン', 'emz'), ('メインモンスターゾーン', 'mz'), ('モンスターゾーン', 'mz'),
         ('魔法＆罠ゾーン', 'st'), ('魔法&罠ゾーン', 'st'), ('魔法・罠ゾーン', 'st'), ('フィールドゾーン', 'fz'), ('Pゾーン', 'pz'), ('ペンデュラムゾーン', 'pz'),
         ('EXデッキ', 'extra'), ('エクストラデッキ', 'extra'), ('融合デッキ', 'extra'), ('デッキ', 'deck'), ('手札', 'hand'), ('墓地', 'gy'),
         ('除外されている', 'ban'), ('除外状態', 'ban'), ('ゲームから除外された', 'ban'), ('フィールド上', 'field'), ('フィールド', 'field')]
TYPES = [('融合モンスター', '융합'), ('Sモンスター', '싱크로'), ('シンクロモンスター', '싱크로'), ('Xモンスター', '엑시즈'), ('エクシーズモンスター', '엑시즈'),
         ('Lモンスター', '링크'), ('リンクモンスター', '링크'), ('儀式モンスター', '의식'), ('Pモンスター', '펜듈럼'), ('ペンデュラムモンスター', '펜듈럼'),
         ('効果モンスター', '효과'), ('通常モンスター', '일반'), ('チューナー', '튜너'), ('トークン', '토큰'),
         ('装備魔法', '장착 마법'), ('永続魔法', '지속 마법'), ('フィールド魔法', '필드 마법'), ('速攻魔法', '속공 마법'), ('儀式魔法', '의식 마법'), ('通常魔法', '일반 마법'),
         ('永続罠', '지속 함정'), ('カウンター罠', '카운터 함정'), ('通常罠', '일반 함정'), ('装備カード', '장착 카드'),
         ('魔法・罠', '마법 / 함정'), ('魔法', '마법'), ('罠', '함정'), ('モンスター', '몬스터'), ('カード', '카드')]
FACES = [('表側攻撃表示', ('up', 'atk')), ('表側守備表示', ('up', 'def')), ('裏側守備表示', ('down', 'def')), ('表側表示', ('up', None)), ('裏側表示', ('down', None)),
         ('攻撃表示', (None, 'atk')), ('守備表示', (None, 'def'))]
ATTRS = '闇光地水炎風神'
ATTR_EN = {'闇': 'dark', '光': 'light', '地': 'earth', '水': 'water', '炎': 'fire', '風': 'wind', '神': 'divine'}
RACES = {'魔法使い族': '마법사족', 'ドラゴン族': '드래곤족', 'アンデット族': '언데드족', '獣戦士族': '야수전사족', '戦士族': '전사족', '鳥獣族': '비행야수족', '幻神獣族': '환신야수족', '獣族': '야수족',
         '悪魔族': '악마족', '天使族': '천사족', '昆虫族': '곤충족', '恐竜族': '공룡족', '爬虫類族': '파충류족', '魚族': '어류족', '海竜族': '해룡족', '水族': '물족', '炎族': '화염족', '雷族': '번개족',
         '岩石族': '암석족', '植物族': '식물족', '機械族': '기계족', 'サイキック族': '사이킥족', '創造神族': '창조신족', '幻竜族': '환룡족', 'サイバース族': '사이버스족', '幻想魔族': '환상마족'}
# 명사구에서 뜻 없이 남는 글자 (조사 · 연결어)
NP_NOISE = re.compile(r'[のがをにでとはもへ・、,\s]|から|存在する|存在している|いる|ある|上|中|以外|及び|または|または|自身|元々|その|この|他|それぞれ|同じ|持つ|なる|する|した|いずれか|合計')


def mask(s):
    """「…」 안의 카드명은 문법으로 읽으면 안 되므로 자리표로 바꾼다."""
    names = []
    def rep(m):
        names.append(m.group(1)); return '「%d」' % (len(names) - 1)
    return re.sub(r'「([^」]*)」', rep, s.translate(Z2H)), names


def np(s, names):
    """명사구를 읽는다. 「A または B」 는 anyOf 로 나눈다."""
    core = re.sub(r'自分または相手|自分か相手', '自分・相手', s)
    parts = re.split(r'または|もしくは|か(?=「)', core)
    if len(parts) > 1 and all(parts):
        qs = [np1(x, names) for x in parts]
        return {'anyOf': qs, 'ok': all(q['ok'] for q in qs)}
    return np1(core, names)


def np1(s, names):
    """명사구 하나를 읽는다. 다 읽으면 ok: True, 남는 글자가 있으면 ok: False + rest."""
    o = {}; t = s
    def take(pat, fn, flags=0):
        nonlocal t
        m = re.search(pat, t, flags)
        if m: fn(m); t = t[:m.start()] + ' ' + t[m.end():]
        return m
    # 이 카드 / 이 카드 이외
    if take(r'このカード以外の?', lambda m: o.__setitem__('other', True)): pass
    elif take(r'このカード(?!名)', lambda m: o.__setitem__('self', True)): pass   # 「フィールドのこのカード」 의 위치는 아래에서 따로 읽는다
    take(r'他の', lambda m: o.__setitem__('other', True))
    # 이름 제외: 「X」以外の
    def ex(m): o.setdefault('exceptNames', []).extend(names[int(i)] for i in re.findall(r'「(\d+)」', m.group(0)))
    take(r'(?:「\d+」)+以外の?', ex)
    # 누구의
    if take(r'自分・相手|お互い|自分及び相手|自分または相手|自分か相手', lambda m: o.__setitem__('whose', 'either')): pass
    elif take(r'相手', lambda m: o.__setitem__('whose', 'opp')): pass
    elif take(r'自分', lambda m: o.__setitem__('whose', 'self')): pass
    elif take(r'元々の持ち主|持ち主', lambda m: o.__setitem__('whose', 'owner')): pass
    # 위치
    for ja, z in ZONES:
        while ja in t:
            o.setdefault('zones', [])
            if z not in o['zones']: o['zones'].append(z)
            t = t.replace(ja, ' ', 1)
    # 표시 형식
    for ja, (face, pos) in FACES:
        if ja in t:
            if face: o['face'] = face
            if pos: o['pos'] = pos
            t = t.replace(ja, ' ', 1); break
    # 이름 · 카드군
    def nm(m):
        o.setdefault('names', []).append({'ja': names[int(m.group(1))], 'set': bool(m.group(2))})
    while take(r'「(\d+)」(と名のついた|モンスター|カード|魔法|罠|[SXLP]モンスター|融合モンスター|儀式モンスター|チューナー)?', nm):
        t2 = t  # 「X」モンスター 의 종류 단어는 아래에서 다시 읽어야 하므로 되돌려 놓는다
        last = o['names'][-1]
        if last['set']:
            pass
    # 종족 · 속성
    for ja, ko in RACES.items():   # 긴 이름이 먼저 (獣戦士族 → 戦士族 → 獣族)
        if ja in t: o.setdefault('races', []).append(ko); t = t.replace(ja, ' ')
    for m in re.finditer(r'([%s])属性' % ATTRS, t): o.setdefault('attrs', []).append(ATTR_EN[m.group(1)])
    t = re.sub(r'[%s]属性' % ATTRS, ' ', t)
    # 레벨 · 랭크 · 공격력 · 수비력
    def num(key):
        def f(m):
            cmp = {'以下': '<=', '以上': '>=', None: '='}[m.group(2)]
            o[key] = [cmp, int(m.group(1))]
        return f
    take(r'レベル(\d+)(以下|以上)?', num('lv')); take(r'ランク(\d+)(以下|以上)?', num('rank')); take(r'リンク(\d+)(以下|以上)?', num('link'))
    take(r'攻撃力(\d+)(以下|以上)?', num('atk')); take(r'守備力(\d+)(以下|以上)?', num('def'))
    # 장수
    def cnt(m):
        o['n'] = int(m.group(1))
        if m.group(2) == 'まで': o['upto'] = True
        if m.group(2) == '以上': o['min'] = True
    take(r'(\d+)[体枚](まで|以上)?', cnt)
    take(r'全て|すべて', lambda m: o.__setitem__('all', True))
    # 카드 종류
    for ja, ko in TYPES:
        if ja in t:
            o.setdefault('types', [])
            if ko not in o['types']: o['types'].append(ko)
            t = t.replace(ja, ' ')
    # 「X」モンスター 로 종류 단어를 이미 먹은 경우 보충
    for m in re.finditer(r'「\d+」(モンスター|魔法|罠|カード|[SXLP]モンスター|融合モンスター|儀式モンスター|チューナー)', s):
        ko = dict(TYPES).get(m.group(1))
        if ko and ko not in o.setdefault('types', []): o['types'].append(ko)
    rest = NP_NOISE.sub('', t)
    if len([x for x in o.get('names', []) if not x['set']]) > 1: rest = rest or '(이름 여러 개)'
    o['ok'] = not rest
    if rest: o['rest'] = rest
    return o


# ---------------------------------------------------------------- 발동 조건
PH = {'ドローフェイズ': 'draw', 'スタンバイフェイズ': 'standby', 'メインフェイズ1': 'main1', 'メインフェイズ2': 'main2', 'メインフェイズ': 'main',
      'バトルフェイズ': 'battle', 'エンドフェイズ': 'end', 'ダメージステップ': 'damage', 'ターン': None}
PHASES = 'メインフェイズ1|メインフェイズ2|メインフェイズ|バトルフェイズ|エンドフェイズ|スタンバイフェイズ|ドローフェイズ'
WHO = {'自分・相手': 'either', 'お互い': 'either', '自分': 'self', '相手': 'opp', '': 'either'}
SUMMON = {'召喚・特殊召喚': ['ns', 'ss'], '召喚・反転召喚・特殊召喚': ['ns', 'flip', 'ss'], '召喚・反転召喚': ['ns', 'flip'], '反転召喚・特殊召喚': ['flip', 'ss'],
          '通常召喚': ['ns'], '特殊召喚': ['ss'], '反転召喚': ['flip'], 'アドバンス召喚': ['adv'], '融合召喚': ['fusion'], 'S召喚': ['synchro'], 'シンクロ召喚': ['synchro'],
          'X召喚': ['xyz'], 'エクシーズ召喚': ['xyz'], 'L召喚': ['link'], 'リンク召喚': ['link'], '儀式召喚': ['ritual'], 'P召喚': ['pendulum'], 'ペンデュラム召喚': ['pendulum'], '召喚': ['ns']}
SUMRE = '|'.join(sorted(map(re.escape, SUMMON), key=len, reverse=True))
CAUSE = [('戦闘・効果で', ['battle', 'effect']), ('戦闘または効果で', ['battle', 'effect']), ('戦闘及び効果で', ['battle', 'effect']), ('戦闘または相手の効果で', ['battle', 'oppEffect']), ('相手の効果で', ['oppEffect']),
         ('相手によって', ['opp']), ('戦闘によって', ['battle']), ('効果によって', ['effect']), ('カードの効果で', ['effect']), ('カードの効果によって', ['effect']), ('戦闘で', ['battle']), ('効果で', ['effect'])]
TAIL = r'(?:場合|時)に?$'


def subject(s, names):
    return np(s, names) if s else {'ok': True}


PHPRE = re.compile(r'^((?:自分・相手|お互い|自分|相手)?の?(?:メインフェイズ1|メインフェイズ2|メインフェイズ|バトルフェイズ|エンドフェイズ|スタンバイフェイズ|ドローフェイズ|ターン)(?:開始時|終了時)?に)、?(?=.{4,})')


def cond_parse(ja0):
    """조건 절 → 구조의 목록 (앞에 붙은 페이즈 절은 따로 뗀다)."""
    s = re.sub(r'^また、', '', ja0.strip().rstrip('、,'))
    m = PHPRE.match(s.translate(Z2H))
    if m and not re.fullmatch(r'\d+度', s.translate(Z2H)[m.end():]):
        a = cond_parse1(s[:m.end(1)]); b = cond_parse1(s[m.end():])
        if a['t'] == 'phase': return [a, b]
    return [cond_parse1(s)]


def cond_parse1(ja0):
    """조건 절 하나 → 구조. 읽지 못하면 {'t': 'raw'}."""
    s, names = mask(ja0.strip().rstrip('、,'))
    m = re.fullmatch(r'(?:自分・相手ターンに|自分ターンに|相手ターンに)?1ターンに(\d+)度(?:だけ)?、?', s)
    if m: return {'t': 'softLimit', 'n': int(m.group(1)), 'turn': 'opp' if s.startswith('相手') else 'self' if s.startswith('自分ターン') else 'either'}
    # 페이즈 · 턴
    m = re.fullmatch(r'(自分・相手|お互い|自分|相手)?の?((?:メインフェイズ1|メインフェイズ2|メインフェイズ|バトルフェイズ|エンドフェイズ|スタンバイフェイズ|ドローフェイズ|ダメージステップ|ターン)(?:(?:及び|・)(?:メインフェイズ|バトルフェイズ|エンドフェイズ|スタンバイフェイズ))*)(開始時|終了時|時)?に?(?:(\d+)度)?', s)
    if m:
        ph = [PH[x] for x in re.split(r'及び|・', m.group(2)) if PH.get(x)]
        o = {'t': 'phase', 'turn': WHO[m.group(1) or '']}
        if ph: o['phase'] = ph
        if m.group(3) in ('開始時', '終了時'): o['at'] = 'start' if m.group(3) == '開始時' else 'end'
        if m.group(4): o['n'] = int(m.group(4))
        return o
    # 다음 페이즈: 「次の(自分)スタンバイフェイズに」 — 자격은 지금 생기고, 발동은 다음 그 페이즈
    m = re.fullmatch(r'次の(自分・相手|自分|相手)?の?(?:ターンの)?(%s)(開始時|終了時)?に' % PHASES, s)
    if m:
        o = {'t': 'phase', 'turn': WHO[m.group(1) or ''], 'phase': [PH[m.group(2)]], 'window': 'next'}
        if m.group(3): o['at'] = 'start' if m.group(3) == '開始時' else 'end'
        return o
    # 일어난 일 + 발동 시점: 「…が墓地へ送られたターンのエンドフェイズに」「…が除外された次のターンのスタンバイフェイズに」「…が戦闘を行ったバトルフェイズ終了時に」
    #   window = 자격이 유효한 기간, at = 실제로 발동하는 시점
    m = re.fullmatch(r'(.+?た)(次の)?(自分・相手|自分|相手)?の?ターンの(%s)(開始時|終了時)?に' % PHASES, s) or re.fullmatch(r'(.+?た)()()(バトルフェイズ|ダメージステップ)(開始時|終了時)に', s)
    if m:
        ev = event_parse(m.group(1) + '場合', names)
        if ev:
            same = not m.group(2) and not s[m.end(1):].startswith(('次', '自', '相', 'の', 'タ'))
            ev.update({'t': 'happened', 'window': 'nextTurn' if m.group(2) else 'thisBattlePhase' if same and m.group(4) == 'バトルフェイズ' else 'thisBattle' if same else 'thisTurn'})
            at = {'phase': PH[m.group(4)]}
            if m.group(5): at['at'] = 'start' if m.group(5) == '開始時' else 'end'
            if m.group(3): at['turn'] = WHO[m.group(3)]
            ev['at'] = at; ev.pop('timing', None); return ev
    # 이 턴에 그런 일이 있었는가: 「…が手札に戻った自分・相手ターンに」 — 그 턴 안이면 언제든
    m = re.fullmatch(r'(.+?)(た)(自分・相手|自分|相手)?ターンに', s)
    if m:
        ev = event_parse(m.group(1) + 'た場合', names)
        if ev: ev.update({'t': 'happened', 'window': 'thisTurn', 'turn': WHO[m.group(3) or '']}); ev.pop('timing', None); return ev
    # 상태: 「…が…に存在する場合」
    m = re.fullmatch(r'(.+?)が(.+?)に(?:表側表示で)?(存在する|存在しない|存在し)(?:場合|限り|時)に?', s)
    if m:
        sub = subject(m.group(1), names); loc = np(m.group(2), names)
        if 'zones' in loc and loc['ok']:
            o = {'t': 'state', 'subj': sub, 'in': loc['zones'], 'exists': m.group(3) != '存在しない'}
            if loc.get('whose'): o['whose'] = loc['whose']
            o['ok'] = sub['ok']
            return o
    # 상태: 「(自分・相手)フィールドに…が存在する場合」
    m = re.fullmatch(r'((?:自分・相手|お互い|自分|相手)?の?(?:フィールド上?|墓地|手札|メインモンスターゾーン|モンスターゾーン|魔法＆罠ゾーン|フィールドゾーン|Pゾーン|EXモンスターゾーン))に(.+?)が(?:表側表示で)?(存在する|存在しない|存在せず)(?:場合|限り|時)に?', s)
    if m:
        loc = np(m.group(1), names); sub = subject(m.group(2), names)
        o = {'t': 'state', 'subj': sub, 'in': loc.get('zones', []), 'exists': m.group(3) == '存在する', 'ok': sub['ok'] and loc['ok']}
        if loc.get('whose'): o['whose'] = loc['whose']
        return o
    # 상태: 장착 · 엑시즈 소재
    m = re.fullmatch(r'このカードが(.*?)(装備カード|装備魔法カード)を装備している(?:場合|限り)に?', s)
    if m:
        o = {'t': 'state', 'subj': {'self': True, 'ok': True}, 'has': 'equip', 'ok': True}
        if m.group(1): q = np(m.group(1), names); o['of'] = q; o['ok'] = q['ok']
        return o
    m = re.fullmatch(r'このカードが(.*?)装備(?:されて|カード扱いで装備されて|カード扱いとして装備されて)いる(?:場合|限り)に?', s)
    if m:
        o = {'t': 'state', 'subj': {'self': True, 'ok': True}, 'is': 'equipped', 'ok': True}
        g = m.group(1).rstrip('に')
        if g: q = np(g, names); o['host'] = q; o['ok'] = q['ok']
        return o
    m = re.fullmatch(r'このカードが(.*?)を(?:X|エクシーズ)素材として(?:いる|持っている)(?:場合|限り)に?', s)
    if m:
        q = np(m.group(1), names); return {'t': 'state', 'subj': {'self': True, 'ok': True}, 'has': 'material', 'of': q, 'ok': q['ok']}
    if re.fullmatch(r'このカードが(?:X|エクシーズ)素材を持っている(?:場合|限り)に?', s): return {'t': 'state', 'subj': {'self': True, 'ok': True}, 'has': 'material', 'ok': True}
    if re.fullmatch(r'このカードに(?:X|エクシーズ)素材が(?:無い|ない)(?:場合|限り)に?', s): return {'t': 'state', 'subj': {'self': True, 'ok': True}, 'has': 'material', 'exists': False, 'ok': True}
    ev = event_parse(s, names)
    if ev: return ev
    # ----- 발동할 때 정하는 것: 선언 · 대상 지정 (조건과 같은 자리에 적는다) -----
    # 선언: 「属性を1つ宣言して」「カード名を1つ宣言して」「1～12までの任意のレベルを宣言して」
    m = re.fullmatch(r'(属性|種族|カード名|カードの種類(?:（[^）]*）)?|モンスターの種類|レベル)を(\d+)(?:つ|種類)宣言して', s)
    if m:
        what = {'属性': 'attr', '種族': 'race', 'カード名': 'name', 'レベル': 'level'}.get(m.group(1), 'kind')
        return {'t': 'declare', 'what': what, 'n': int(m.group(2))}
    m = re.fullmatch(r'(\d+)[～~から](\d+)までの(?:任意の)?レベルを(?:1つ)?宣言して', s)
    if m: return {'t': 'declare', 'what': 'level', 'n': 1, 'range': [int(m.group(1)), int(m.group(2))]}
    # 대상 지정: 「…を1体選択して」「…を2体まで対象として」
    m = re.fullmatch(r'(.+?)を(選択して|対象として|対象とし|選択し|選んで)(?:このカードを)?', s)
    if m:
        q = np(re.sub(r'(?<=[体枚])まで$', 'まで', m.group(1)), names)
        o = {'t': 'target', 'obj': q, 'targets': m.group(2).startswith('対象') or m.group(2).startswith('選択'), 'ok': q['ok'] and bool(q.get('n') or q.get('all'))}
        return o
    # 수치 비교: LP · 패의 장수
    m = re.fullmatch(r'(自分|相手)のLPが(相手|自分)より(少ない|多い|低い|高い)(?:場合|時)に?', s)
    if m: return {'t': 'compare', 'a': 'lp.' + WHO[m.group(1)], 'op': '<' if m.group(3) in ('少ない', '低い') else '>', 'b': 'lp.' + WHO[m.group(2)]}
    m = re.fullmatch(r'(自分|相手)のLPが(\d+)(以下|以上)の?(?:場合|時)に?', s)
    if m: return {'t': 'compare', 'a': 'lp.' + WHO[m.group(1)], 'op': '<=' if m.group(3) == '以下' else '>=', 'b': int(m.group(2))}
    m = re.fullmatch(r'(自分|相手)の手札が(\d+)枚(以下|以上)?の?(?:場合|時)に?', s)
    if m: return {'t': 'compare', 'a': 'hand.' + WHO[m.group(1)], 'op': {'以下': '<=', '以上': '>=', None: '='}[m.group(3)], 'b': int(m.group(2))}
    m = re.fullmatch(r'(自分|相手)の手札が(相手|自分)より(少ない|多い)(?:場合|時)に?', s)
    if m: return {'t': 'compare', 'a': 'hand.' + WHO[m.group(1)], 'op': '<' if m.group(3) == '少ない' else '>', 'b': 'hand.' + WHO[m.group(2)]}
    return {'t': 'raw', 'ok': False}


def event_parse(s, names):
    """「…が…した場合 / 時」: 무슨 일이 일어났는가."""
    m0 = re.search(r'(場合|時)に?$', s)
    if not m0: return None
    timing = 'if' if m0.group(1) == '場合' else 'when'
    b = s[:m0.start()]
    out = lambda d: dict({'t': 'event', 'timing': timing}, **d)
    def fin(sub, d):
        d['subj'] = sub; d['ok'] = bool(sub.get('ok')) and d.get('ok', True)
        return out(d)
    # 공격 선언
    m = re.fullmatch(r'(.*?)の?(直接)?攻撃宣言', b)
    if m: return fin(subject(m.group(1), names), dict({'ev': 'attack'}, **({'direct': True} if m.group(2) else {})))
    # 효과의 발동: 「相手が(…の)効果を発動した」
    m = re.fullmatch(r'(自分・相手|お互い|自分|相手)?が?(.*?)(?:の効果|カード|効果)を発動した', b)
    if m and ('効果' in b or 'カード' in b):
        o = {'ev': 'activate', 'by': WHO[m.group(1) or ''], 'ok': True}
        g = m.group(2)
        if g:
            zs = [z for ja, z in ZONES if ja in g]
            kinds = [k for ja, k in (('モンスター', 'monster'), ('魔法', 'spell'), ('罠', 'trap')) if ja in g]
            rest = g
            for ja, _ in ZONES: rest = rest.replace(ja, '')
            rest = re.sub(r'モンスター|魔法|罠|カード|[の・及びまたは、]', '', rest)
            if zs: o['where'] = zs   # 어디에 있는 카드의 효과인가
            if kinds: o['kinds'] = kinds
            if rest: q = np(g, names); o['of'] = q; o['ok'] = q['ok']
        return out(o)
    # 주어 が 동사
    m = re.fullmatch(r'(.+?)が(.+)', b)
    if not m: return None
    sub = subject(m.group(1), names); v = m.group(2)
    by = None
    mb = re.match(r'((?:自分|相手)の)?((?:「\d+」)+(?:モンスター|カード|魔法カード|罠カード|魔法・罠カード)?|(?:魔法|罠|魔法・罠)カード)の効果(?:で|によって)', v)
    if mb:
        q = np((mb.group(1) or '') + mb.group(2), names)
        if q['ok']: q.pop('ok'); by = q; v = v[mb.end():]
    cause = ['effect'] if by else None
    for ja, c in ([] if by else CAUSE):
        if ja in v: cause = c; v = v.replace(ja, '', 1); break
    d = {}
    if cause: d['cause'] = cause
    if by: d['byEffectOf'] = by   # 누구의 효과로 일어났는가
    # 「ドロー以外の方法で」: 방법에 「~이외」
    mx = re.match(r'ドロー以外の方法で', v)
    if mx: d['exceptHow'] = ['draw']; v = v[mx.end():]
    # 용도: 「S素材として」「融合召喚の素材となって」 — 출발지는 묻지 않고, 무엇에 쓰여서 갔는지만 적는다
    mu = re.match(r'(融合|S|シンクロ|X|エクシーズ|L|リンク|儀式)(?:召喚の)?素材(?:として|となって?|になって?|とされて)', v)
    if mu:
        d['as'] = {'融合': 'fusion', 'S': 'synchro', 'シンクロ': 'synchro', 'X': 'xyz', 'エクシーズ': 'xyz', 'L': 'link', 'リンク': 'link', '儀式': 'ritual'}[mu.group(1)] + 'Material'
        v = v[mu.end():]
    # 소환
    mm = re.fullmatch(r'(%s)(?:に成功)?(?:した|された|されて)' % SUMRE, v)
    if mm: d.update({'ev': 'summon', 'how': SUMMON[mm.group(1)]}); return fin(sub, d)
    mm = re.fullmatch(r'(.+?)(?:から|の効果で)?(%s)(?:に成功)?(?:した|された)' % SUMRE, v)
    if mm:
        q = np(mm.group(1), names)
        if q['ok'] and q.get('zones'): d.update({'ev': 'summon', 'how': SUMMON[mm.group(2)], 'from': q['zones']}); return fin(sub, d)
    if re.fullmatch(r'リバースした', v): d['ev'] = 'flip'; return fin(sub, d)
    # 이동: (어디에서) 어디로
    MV = [(r'墓地へ送られた', 'gy', 'send'), (r'墓地に送られた', 'gy', 'send'), (r'除外された', 'ban', 'banish'), (r'ゲームから除外された', 'ban', 'banish'),
          (r'手札に戻った', 'hand', 'bounce'), (r'手札に戻された', 'hand', 'bounce'), (r'手札に加わった', 'hand', 'add'), (r'デッキに戻った', 'deck', 'todeck'), (r'デッキに戻された', 'deck', 'todeck'),
          (r'破壊された', None, 'destroy'), (r'破壊され墓地へ送られた', 'gy', 'destroy'), (r'破壊されて墓地へ送られた', 'gy', 'destroy'), (r'リリースされた', None, 'release'),
          (r'捨てられた', 'gy', 'discard'), (r'手札から捨てられた', 'gy', 'discard'), (r'EXデッキに表側表示?で?加わった', 'extra', 'toExtra'), (r'フィールドから離れた', None, 'leave')]
    for pat, to, how in MV:
        mm = re.fullmatch(r'(?:(.+?)から)?' + pat, v)
        if mm:
            d.update({'ev': 'move', 'how': how})
            if to: d['to'] = to
            if mm.group(1):
                q = np(mm.group(1), names)
                if not (q['ok'] and q.get('zones')): d['ok'] = False
                else: d['from'] = q['zones']
            if how == 'leave': d['from'] = ['field']
            return fin(sub, d)
    # 전투
    mm = re.fullmatch(r'(相手)?(?:モンスター)?を破壊(?:した|し墓地へ送った)', v)
    if mm and cause == ['battle']: d.update({'ev': 'battleDestroy'}); return fin(sub, d)
    mm = re.fullmatch(r'(相手|自分)に戦闘ダメージを与えた', v)
    if mm: d.update({'ev': 'battleDamage', 'to': WHO[mm.group(1)]}); d.pop('cause', None); return fin(sub, d)
    if re.fullmatch(r'攻撃対象に選択された', v): d['ev'] = 'attacked'; return fin(sub, d)
    mm = re.fullmatch(r'(?:(相手|自分)?の?(?:モンスター)?と)?戦闘を行った', v)
    if mm:
        d['ev'] = 'battled'
        if mm.group(1): d['vs'] = WHO[mm.group(1)]
        return fin(sub, d)
    if re.fullmatch(r'攻撃した|攻撃を行った', v): d['ev'] = 'attacked1'; return fin(sub, d)
    if re.fullmatch(r'(?:相手の)?効果の対象になった', v): d['ev'] = 'targeted'; return fin(sub, d)
    return None


# ---------------------------------------------------------------- 횟수 제한
def limits_parse(card):
    """카드의 횟수 제한 문장 → 효과 번호별 제한."""
    by = {}
    for l in card.get('limits') or []:
        s = l['ja'].translate(Z2H)
        for part in re.split(r'(?<=できず)、|(?<=できない)。', s):
            if not part: continue
            per = 'duel' if 'デュエル中' in part else 'turn' if 'ターンに' in part else None
            mn = re.search(r'(\d+)(?:度|枚|回)', part)
            if not per or not mn: continue
            n = int(mn.group(1))
            keys = re.search(r'([%s]+)の(?:モンスター|P|ペンデュラム)?効果' % CIRC, part)
            base = {'per': per, 'scope': 'name', 'n': n}
            if re.search(r'(?:このカード名のカード|」)は1ターンに1枚しか発動できな?', part):
                by.setdefault('act', dict(base, what='activation')); continue
            if '特殊召喚' in part and '効果' not in part:
                by.setdefault('proc', dict(base, what='summon')); continue
            if keys:
                ks = list(keys.group(1))
                group = 'いずれか1つ' in part and len(ks) > 1
                for k in ks:
                    o = dict(base)
                    if group: o['group'] = ks
                    if '同一チェーン上では発動できない' in s: o['oncePerChain'] = True
                    by[k] = o
            elif re.search(r'(?:このカード名|」)の(?:モンスター|P|ペンデュラム)?効果は', part):
                by['*'] = dict(base, group='*')
    return by


def eff_limit(e, card_limits):
    k = e.get('key')
    lim = card_limits.get(k) or card_limits.get('*')
    if e.get('kind') == 'act' or k in ('発動', 'A'): lim = card_limits.get('act') or lim
    ja = (e.get('ja') or '').translate(Z2H)
    if not lim:
        m = re.search(r'デュエル中に(\d+)度', ja)
        if m: lim = {'per': 'duel', 'scope': 'name' if 'このカード名' in ja else 'card', 'n': int(m.group(1))}
    if not lim:
        m = re.search(r'フィールド上に表側表示で存在する限り(\d+)度', ja)
        if m: lim = {'per': 'faceup', 'scope': 'card', 'n': int(m.group(1))}
    if not lim:
        m = re.search(r'1ターンに(\d+)度', ja)
        if m: lim = {'per': 'turn', 'scope': 'card', 'n': int(m.group(1))}
    return lim


# ---------------------------------------------------------------- 처리 동작: 이동 · 제약
# 동사 → (도착지, 방법). 출발지는 대상(obj)의 zones 에서 온다.
MOVE = {'ss': ('mz', 'summon'), 'add': ('hand', 'add'), 'destroy': ('gy', 'destroy'), 'banish': ('ban', 'banish'), 'send': ('gy', 'send'),
        'todeck': ('deck', 'todeck'), 'draw': ('hand', 'draw'), 'bounce': ('hand', 'bounce'), 'discard': ('gy', 'discard'), 'release': ('gy', 'release'),
        'equip': ('st', 'equip'), 'attach': ('material', 'attach'), 'detach': ('gy', 'detach'), 'exsummon': ('mz', 'summon'), 'mill': ('gy', 'send'), 'excavate': (None, 'excavate')}
WHAT = [('エクストラデッキから特殊召喚|EXデッキから特殊召喚', 'ssExtra'), ('特殊召喚', 'ss'), ('通常召喚|召喚・反転召喚|召喚', 'ns'), ('バトルフェイズを行えない|バトルフェイズを行う事ができない', 'battlePhase'),
        ('直接攻撃', 'directAttack'), ('攻撃できない|攻撃宣言できない|攻撃する事ができない', 'attack'), ('効果を発動できない|発動できない|発動する事ができない', 'activate'),
        ('セットできない', 'set'), ('表示形式を変更できない', 'changePos'), ('リリースできない', 'release'), ('ドロー', 'draw'), ('手札に加え', 'add')]


# 제약 문장의 끝(서술부) → 무엇을 못 하는가. 문장 앞쪽의 낱말(「特殊召喚したモンスターは…」)에 속지 않도록 반드시 끝에서 읽는다.
LOCK_PRED = [
    (r'(?:通常召喚|召喚)・(?:反転召喚・)?特殊召喚(?:でき|する事ができ|は行え)(?:ない|ず)', ['ns', 'ss']),
    (r'(EXデッキ|エクストラデッキ|デッキ|墓地|手札)?(?:から)?特殊召喚(?:でき|する事ができ|は行え)(?:ない|ず)', ['ss']),
    (r'(?:通常召喚|召喚・反転召喚|召喚)(?:でき|する事ができ)(?:ない|ず)', ['ns']),
    (r'バトルフェイズを行(?:え|う事ができ)(?:ない|ず)', ['battlePhase']),
    (r'攻撃宣言?(?:でき|する事ができ)(?:ない|ず)', ['attack']),
    (r'セット(?:でき|する事ができ)(?:ない|ず)', ['set']),
    (r'(?:の効果)?を?発動(?:でき|する事ができ)(?:ない|ず)', ['act']),
]
FROMZ = {'EXデッキ': 'extra', 'エクストラデッキ': 'extra', 'デッキ': 'deck', '墓地': 'gy', '手札': 'hand'}


def lock_parse(ja0):
    """플레이어에게 걸리는 「~할 수 없다」 제약 → 누구에게 · 무엇을 · 예외(밖에) / 범위 · 언제까지 · 언제부터.
    카드 한 장에 걸리는 제약(「このモンスターは攻撃できない」)과 여기서 다루지 않는 서술부는 ok: False."""
    s, names = mask(ja0.rstrip('。'))
    if not re.search(r'ない$|ず$', s): return None
    o = {}
    o['since'] = 'actTurn' if re.search(r'(?:この効果|このカード)を発動するターン|この効果を使用するターン', s) else 'after' if re.search(r'発動後', s) else 'now'
    if re.search(r'次の(?:自分|相手)?の?ターン(?:の)?終了時まで', s): o['until'] = 'nextEot'
    elif re.search(r'ターン終了時まで|このターン|発動するターン|使用するターン', s): o['until'] = 'eot'
    elif re.search(r'限り', s): o['until'] = 'whileOn'
    m = re.search(r'(自分|相手|お互い(?:のプレイヤー)?|お互いに)は、?(.*)$', s)
    if not m or re.search(r'対して|場合、|時、', s[:m.start()]): o['ok'] = False; return o   # 「…の発動に対して相手は…」: 그 발동에 대한 대응만 막는 것이라 턴 제약이 아니다
    o['who'] = 'either' if m.group(1).startswith('お互い') else WHO[m.group(1)]
    body = m.group(2)
    for pat, what in LOCK_PRED:
        mm = re.search(pat + '$', body)
        if not mm: continue
        o['what'] = what
        if what == ['ss'] and mm.group(1): o['from'] = FROMZ[mm.group(1)]
        obj = body[:mm.start()]
        if what == ['act']:
            kinds = [k for ja, k in (('モンスター', 'monster'), ('魔法', 'spell'), ('罠', 'trap')) if ja in obj]
            rest = re.sub(r'モンスター|魔法|罠|カード|の?効果|[・、のをもは]|及び|しか', '', obj)
            if rest: o['ok'] = False; return o     # 「…の効果で手札に加えたカード」처럼 더 좁은 범위는 여기서 다루지 않는다
            if kinds: o['kinds'] = kinds
            if 'しか' in obj: o['ok'] = False; return o
            o['ok'] = bool(o.get('until')); return o
        only = obj.endswith('しか')
        obj = re.sub(r'しか$|[をはも]$', '', obj).strip('、')
        if obj and obj not in ('モンスター',):
            if what == ['battlePhase']: o['ok'] = False; return o
            q = np(obj, names)
            if not q['ok']: o['ok'] = False; o['rest'] = q.get('rest') or obj; return o
            q.pop('ok', None)
            o['only' if only else 'of'] = q
        elif only: o['ok'] = False; return o
        o['ok'] = bool(o.get('until')); return o
    o['ok'] = False
    return o


TYPE_NORM = {'융합 몬스터': '융합', '싱크로 몬스터': '싱크로', '엑시즈 몬스터': '엑시즈', '링크 몬스터': '링크', '의식 몬스터': '의식', '펜듈럼 몬스터': '펜듈럼', '효과 몬스터': '효과', '일반 몬스터': '일반'}
RACE_KO = dict(RACES)


def norm_obj(o):
    """정의 목록의 대상(obj)을 조건의 명사구와 같은 형식으로 맞춘다: 종족은 한국어, 속성은 영문 코드, 종류는 낱말 하나."""
    if not isinstance(o, dict): return o
    q = {k: v for k, v in o.items() if k not in ('ja', 'ko')}
    if 'names' in q: q['names'] = [{'ja': n.get('ja', ''), 'set': bool(n.get('set'))} for n in o['names']]
    for k in ('races', 'notRaces'):
        if k in q: q[k] = [RACE_KO.get(r, r) for r in q[k]]
    for k in ('attrs', 'notAttrs'):
        if k in q: q[k] = [ATTR_EN.get(a, a) for a in q[k]]
    if 'types' in q: q['types'] = [TYPE_NORM.get(t, t) for t in q['types']]
    if q.get('whose') == 'both': q['whose'] = 'either'
    if 'excl' in q: q['exceptNames'] = q.pop('excl')
    if q.pop('notSelf', None): q['other'] = True
    return q


def slim(o, key=None):
    """화면용 문장을 떼어 낸다 (구조만 남김). 대상(obj)은 명사구 형식으로 맞춘다."""
    if isinstance(o, dict):
        if key in ('obj', 'target'): return norm_obj(o)
        return {k: slim(v, k) for k, v in o.items() if k not in ('ja', 'ko', 'actKo', 'targetKo', 'label', 'koDiff', 'koOld', 'src', 'tgtSrc', 'actKoSrc', 'preKo', 'preKo1', 'preKo1Src', 'bullets')}
    if isinstance(o, list): return [slim(x, key) for x in o]
    return o


# 보드가 정리 파일만으로 실행할 수 있는 처리 동작인가 (fx: true). 아니면 보드는 그 문장을 예전 방식으로 읽는다.
FX_VERBS = {'ss', 'add', 'destroy', 'banish', 'send', 'bounce', 'todeck', 'discard', 'draw'}
KNOWN_TYPES = {'몬스터', '카드', '마법 / 함정', '마법', '함정', '융합', '싱크로', '엑시즈', '링크', '의식', '펜듈럼', '효과', '일반', '튜너', '토큰', '장착 마법', '지속 마법', '필드 마법', '속공 마법', '의식 마법', '일반 마법', '지속 함정', '카운터 함정', '일반 함정'}
KNOWN_ZONES = {'field', 'deck', 'hand', 'gy', 'extra', 'ban', 'mz', 'st', 'fz', 'pz'}


def obj_fx(o, q, zones_ok):
    """대상 · 코스트의 「무엇을」이 보드가 그대로 쓸 수 있을 만큼 온전히 구조화되었는가."""
    if not q or q.get('rel') or q.get('any') or q.get('notRaces') or q.get('notAttrs') or q.get('link') or q.get('def') or q.get('self') or q.get('ref') or q.get('all'): return False
    if not q.get('n') or not q.get('zones') or any(z not in zones_ok for z in q['zones']): return False
    if any(not n.get('ja') for n in q.get('names', [])) or len([n for n in q.get('names', []) if not n['set']]) > 1: return False
    if any(t not in KNOWN_TYPES for t in q.get('types', [])) or any(r not in RACE_KO.values() for r in q.get('races', [])): return False
    oj = (o or {}).get('ja')
    if not oj: return False
    sj, names = mask(oj)
    return bool(np(re.sub(r'(?:を|から|の中から|より)$', '', sj), names).get('ok'))


REFW = r'(このカード|そのモンスター|その相手モンスター|その自分のモンスター|対象のモンスター|対象の相手モンスター|選択したモンスター|選択した相手モンスター|そのカード)'


def extra_parse(a):
    """이동이 아닌 처리 동작: LP 변화 · 공격력 / 수비력 변화 · 컨트롤 · 표시 형식. 문장 전체가 정해진 꼴일 때만 구조로 적는다.
      lp   { who: self | opp | either, delta }           데미지는 음수, 회복은 양수
      stat { on: self | ref, keys: [atk, def], delta, until? }
      ctl  { on: ref, to: self | opp, until? }           until: eot = 엔드 페이즈까지
      posTo{ on: self | ref, to: atk | def | set | toggle }"""
    s = re.sub(r'^(?:その後、|さらに、?|そして、?)', '', a.get('ja', '').translate(Z2H))
    who = lambda w: 'either' if w.startswith('お互い') else WHO[w]
    m = re.fullmatch(r'(自分|相手|お互い(?:のプレイヤー)?)(?:は|に|のライフに|のLPに)(\d+)(?:ポイントの?|の)?ダメージを(?:受ける|与える)', s)
    if m: return {'lp': {'who': who(m.group(1)), 'delta': -int(m.group(2))}}
    m = re.fullmatch(r'(自分|相手|お互い(?:のプレイヤー)?)は(\d+)(?:LP|ライフポイント|ライフ)(?:を)?回復する', s) or re.fullmatch(r'(自分|相手)(?:の)?(?:LP|ライフポイント|ライフ)を(\d+)(?:ポイント)?回復する', s)
    if m: return {'lp': {'who': who(m.group(1)), 'delta': int(m.group(2))}}
    on = lambda w: 'self' if w == 'このカード' else 'ref'
    m = re.fullmatch(REFW + r'の(攻撃力・守備力|攻撃力|守備力)は、?(ターン終了時まで|エンドフェイズ時?まで)?、?(\d+)(?:ポイント)?(アップ|ダウン)する', s) or re.fullmatch(REFW + r'の(攻撃力・守備力|攻撃力|守備力)を、?(ターン終了時まで|エンドフェイズ時?まで)?、?(\d+)(?:ポイント)?(アップ|ダウン)する', s)
    if m:
        o = {'on': on(m.group(1)), 'keys': ['atk', 'def'] if '・' in m.group(2) else ['def' if m.group(2) == '守備力' else 'atk'], 'delta': int(m.group(4)) * (1 if m.group(5) == 'アップ' else -1)}
        if m.group(3): o['until'] = 'eot'
        return {'stat': o}
    m = re.fullmatch(r'(?:' + REFW + r'の)?コントロールを(エンドフェイズ時?まで|ターン終了時まで)?得る', s) or re.fullmatch(r'(エンドフェイズ時?まで|ターン終了時まで)?' + REFW + r'のコントロールを(エンドフェイズ時?まで|ターン終了時まで)?得る', s)
    if m:
        g = [x for x in m.groups() if x]
        o = {'on': 'ref', 'to': 'self'}
        if any('まで' in x for x in g): o['until'] = 'eot'
        return {'ctl': o}
    m = re.fullmatch(REFW + r'を(表側)?(守備表示|攻撃表示|裏側守備表示)にする', s)
    if m: return {'posTo': {'on': on(m.group(1)), 'to': {'守備表示': 'def', '攻撃表示': 'atk', '裏側守備表示': 'set'}[m.group(3)]}}
    m = re.fullmatch(REFW + r'の表示形式を変更する', s)
    if m: return {'posTo': {'on': on(m.group(1)), 'to': 'toggle'}}
    return None


def fx_ok(a, b):
    v = a.get('v'); q = b.get('obj') or {}
    if v not in FX_VERBS or a.get('passive') or a.get('note') or a.get('until'): return False
    if v == 'ss' and (a.get('as') or a.get('ignore')): return False
    if a.get('to') and not re.fullmatch(r'(自分|相手)?の?フィールド上?に', a['to']): return False
    if v == 'draw': return isinstance(a.get('n'), int) and not q.get('names') and set(q) <= {'zones', 'whose'}
    if not q or q.get('rel') or q.get('any') or q.get('notRaces') or q.get('notAttrs') or q.get('link') or q.get('def'): return False
    if any(not n.get('ja') for n in q.get('names', [])): return False
    if len([n for n in q.get('names', []) if not n['set']]) > 1: return False     # 이름이 여러 개: 전부인지 어느 것이든인지 모름
    if any(t not in KNOWN_TYPES for t in q.get('types', [])) or any(z not in KNOWN_ZONES for z in q.get('zones', [])): return False
    if any(r not in RACE_KO.values() for r in q.get('races', [])): return False
    if q.get('self') and q.get('ref'): return False
    if not (q.get('self') or q.get('ref')):
        if not q.get('zones'): return False                                         # 어디에서 고르는지 모름
        if not (q.get('n') or q.get('all')): return False                           # 몇 장인지 모름
        if v == 'ss' and 'field' in q['zones']: return False
    # 원문에 구조로 옮기지 못한 조건이 남아 있지 않은지: 대상 문장을 명사구로 다시 읽어 남는 글자가 없어야 한다
    oj = (a.get('obj') or {}).get('ja')
    if oj and not (q.get('self') or q.get('ref')):
        sj, names = mask(oj)
        chk = np(re.sub(r'(?:を|から|の中から|より)$', '', sj), names)
        if not chk.get('ok'): return False
    return True


def build(report=False):
    cards = {}; st = collections.Counter(); miss = collections.defaultdict(collections.Counter)
    for f in sorted(glob.glob(os.path.join(DEFS, '[0-9]*.json'))):
        for kid, c in json.load(open(f, encoding='utf-8')).items():
            lims = limits_parse(c)
            effs = []
            for e in c.get('effs', []):
                o = {'key': e['key'], 'kind': e['kind'], 'ss': e['ss'], 'zone': e['zone'], 'opt': e['opt']}
                for k in ('dmg', 'tgt', 'simul', 'chain'):
                    if k in e: o[k] = e[k]
                lim = eff_limit(e, lims)
                if lim: o['limit'] = lim; st['limit'] += 1; st['limit:' + lim['per']] += 1
                # 발동 조건
                when = []
                for x in e.get('cond') or []:
                    st['cond'] += 1
                    ps = cond_parse(x['ja'])
                    if ps[0]['t'] == 'softLimit':
                        p = ps[0]
                        if 'limit' not in o: o['limit'] = {'per': 'turn', 'scope': 'card', 'n': p['n']}
                        if p['turn'] != 'either': when.append({'t': 'phase', 'turn': p['turn'], 'ok': True})
                        st['cond.ok'] += 1; continue
                    for p in ps: p.setdefault('ok', True)
                    if all(p['ok'] for p in ps): st['cond.ok'] += 1
                    else:
                        for p in ps:
                            if not p['ok']: p['ja'] = x['ja']
                        nm = re.sub(r'\d+', '#', re.sub(r'「[^」]*」', 'N', x['ja'].translate(Z2H)))
                        miss['cond'][nm] += 1
                    when.extend(ps)
                if when: o['when'] = when
                if e['kind'] == 'trigger':
                    st['trig'] += 1
                    evs = [w for w in when if w['t'] == 'event']
                    if evs and all(w.get('ok') for w in when) and all(w.get('ev') in ('summon', 'move', 'flip', 'attack', 'battleDestroy', 'battleDamage') for w in evs): st['trig.fx'] += 1
                if e.get('cost'):
                    o['cost'] = slim(e['cost'])
                    for raw, k in zip(e['cost'], o['cost']):
                        st['cost'] += 1
                        if raw.get('act') in ('discard', 'send', 'banish', 'release', 'todeck', 'bounce') and obj_fx(raw.get('obj'), k.get('obj'), {'hand', 'field', 'gy', 'ban', 'mz', 'st'}): k['fx'] = True; st['cost.fx'] += 1
                        elif raw.get('act') in ('detach', 'pay'): st['cost.fx'] += 1   # 소재 제거 · LP 지불: 보드가 이미 구조로 처리
                if e.get('target'):
                    o['target'] = norm_obj(e['target']); st['target'] += 1
                    if obj_fx(e['target'], o['target'], {'field', 'gy', 'ban', 'mz', 'st', 'fz', 'pz'}): o['target']['fx'] = True; st['target.fx'] += 1
                steps = []
                for s in e.get('steps', []):
                    acts = []
                    for a in s.get('acts', []):
                        b = slim(a); v = a.get('v'); st['act'] += 1
                        xp = extra_parse(a)
                        if xp and not a.get('passive'): b.update(xp); b['fx'] = True; st['act.fx'] += 1; st['act.fx.extra'] += 1
                        elif fx_ok(a, b): b['fx'] = True; st['act.fx'] += 1
                        if a.get('to'): b['toP'] = 'opp' if a['to'].startswith('相手') else 'self'
                        if v in MOVE:
                            to, how = MOVE[v]; frm = (a.get('obj') or {}).get('zones')
                            mv = {'how': how}
                            if to: mv['to'] = to
                            if frm: mv['from'] = frm
                            elif v == 'draw': mv['from'] = ['deck']
                            elif v == 'detach': mv['from'] = ['material']
                            b['mv'] = mv; st['act.ok'] += 1; st['act.move'] += 1
                        elif v == 'restrict':
                            st['lock'] += 1
                            lk = lock_parse(a['ja'])
                            if lk and lk['ok']: b['lock'] = lk; st['lock.ok'] += 1; st['act.ok'] += 1
                            else:
                                if lk: b['lock'] = lk
                                b['ok'] = False; b['ja'] = a['ja']
                                miss['lock'][re.sub(r'\d+', '#', re.sub(r'「[^」]*」', 'N', a['ja'].translate(Z2H)))] += 1
                        elif v is None:
                            b['ok'] = False; b['ja'] = a['ja']
                        else: st['act.ok'] += 1
                        acts.append(b)
                    so = {'seq': s.get('seq'), 'acts': acts}
                    if s.get('ko'): so['ko'] = s['ko']
                    live = [x for x in acts if not x.get('passive')]
                    st['step'] += 1
                    # 문장 안에 선택지 · 조건 · 대체가 있으면 동작을 차례로 실행하는 것만으로는 틀리므로 파일로 실행하지 않는다
                    plain = not re.search(r'か、|または|もしくは|場合|代わり|時、|なければ|ずに|せず|以下の効果|以下から|どちらか|いずれか|●|できない|その数|同じ数|まで選', s.get('ja', ''))
                    if s.get('ko') and live and plain and all(x.get('fx') for x in live): so['fx'] = True; st['step.fx'] += 1
                    steps.append(so)
                if steps: o['steps'] = steps
                effs.append(o); st['eff'] += 1
            cards[kid] = {'name': c['name']['ko'], 'ja': c['name'].get('ja', ''), 'effs': effs}
            st['card'] += 1
    idx = json.load(open(os.path.join(DEFS, 'index.json'), encoding='utf-8'))
    out = {'schema': 1, 'built': idx.get('built'), 'basis': idx.get('basis'), 'cards': cards}
    json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    pct = lambda a, b: '%d / %d (%.1f%%)' % (st[a], st[b], 100 * st[a] / max(1, st[b]))
    print('카드 %d장 · 효과 %d개 → %s (%.1f MB)' % (st['card'], st['eff'], os.path.relpath(OUT, ROOT), os.path.getsize(OUT) / 1e6))
    print('발동 조건 구조화:', pct('cond.ok', 'cond'))
    print('처리 동작 구조화:', pct('act.ok', 'act'), '· 그중 이동', st['act.move'])
    print('보드가 파일만으로 실행하는 처리 문장:', pct('step.fx', 'step'), '· 동작', st['act.fx'])
    print('유발 여부를 파일로 정하는 유발 효과:', pct('trig.fx', 'trig'))
    print('대상 지정을 파일로:', pct('target.fx', 'target'), '· 코스트를 파일로:', pct('cost.fx', 'cost'))
    print('제약(할 수 없다) 구조화:', pct('lock.ok', 'lock'))
    print('횟수 제한이 있는 효과:', st['limit'], '· 턴', st['limit:turn'], '· 듀얼', st['limit:duel'], '· 앞면인 동안', st['limit:faceup'])
    if report:
        for k in miss:
            print('\n== 읽지 못한 %s: %d종' % (k, len(miss[k])))
            for s, n in miss[k].most_common(40): print('  %4d  %s' % (n, s))
    return st


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--report', action='store_true')
    build(ap.parse_args().report)
