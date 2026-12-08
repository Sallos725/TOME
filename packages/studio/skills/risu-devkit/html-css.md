# 문법가이드 HTML/CSS

일반 웹 개발과 달리 파싱 엔진의 특성상 몇 가지 제약 사항과 권장 패턴이 존재합니다. 안정적인 렌더링을 위해 아래 가이드를 준수해주세요.

> 2026-12-05 갱신: Risuai 소스(`src/ts/parser/parser.svelte.ts`, `src/lib/ChatScreens/Chat.svelte`) 기준으로 클래스 접두사 처리, 사용 가능한 속성, 폼 제출, 온보딩을 반영했습니다.

---

## CSS 최적화 전략

### 중요: `<style>` 태그 위치

**CSS는 정규식 스크립트가 아닌 [백그라운드 임베딩]에 선언하는 것을 강력히 권장합니다.**

| 위치 | 결과 |
|------|------|
| 정규식 스크립트에 포함 시 | 매칭될 때마다 메시지마다 `<style>`이 따로 들어가 성능 저하 |
| 백그라운드 임베딩 사용 시 | 한 번만 들어가 효율적 |

정규식 OUT의 `<style>`도 동작은 하지만, 같은 CSS가 메시지 수만큼 반복됩니다.

### CSS 범위 (스코프)

`<style>` 안의 **모든 선택자 앞에 `.chattext `가 자동으로 붙습니다.** 채팅 영역 밖으로 스타일이 새지 않게 하기 위해서입니다.

- `:root`, `html`, `body` 선택자는 동작하지 않습니다. CSS 변수는 최상위 래퍼 클래스에 선언하세요.
  ```css
  .my-theme { --accent: #667eea; }
  .my-theme .my-btn { background: var(--accent); }
  ```
- `@media`, `@supports`, `@container` 안의 선택자도 같은 처리를 받습니다.
- `@import`로 `data:` 주소는 불러올 수 없습니다.
- CSS 문법 오류가 있으면 그 `<style>` 블록 전체가 버려집니다.

### 사용 불가 및 주의사항

- JavaScript (`<script>`, `onclick` 같은 이벤트 속성) 사용 불가 — 상호작용은 아래 `risu-*` 속성과 Lua로 처리
- `<a href>`는 `http://`·`https://`만 남고 새 창으로 열립니다
- `<input type="radio">` 파싱 문제로 비추천

---

## 빈 줄(Empty Line) 포함 금지

마크다운과 HTML 동시 파싱 문제로 인해, **태그 사이에 빈 줄이 있으면 HTML 구조가 깨집니다.**

### 잘못된 예시 (빈 줄 포함)

```html
<div>
  <div>내용1</div>

  <div>내용2</div>
</div>
```

### 올바른 예시 (연속 작성)

```html
<div>
  <div>내용1</div>
  <div>내용2</div>
</div>
```

> CBS `#when` 블록은 `#if`와 달리 줄 안의 들여쓰기를 그대로 남깁니다. 마크다운이 들여쓴 줄을 코드 블록으로 오해하지 않도록 HTML은 들여쓰기 없이 쓰는 편이 안전합니다.

---

## CSS 클래스 네이밍 규칙

RisuAI는 렌더링할 때 HTML의 **모든 클래스 앞에 `x-risu-` 접두사**를 붙이고, `<style>` 안의 클래스 선택자도 같은 방식으로 바꿉니다.

**현재 버전은 이어 붙인 클래스(`.class.subclass`)도 자동으로 처리합니다.** 예전처럼 수동으로 `x-risu-`를 붙일 필요가 없습니다. 이미 `x-risu-`로 시작하는 클래스는 건너뛰므로, 예전 방식으로 쓴 CSS도 그대로 동작합니다.

```css
/* 지금은 이렇게 써도 됨 */
.status.active { color: green; }

/* 예전 방식 — 여전히 동작함 (하위 호환) */
.status.x-risu-active { color: green; }

/* 부모-자식 */
.parent .child { color: blue; }
```

HTML에서는 평소처럼 `class="status active"`로 작성하면 됩니다.

> 오래된 RisuAI 버전까지 지원해야 한다면 예전 방식(수동 접두사)을 유지하는 편이 안전합니다.

---

## 상호작용 속성 (`risu-*`)

| 속성 | 동작 |
|------|------|
| `risu-btn="값"` | 클릭 시 Lua `onButtonClick(id, "값")` |
| `risu-trigger="이름"` | 클릭 시 이름이 같은 Lua 함수 / V2 수동 트리거 실행 |
| `risu-id="값"` | `risu-trigger`와 함께 쓰면 CBS `{{trigger_id}}`로 값을 읽을 수 있음 |
| `risu-form="이름"` | `<form>`에 붙이면 제출 시 Lua `onFormSubmit(id, "이름", metaJson)` (**신규**) |

- 버튼 안쪽 요소를 눌러도 가장 가까운 `risu-btn`/`risu-trigger` 요소 기준으로 실행됩니다.
- 그룹 채팅에서는 실행되지 않습니다.

### 폼 예시 (`risu-form`)

```html
<form risu-form="profile">
<input name="player_name" placeholder="이름">
<select name="player_class"><option value="warrior">전사</option><option value="mage">마법사</option></select>
<button type="submit">저장</button>
</form>
```

Lua 처리는 [문법가이드_Lua.md](lua.md) 2.5를 보세요. 필드 이름으로 `submit`, `action`, `method`처럼 폼 속성과 겹치는 이름은 피하세요.

---

## 온보딩 (신규)

캐릭터 설정의 **온보딩**은 채팅을 시작하기 전에 유저에게 선택지를 받는 기능입니다. 각 답은 채팅 변수로 저장되어 `{{getvar::이름}}`이나 트리거에서 쓸 수 있습니다. 셋업 화면(`cv_step`)을 직접 만드는 대신 쓸 수 있습니다.

- **폼 모드**: 질문과 선택지를 화면에서 구성. 여러 개 고르는 답은 JSON 배열로 저장됩니다 (CBS 배열 함수로 읽기).
- **HTML 모드**: 직접 레이아웃 작성. 채팅 메시지와 같은 규칙으로 정리되며 `<style>`도 됩니다.
  ```html
  <button risu-change-var-name="route" risu-change-var-value="a">A 루트</button>
  <button risu-change-var-name="route" risu-change-var-value="b">B 루트</button>
  <input risu-change-var-name="cv_player_name" placeholder="이름">
  ```
  - 클릭하면 선택값이 임시 답안에 반영되고 완료 시 `route` 변수에 저장됩니다. 현재 선택값과 일치하는 요소에 실제로 붙는 클래스는 **`x-risu-selected`**입니다. `<style>` 안에서는 `.selected`로 써도 `x-risu-` 접두사가 자동으로 붙어 같은 요소를 꾸밉니다(소스 확인).
  - 일반 텍스트 `<input>`, `<select>`, `<textarea>`의 답안은 입력값입니다. 체크박스·라디오는 아래 표의 별도 규칙을 따릅니다.
  - `risu-change-var-*` 속성은 **온보딩 HTML에서만** 동작합니다. 채팅 메시지에서는 지워집니다.

---

### 온보딩 입력값·표시 시점 세부

아래 값은 입력 중 답안에 반영되고 완료할 때 채팅 변수로 저장됩니다. ✅ `OnboardingModal.svelte`에서 추출한 실제 입력 처리 함수를 happy-dom 요소로 실행했으며, 전체 화면 통합 실행은 하지 않았습니다.

| 종류 | 저장할 답안 |
|------|-------------|
| HTML 체크박스 | 체크하면 `"1"`, 해제하면 `"0"`입니다. `risu-change-var-value`가 있으면 체크 시 그 값을 쓰며, 해제 시에는 여전히 `"0"`입니다. |
| HTML 라디오 | 선택한 요소의 `value`입니다. `risu-change-var-value`가 있으면 그 값을 우선합니다. |
| HTML 텍스트·textarea·select | 요소의 현재 `value`입니다. |
| 폼 모드 multiple | `["sword","bow"]` 같은 JSON 배열 문자열입니다. `stringifyMultipleValue` 소스 확인입니다. |
| 자동 표시 | 완료·건너뛰기 후 해당 채팅의 `onboardingDone`이 켜져 자동으로 다시 뜨지 않습니다. 새 채팅은 별도입니다. |
| `floatingButton` | 켜면 채팅 화면의 버튼으로 다시 열 수 있습니다. `DefaultChatScreen.svelte` 소스 확인입니다. |

근거는 `src/ts/onboarding.ts`의 `isOnboardingPending`, `applyOnboardingAnswers`, `stringifyMultipleValue`와 `OnboardingModal.svelte`의 `onHTMLInput`, `syncHTMLState`입니다.

---

## 실전 예시: 상태창 출력

### 1. 백그라운드 임베딩 (CSS)

```html
<style>
.status-panel {
  background: linear-gradient(135deg, #667eea, #764ba2);
  border-radius: 12px;
  color: white;
}
.status-panel.stat {
  display: flex;
  justify-content: space-between;
}
</style>
```

### 2. 정규식 스크립트 OUT (HTML + CBS)

```html
<div class="status-panel">
<div class="status-panel header">캐릭터 상태</div>
<div class="status-panel stat">
<span>이름:</span>
<span>{{getvar::char_name}}</span>
</div>
<div class="status-panel stat">
<span>HP:</span>
<span>{{getvar::hp}}/{{getvar::max_hp}}</span>
</div>
</div>
```

### CBS와의 조합

HTML보다 CBS가 먼저 처리되므로, `class="{{getvar::status_color}}"`처럼 **클래스명을 동적으로 할당**할 수도 있습니다.
반응형 분기가 필요하면 `{{screenwidth}}`를 `#when`과 함께 쓸 수 있습니다.

---

**마지막 업데이트**: 2026년 12월 (Risuai 소스 기준)


## 2026년 2~6월 변경 확인

| 항목 | 확인 결과 |
|------|-----------|
| `aigen` 숨은 메타데이터 | v2026.2.282의 `823047f3`에서 제거했습니다. 봇용 HTML 속성이나 CBS `metadata` 태그의 신규 문법이 아닙니다(소스 확인). |
| blockquote·인용부호 스타일 | `4dec44b4`, `7333c866`, `5ae0ba89`는 v2026.2.160에 이미 포함됐습니다. 2월 22일 이후 새 변경으로 세지 않습니다(태그 확인). |
| 파서 메타데이터 캐시 | #1369는 내부 최적화입니다. 조사한 차이에서 봇 CSS 문법 변경은 발견하지 못했습니다(소스 확인). |
