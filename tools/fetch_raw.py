"""0단계: 효과 정의를 만들 원본 데이터 받기 → tools/.cache/cards.jsonl (저장소에 넣지 않는다)

카드마다 한 줄: { kid, ko, ja{name, effectText, pendulumEffectText}, en{name}, faq, qa }
  - 일본어 원문 · 한국어판 텍스트 · 공식 FAQ 를 db.ygoresources.com (KONAMI 공식 카드 DB 미러)에서 받는다.
  - 받을 카드 목록은 data/cards.json (tools/update_data.py 가 갱신) 을 따른다.

사용법
  python tools/fetch_raw.py               # 아직 없는 카드만 받는다
  python tools/fetch_raw.py --refresh 300 # 최근 카드 300장은 다시 받는다 (에라타 · FAQ 갱신 반영)
"""
import argparse, concurrent.futures as cf, json, os, time, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tools', '.cache', 'cards.jsonl')
YR = 'https://db.ygoresources.com/data/card/%d'


def get(kid):
    for k in range(4):
        try:
            with urllib.request.urlopen(YR % kid, timeout=40) as r: j = json.loads(r.read())
            cd = j.get('cardData', {})
            ko = dict(cd.get('ko') or {}); ko.pop('prints', None)
            ja = cd.get('ja') or {}
            return {'kid': kid, 'ko': ko, 'ja': {'name': ja.get('name'), 'effectText': ja.get('effectText'), 'pendulumEffectText': ja.get('pendulumEffectText')},
                    'en': {'name': (cd.get('en') or {}).get('name')}, 'faq': j.get('faqData'), 'qa': j.get('qaIndex')}
        except Exception:
            time.sleep(2 + k * 3)
    return None


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--refresh', type=int, default=0); a = ap.parse_args()
    ids = sorted(c[0] for c in json.load(open(os.path.join(ROOT, 'data', 'cards.json'), encoding='utf-8'))['cards'])
    have = {}
    if os.path.exists(OUT):
        for line in open(OUT, encoding='utf-8'):
            try:
                j = json.loads(line)
                if not j.get('error'): have[j['kid']] = j
            except ValueError: pass
    todo = [i for i in ids if i not in have] + (ids[-a.refresh:] if a.refresh else [])
    todo = sorted(set(todo))
    print('받을 카드', len(todo), '/ 전체', len(ids), flush=True)
    fail = 0
    with cf.ThreadPoolExecutor(8) as ex:
        for n, (kid, r) in enumerate(zip(todo, ex.map(get, todo))):
            if r: have[kid] = r
            else: fail += 1
            if n and n % 1000 == 0: print(n, flush=True)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        for kid in sorted(have): f.write(json.dumps(have[kid], ensure_ascii=False) + '\n')
    print('저장', len(have), '장', '· 실패', fail)
    return 1 if fail else 0


if __name__ == '__main__':
    raise SystemExit(main())
