# ADR-0003: CBS 부분 평가기와 플러그형 토크나이저

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/M1-CONTRACT.md`](../M1-CONTRACT.md)

## Context

- RisuAI v2026.6.215 이후 로어북 토큰 예산은 **CBS 평가 후 텍스트** 기준으로 계산됩니다. 토글 래핑(`{{#when::T::tis::0}}...{{/when}}`)을 사용하는 봇의 원문 길이를 세면 토큰 예산이 크게 과대 추정됩니다.
- 반면 CBS 전체(176개 태그, Lua/V2 트리거, 채팅 상태 변이)를 구현하는 것은 RisuAI 엔진 포크로 이어져 `AGENTS.md` 가드레일 #4에 위배됩니다.
- 모델별 토크나이저(E5)는 아직 단일 표준이 확정되지 않았습니다.

## Decision

1. **결정적 CBS 부분 평가기**:
   - 지원 범위: `#when`(모든 연산자 `is`, `isnot`, `>`, `<`, `>=`, `<=`, `and`, `or`, `not`, `var`, `vis`, `visnot`, `toggle`, `tis`, `tisnot`, `keep`, `legacy`, 오른쪽부터 평가) 및 `:else`, `getvar`, `getglobalvar`(`toggle_*`), `tempvar`/`settempvar`, `roll`/`random`/`dice`(결정적 시드 PRNG `mulberry32`), `user`/`char` 및 `<user>`/`<char>`.
   - 비지원 태그는 에러로 중단하지 않고 **불투명 원문 토큰**으로 보존하며 결과에 명시적 `unevaluated` 목록을 첨부합니다.
   - 로어북 컨텍스트에서는 RisuAI 실제 동작과 동일하게 `setvar`/`addvar`/`setdefaultvar`를 실행하지 않습니다.

2. **플러그형 토크나이저 인터페이스**:
   - `Tokenizer { readonly name: string; readonly approximate: boolean; countTokens(text: string): number }` 인터페이스를 코어에 정의합니다.
   - M1 기본 구현은 영문/코드(단어·구두점 기반)와 CJK/한글(음절·서브워드 보정)을 혼합한 범용 BPE 근사치이며, 항상 `approximate: true`를 결과에 명시합니다.

## Consequences

- **장점**:
  - `tome probe --seed <int>`와 시나리오별 `BUDGET-001` 계산이 RisuAI의 토글·조건부 출력 동작을 충실히 재현하면서도 재현 가능합니다.
  - 추후 특정 모델용 `tiktoken` 또는 외부 토크나이저를 어댑터에서 주입할 수 있습니다.
- **트레이드오프**:
  - 근사 토크나이저는 특정 LLM의 정확한 토큰 수와 오차가 있으므로 출력에 항상 근사치임을 표시합니다.
