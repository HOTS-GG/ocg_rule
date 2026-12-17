# 카드 효과 정의 — 만드는 순서와 고치는 곳

기준은 **일본어 원문 + 공식 FAQ** 이고, 화면에는 한국어로 보여 준다. 한 번에 다시 만들려면:

```
cd tools && npm install        # 처음 한 번 (jsdom)
python tools/build_all.py      # 저장소 루트에서. 새 카드가 있으면 --fetch
```

`build_all.py` 는 사람이 확인해야 할 것이 남아 있으면 실패로 끝난다. 그 상태로는 커밋하지 않는다.

## 층

| 단계 | 도구 | 만드는 것 | 쓰는 곳 |
|---|---|---|---|
| 0 원본 | `fetch_raw.py` | `tools/.cache/cards.jsonl` (저장소 밖) | 1단계의 입력 |
| 1 문장 층 | `build_defs.js` | `data/defs/<kid÷400>.json` — 효과별 일본어 문장, 그에 맞는 한국어 문장, FAQ 사실(종류 · 위치 · 데미지 스텝 · 대상), 1차 구조 | 카드 상세 화면의 「효과 정의」, 2단계의 입력 |
| 2 구조 층 | `build_effects.py` | `data/effects.json` — 보드가 판정에 쓰는 구조 (`when` · `cost` · `target` · `steps[].acts[]`). 읽지 못한 부분은 `ok: false` | 듀얼 보드 |
| 3 검사 | `check_pairs.js` | 일본어 ↔ 한국어 문장 쌍 전수 대조 (숫자 · 이름 수 · 용어) | `build_all.py` |

효과 파일은 하나의 흐름이다: **원본 → 문장 층 → 구조 층**. 구조 층은 문장 층에서만 만들어지므로, 손으로 고치지 않는다.

## 무엇을 고치려면 어디를

| 하고 싶은 일 | 고칠 곳 |
|---|---|
| 한국어 문장이 틀렸다 / 없다 | `ko_manual.json` (일본어 문장 → 한국어 문장. 카드명은 일본어 `「…」` 그대로 적으면 공식 한국어 이름으로 바뀐다) |
| 기계가 의심한 쌍이 실제로는 같은 뜻이다 | `ko_pairs_ok.json` 에 `[일본어, 한국어]` 추가 |
| 대조에 쓸 용어를 늘린다 | `terms.js` 의 표 |
| 새 동사(처리 동작)를 읽게 한다 | 1차: `build_defs.js` 의 `VERBS` · `VKO` → 구조: `build_effects.py` 의 `MOVE` · `extra_parse` |
| 발동 조건(`when`) · 제약(`lock`)의 새 문형 | `build_effects.py` 의 `cond_parse1` · `event_parse` · `lock_parse` |
| 보드가 그 구조를 실행하게 한다 | `duel.js` 의 `duDef` 를 쓰는 곳 (구조에 `ok: false` 가 있으면 보드는 예전 방식으로 넘어간다) |
| FAQ 에서 읽는 사실을 늘린다 | `index.html` 의 `faqClass` (1단계가 앱의 분류를 그대로 가져온다) |

## 알아 둘 것

- 한국어 문장의 출처는 셋이다: 한국어판 카드 문장 / 같은 틀의 다른 카드 공식 문장(`koSrc: "tm"`) / 원문을 직접 옮긴 문장(`koSrc: "manual"`). 뒤의 둘은 화면에 표시된다.
- 한국어판 카드가 예전 판이면(`koOld`) 일본어 원문과 문장이 맞지 않는다. 그 카드는 원문 기준 문장을 쓴다.
- 종족 · 속성 · 카드 종류 표가 `build_defs.js` 와 `build_effects.py` 에 따로 있다. 한쪽을 고치면 다른 쪽도 같이 고친다.
- 보고서는 `tools/.out/` 에 쌓인다 (저장소 밖).
