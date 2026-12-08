# ADR-0005: Live Lab 정규식 시뮬레이터와 RisuAI CSS/HTML 샌드박스

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) §7.4–§7.5, `risuai-bot-maker/references/regex.md`, `risuai-bot-maker/references/html-css.md`

## Context

Live Lab은 봇 제작자가 RisuAI 앱에 매번 가져오지 않고도 `customScripts` 변환 결과와 `backgroundHTML` 스타일(HUD, 상태창 등)을 즉시 확인할 수 있어야 합니다. 그러나 단순 `innerHTML` 주입은 다음 두 가지 문제가 있습니다.

1. RisuAI 고유의 CSS 스코핑 규칙(`.chattext ` 접두사, `x-risu-` 클래스 접두사, `:root`/`html`/`body` 무효화, 문법 오류 시 `<style>` 블록 전체 폐기)을 재현하지 못해 실제 Risu 화면과 괴리가 생깁니다.
2. 봇 소스의 `<script>`나 이벤트 속성(`onclick` 등)이 Studio 화면 컨텍스트에서 실행되면 보안 및 UI 오염 문제가 발생합니다.

## Decision

1. **코어 계층 구현 (`@tome/core/src/regex-sim.ts`)**:
   - `simulateRegexScripts`: RisuAI 정규식 실행 규칙(§7.4)을 순수 함수로 구현합니다.
     - `<order N>`이 하나라도 있으면 `N` 내림차순(동점은 원래 순서 유지)으로 정렬합니다.
     - `flag`는 `ableFlag`가 참이고 비어있지 않을 때만 사용하며, `<...>` 특수 태그 제거 후 `dgimsuvy`만 중복 없이 유지하고 비면 `u`로 폴백합니다.
     - `$n` → 줄바꿈, OUT이 `>`로 끝나면 `<no_end_nl>`이 아닌 한 개행 추가, `@@move_top`/`@@move_bottom` 지원, `@@emo`/`@@inject`/`@@repeat_back`은 `unsimulated`로 명시 표시, 치환 후 CBS 부분 평가기 재실행.
   - `prepareRisuHtmlPreview`: RisuAI HTML/CSS 규칙(§7.5)을 순수 함수로 구현합니다.
     - `<script>` 요소, `on*=` 이벤트 속성, `javascript:` URL을 제거합니다.
     - HTML `class` 속성의 각 클래스명에 `x-risu-` 접두사를 붙입니다(이미 `x-risu-`로 시작하면 유지).
     - `<style>` 블록의 중괄호/구문 유효성을 검사해 문법 오류가 있으면 **해당 `<style>` 블록 전체를 폐기**하고 경고 목록에 기록합니다. 유효한 규칙은 `:root`/`html`/`body` 선택자를 무효화하고, 모든 선택자에 `.chattext `와 클래스 `x-risu-` 접두사를 적용합니다(`@media`, `@supports`, `@container` 중첩 포함).

2. **Studio 샌드박스 iframe 격리**:
   - Studio는 `prepareRisuHtmlPreview` 결과를 `<iframe sandbox="" srcDoc={...}>` 안에서 `.chattext` 래퍼로 감싸 렌더링합니다. `allow-scripts`를 부여하지 않아 스크립트 실행과 상위 DOM 접근을 원천 차단합니다.

## Consequences

- **장점**:
  - 정규식/CSS 시뮬레이션 로직이 `@tome/core`에 있으므로 단위 테스트와 향후 CLI 미리보기 명령에서도 동일하게 재사용할 수 있습니다.
  - 실제 RisuAI 화면에서 스타일이 깨지는 대표 원인(`:root` 사용, CSS 문법 오류로 블록 전체 탈락)을 Live Lab에서 즉시 발견할 수 있습니다.
- **트레이드오프**:
  - 자체 CSS 파서는 표준 CSS 선택자 및 주요 `@media`/`@supports`/`@container`/`@keyframes` 규칙을 대상으로 하며, 매우 비표준적인 CSS 중첩 문법은 추후 필요 시 보강합니다.
