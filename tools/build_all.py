"""효과 정의 전체 다시 만들기 — 한 번에 순서대로 돌리고, 사람이 확인해야 할 것이 남으면 실패로 끝낸다.

  python tools/build_all.py            # 1단계 → 2단계 → 검사
  python tools/build_all.py --fetch    # 그 전에 새 카드의 원본 데이터부터 받는다

단계
  0. tools/fetch_raw.py      원본(일본어 원문 · 한국어판 · FAQ) → tools/.cache/cards.jsonl
  1. tools/build_defs.js     문장 층: 효과별 일본어 문장, 맞는 한국어 문장, FAQ 사실 → data/defs/*.json
  2. tools/build_effects.py  구조 층: 보드가 판정에 쓰는 구조 → data/effects.json
  3. tools/check_pairs.js    일본어 ↔ 한국어 문장 쌍 전수 대조

실패 조건 (고치기 전에는 커밋하지 않는다)
  - 한국어 문장이 없는 문장이 있다          → tools/.out/defs_noko.txt 를 보고 tools/ko_manual.json 에 옮겨 적는다
  - 읽고 확인하지 않은 의심 쌍이 있다       → tools/.out/pairs_unreviewed.tsv 를 읽고, 같은 뜻이면 tools/ko_pairs_ok.json 에, 아니면 ko_manual.json 에
"""
import argparse, json, os, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run(cmd):
    print('$', ' '.join(cmd), flush=True)
    p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if p.returncode: print(p.stdout[-3000:], p.stderr[-3000:]); raise SystemExit('실패: ' + ' '.join(cmd))
    return p.stdout


def first_json(out):
    for line in out.splitlines():
        if line.startswith('{'):
            try: return json.loads(line[:line.rindex('}') + 1])
            except ValueError: pass
    return {}


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--fetch', action='store_true'); a = ap.parse_args()
    if a.fetch: print(run([sys.executable, 'tools/fetch_raw.py']).strip())
    s1 = first_json(run(['node', 'tools/build_defs.js']))
    print('1단계 문장 층:', {k: s1.get(k) for k in ('cards', 'effs', 'acts', 'unparsed', 'costs', 'targets', 'koLeft', 'koManual', 'koFromOtherCards')})
    print(run([sys.executable, 'tools/build_effects.py']).strip())
    s3 = first_json(run(['node', 'tools/check_pairs.js']))
    print('3단계 대조:', s3)
    bad = []
    if s1.get('koLeft'): bad.append('한국어 문장이 없는 문장 %d개 (tools/.out/defs_noko.txt)' % s1['koLeft'])
    if s3.get('unreviewed'): bad.append('읽고 확인하지 않은 의심 쌍 %d개 (tools/.out/pairs_unreviewed.tsv)' % s3['unreviewed'])
    for b in bad: print('!!', b)
    return 1 if bad else 0


if __name__ == '__main__':
    raise SystemExit(main())
