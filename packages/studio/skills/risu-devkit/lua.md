# 문법가이드 Lua

Lua 5.4 문법과 RisuAI 스크립트 작성·API를 하나로 정리한 가이드입니다.

---

## 목차

1. [Lua 5.4 문법](#1-lua-54-문법)
2. [RisuAI 스크립트 작성](#2-risuai-스크립트-작성) — 실행 시점, 권한, async, 버튼·폼, listenEdit, 변수
3. [API 참조](#3-api-참조)
4. [실전 예시](#4-실전-예시)

---

## 1. Lua 5.4 문법

### 기본 개념

#### 값과 타입 (Values and Types)

Lua는 8가지 기본 타입을 가집니다:

- **nil**: 값이 없음을 나타냄
- **boolean**: `true` 또는 `false`
- **number**: 정수 및 부동소수점 숫자 (Lua 5.3+에서 정수와 부동소수점 구분)
- **string**: 문자열 (불변)
- **function**: 함수
- **userdata**: C 데이터를 Lua에서 사용할 수 있게 함
- **thread**: 코루틴
- **table**: 연관 배열 (배열, 딕셔너리, 객체 등)

#### 타입 확인
```lua
type(value)  -- 타입 이름을 문자열로 반환
math.type(x)  -- number 타입인 경우 "integer" 또는 "float" 반환
```

#### 숫자 타입 (Lua 5.3+)
```lua
local int = 42        -- 정수
local float = 3.14    -- 부동소수점
math.type(42)         -- "integer"
math.type(3.14)       -- "float"
math.tointeger(3.14)  -- nil (변환 불가)
math.tointeger(42.0)  -- 42 (정수로 변환)
```

#### 변수 (Variables)
```lua
x = 10  -- 전역 변수
local x = 10  -- 지역 변수
local a, b, c = 1, 2, 3  -- 다중 할당
```

#### 환경 (Environments)
- `_G`: 전역 환경 테이블
- `_VERSION`: Lua 버전 문자열

---

### 언어 문법

#### 주석·식별자·예약어
```lua
-- 한 줄 주석
--[[ 여러 줄 주석 ]]
```
- 식별자: 문자, 숫자, 언더스코어 / 숫자로 시작 불가
- 예약어: `and break do else elseif end false for function goto if in local nil not or repeat return then true until while`

#### 제어 구조
```lua
if condition then -- 코드
elseif condition then -- 코드
else -- 코드
end

while condition do -- 코드 end
repeat -- 코드 until condition

for i = 1, 10 do -- 코드 end
for i = 1, 10, 2 do -- 코드 end
for k, v in pairs(table) do -- 코드 end
for i, v in ipairs(array) do -- 코드 end
```

#### 함수
```lua
function func(param1, param2) return result end
local function func(param1, param2) return result end
local func = function(param1, param2) return result end
function obj:method(param) end  -- self = obj
function func(...) local args = {...}; return select('#', ...) end
```

#### 연산자 (요약)
- 산술: `+ - * / // % ^`
- 비트: `& | ~ >> <<`
- 관계: `== ~= < > <= >=`
- 논리: `and or not`
- 연결: `..` / 길이: `#table`, `#"string"`

#### 테이블 생성자
```lua
t = {1, 2, 3}
t = {name = "Lua", version = 5.4}
t = {[key] = "value"}
```

---

### 표준 라이브러리 (요약)

- **기본**: `tonumber`, `tostring`, `type`, `pairs`, `ipairs`, `pcall`, `error`, `assert`, `print`, `select`
- **문자열**: `string.len`, `string.sub`, `string.find`, `string.match`, `string.gmatch`, `string.gsub`, `string.format`
  - 패턴: `. %a %d %s %w + * - ? ^ $ () %1 %2 ...`
- **테이블**: `table.insert`, `table.remove`, `table.concat`, `table.sort`
- **수학**: `math.abs`, `math.floor`, `math.ceil`, `math.random`, `math.max`, `math.min`
- **코루틴**: `coroutine.create`, `coroutine.resume`, `coroutine.yield`
- **UTF-8**: `utf8.len`, `utf8.char`, `utf8.codes`

---

### 메타메서드 (Metamethods)

`__add`, `__sub`, `__mul`, `__div`, `__concat`, `__len`, `__eq`, `__lt`, `__le`, `__index`, `__newindex`, `__call`, `__tostring`, `__gc`, `__close`, `__pairs` 등.

---

### 고급 기능

- **가비지 컬렉션**: `collectgarbage("collect")`, `collectgarbage("count")` 등
- **약한 테이블**: `setmetatable({}, {__mode = "k"})` 등
- **To-be-closed 변수** (Lua 5.4+): `local h <close> = setmetatable({}, {__close = function() --[[정리]] end})` — 이름 뒤에 `<close>`를 씁니다
- **디버그**: `debug.getinfo`, `debug.traceback` 등

상세 문법·라이브러리는 [Lua 5.4 Reference Manual](https://www.lua.org/manual/5.4/) 참고.

---

## 2. RisuAI 스크립트 작성

> 이 장과 3·4장은 Risuai 소스(`src/ts/process/scriptings.ts`, `triggers.ts`, 2026-12-04 커밋 기준)를 직접 확인하고,
> `async`/`:await()` 동작은 같은 버전의 Lua 엔진(wasmoon)으로 실행해 검증한 내용입니다.

### 2.1 실행 환경

- 브라우저 안의 **wasmoon**(WebAssembly로 빌드한 Lua 5.4)에서 실행됩니다.
- `json` 라이브러리가 자동으로 로드되어 있습니다: `json.encode(table)`, `json.decode(str)`.
- RisuAI가 작성자 코드 앞에 약 170줄의 래퍼(`getChat`, `LLM`, `listenEdit`, `async` 등)를 붙입니다. 오류 메시지의 줄 번호는 그만큼 밀려 있습니다.
- 래퍼 이름(`json`, `async`, `listenEdit`, `callListenMain`, `getState` 등)을 같은 이름으로 다시 정의하지 마세요.
- `print(...)`는 브라우저 개발자 도구 콘솔에 출력됩니다. `log(value)`는 인자를 **하나만** 받고 JSON으로 바꿔 출력합니다.
- `os.time()`, `os.date()`는 쓸 수 있습니다. `io`는 브라우저 가상 파일시스템이라 실제 파일에 접근할 수 없습니다.
- **엔진은 모드마다 하나씩 유지됩니다** (`start`, `output`, `onButtonClick`, 수동 트리거 이름마다 별도). 같은 모드 안에서는 전역 변수가 다음 호출까지 남지만, 스크립트 코드가 바뀌면 엔진을 새로 만듭니다. 캐릭터 Lua와 모듈 Lua가 같은 모드에서 함께 실행되면 엔진이 번갈아 다시 만들어질 수 있으니, 남겨야 하는 값은 전역 변수가 아니라 `setChatVar`/`setState`에 저장하세요.

### 2.2 이벤트 함수와 실행 시점

| 함수 | 실행 시점 | 그 순간의 채팅 기록 | `return false` |
|------|----------|--------------------|----------------|
| `onInput(id)` | 유저가 전송했을 때, **새 유저 메시지가 채팅에 추가되기 전** | 방금 입력한 메시지가 **아직 없음** | 효과 없음 |
| `onStart(id)` | 유저 메시지가 추가된 뒤, 프롬프트를 조립하는 중 (재생성 때도 실행) | 방금 보낸 유저 메시지 포함 | **전송 중단** |
| `onOutput(id)` | AI 응답이 채팅에 저장된 뒤 (스트리밍 표시가 끝난 뒤) | AI 응답 포함 | 효과 없음 |
| `onButtonClick(id, data)` | `risu-btn="data"` 요소 클릭 | — | — |
| `onFormSubmit(id, name, metaJson)` | `<form risu-form="name">` 제출 (**신규**) | — | — |
| `함수명(id)` | `risu-trigger="함수명"` 요소 또는 `{{button::라벨::함수명}}` 클릭 | — | — |
| `listenEdit(...)` 콜백 | 2.6 참고 | — | — |

알아둘 점:

- **방금 입력한 유저 메시지를 읽으려면** `onInput`이 아니라 `onStart`에서 `getUserLastMessage(id)`를 쓰거나, `listenEdit('editInput', ...)`을 쓰세요.
- 로어북 활성화 판정은 `onStart`보다 **먼저** 일어납니다. `onStart`에서 `upsertLocalLoreBook`으로 만든 로어북은 다음 턴부터 반영됩니다.
- 전송을 막을 수 있는 곳은 `onStart`뿐입니다. `return false` 또는 `stopChat(id)` 둘 다 됩니다.
- 이벤트 함수는 전역으로 정의해야 RisuAI가 찾습니다. `local function onStart(...)`는 호출되지 않습니다.

### 2.3 권한 (액세스 티어)

모든 API의 첫 인자 `id`는 이벤트 함수가 받은 접근 키입니다. 권한이 없는 호출은 **오류 없이 아무 일도 하지 않고 `nil`을 돌려줍니다.** 쓰기가 됐다고 가정하지 말고, 실제로 실행될 모드에서 시험해 보세요.

| 티어 | 언제 주어지나 | 할 수 있는 것 |
|------|---------------|---------------|
| 읽기 | 항상 | `getChat`류, `getChatVar`, `getGlobalVar`, `getState`, `getName`, `getPersonaName`, `getPersonaDescription`, `getCharacterFirstMessage`, `getAuthorsNote`, `getLoreBooks`, `get*LastMessage`, `hash`, `cbs`, `log` |
| Safe | `editDisplay`가 아닌 모든 모드 | 읽기 + 채팅 수정, `setChatVar`/`setState`, `alert*`, `reloadDisplay`, `reloadChat`, `stopChat`, `sleep`, `getTokens`, 캐릭터 정보 수정, `getDescription`, `get/setBackgroundEmbedding`, `upsertLocalLoreBook` |
| editDisplay | `listenEdit('editDisplay')` 콜백 | 읽기 + `setChatVar`/`setState`**만**. 알림, `reloadDisplay`, `setChat`은 무시됨 |
| 저수준 | 캐릭터 설정의 **'저수준 접근'**이 켜져 있고, `listenEdit` 콜백이 아닐 때 | Safe + `LLM`, `axLLM`, `simpleLLM`, `request`, `similarity`, `generateImage`, `loadLoreBooks` |

> `listenEdit` 콜백(editInput/editOutput/editRequest/editDisplay)에서는 '저수준 접근'을 켜도 LLM·request 등을 쓸 수 없습니다.

### 2.4 비동기: `:await()`와 `async`

엔진으로 직접 확인한 규칙입니다.

1. `:await()`는 코루틴 안에서만 동작합니다. 평범하게 정의한 이벤트 함수 안에서 `:await()`를 쓰면 `attempt to yield across a C-call boundary` 오류가 납니다.
   내부에서 await를 쓰는 래퍼(`LLM`, `axLLM`, `loadLoreBooks`, `getCharacterImage`, `getPersonaImage`)도 똑같습니다.
2. 그래서 **이벤트 함수 자체를 `async`로 감싸서 정의**합니다.
   ```lua
   onButtonClick = async(function(id, data)
       local name = alertInput(id, "이름을 입력하세요"):await()
       setChatVar(id, "cv_player_name", name or "")
       reloadDisplay(id)
   end)
   ```
3. `async(함수)`는 함수를 감싸서 **돌려줄 뿐 실행하지 않습니다.** 함수 안에서 `async(function(id) ... end)`라고만 쓰면 본문이 실행되지 않습니다. (예전 가이드 예시가 이 형태였습니다.)
4. `listenEdit` 콜백은 이미 코루틴 안에서 실행되므로 **바로 `:await()`를 쓸 수 있습니다.** 콜백을 `async`로 감싸면 안 됩니다. editDisplay에서는 결과가 무시되고, 나머지 모드에서는 변환 오류로 원본이 그대로 남습니다.
5. 직접 `:await()`를 붙여야 하는 함수: `alertInput`, `alertSelect`, `alertConfirm`, `getTokens`, `hash`, `sleep`, `request`, `similarity`, `generateImage`, `simpleLLM`.
6. `async`로 감싼 `onStart`에서도 `return false`는 전송을 막습니다.

### 2.5 버튼·폼·수동 트리거 연결

| HTML / CBS | 호출되는 Lua | 비고 |
|------------|-------------|------|
| `<div risu-btn="item-1">` | `onButtonClick(id, "item-1")` | 접두사로 분기하기 좋음 (핵심 패턴 7, 10) |
| `<div risu-trigger="openMenu">` | `openMenu(id)` | 함수 이름이 곧 트리거 이름 |
| `{{button::메뉴::openMenu}}` | `openMenu(id)` | `risu-trigger` 버튼을 만들어 줌. `onButtonClick`이 아님 |
| `<div risu-trigger="buy" risu-id="potion">` | `buy(id)` | CBS `{{trigger_id}}`로 `potion`을 읽을 수 있음 |
| `<form risu-form="profile">` | `onFormSubmit(id, "profile", metaJson)` | **신규**. 아래 예시 |

클릭한 메시지는 자동으로 다시 그려집니다. 다른 메시지(사이드패널 등)까지 갱신하려면 `reloadDisplay(id)`를 부르세요. 그룹 채팅에서는 버튼·폼 트리거가 실행되지 않습니다.

**폼 제출 (`risu-form`)**

```html
<form risu-form="profile">
<input name="player_name" placeholder="이름">
<select name="player_class"><option value="warrior">전사</option><option value="mage">마법사</option></select>
<button type="submit">저장</button>
</form>
```

```lua
function onFormSubmit(id, formName, metaJson)
    if formName ~= "profile" then return end
    local data = json.decode(metaJson).data   -- { player_name = "...", player_class = "warrior" }
    setChatVar(id, "cv_player_name", data.player_name or "")
    setChatVar(id, "cv_class", data.player_class or "")
    reloadDisplay(id)
end
```

- 같은 `name`의 필드가 여러 개면(체크박스 등) 값이 배열로 들어옵니다.
- 필드 이름으로 `submit`, `action`, `method`처럼 폼 속성과 겹치는 이름은 피하세요. HTML 정리 과정에서 지워질 수 있습니다.
- 제출 시 페이지 이동은 RisuAI가 막아 줍니다.

### 2.6 `listenEdit`: 편집 훅

```lua
listenEdit('editOutput', function(id, value, meta)
    return value:gsub("알겠습니다", "물론이죠")
end)
```

| 타입 | 실행 시점 | `value` |
|------|----------|---------|
| `editInput` | 유저 입력을 채팅에 저장하기 직전 | 문자열 |
| `editOutput` | AI 출력을 저장하기 직전 (스트리밍 중에도 받을 때마다 반복 실행) | 문자열 |
| `editRequest` | 모델로 요청을 보내기 직전 | `{ {role=..., content=...}, ... }` 테이블 |
| `editDisplay` | 메시지를 화면에 그릴 때 | 문자열 (`meta.index` = 메시지 번호) |

- 등록한 순서대로 이어서 실행되며, 각 콜백은 앞 콜백의 반환값을 받습니다. **항상 값을 반환하세요.** `nil`을 반환하면 다음 콜백이 `nil`을 받습니다.
- editDisplay 콜백이 문자열이 아닌 값을 반환하면 그 반환값은 버려집니다.
- editInput / editOutput / editDisplay는 같은 타입의 정규식 스크립트보다 **먼저** 실행됩니다. editRequest는 메시지별 정규식(`editprocess`) 처리가 끝난 뒤의 요청 배열을 받습니다.
- 권한 제한은 2.3을 보세요 (editDisplay는 변수 쓰기만, 나머지도 저수준 불가).

### 2.7 변수 다루기

- `getChatVar`는 값이 없으면 `nil`이 아니라 **문자열 `"null"`**을 돌려줍니다. 기본변수에 값이 있으면 그 값을 줍니다. 그래서 `getChatVar(id, "cv_hp") or "100"`의 `or`는 동작하지 않습니다.
  ```lua
  local function getVar(id, key, default)
      local v = getChatVar(id, key)
      if v == nil or v == "null" or v == "" then return default end
      return v
  end
  ```
- `setChatVar`에는 문자열을 넣으세요. 숫자는 `tostring()`으로 바꿉니다.
- `setState(id, name, value)` / `getState(id, name)`은 테이블·숫자를 JSON으로 저장합니다. 실제 키는 `__name`입니다. 값이 없으면 `getState`는 `nil`을 돌려주므로 `getState(id, "hp") or 100`은 동작합니다.
- `setChatVarChanged` / `setStateChanged`는 값이 실제로 바뀌면 `true`, 바뀌지 않으면 `nil`을 돌려줍니다(v2026.8.240+, #1459). `== false` 대신 `if not changed then`으로 검사합니다. ✅ 실제 Lua 엔진 실행 확인입니다.
- 트리거 스크립트 **내부 로직**에서는 CBS가 파싱되지 않습니다. CBS 결과가 필요하면 `cbs("{{getvar::hp}}")`를 쓰세요.

### 2.8 그 밖의 주의사항

1. **인덱스**: `getChatLength(id)`는 개수, `getChat`/`setChat` 등의 인덱스는 **0부터**입니다. 음수도 됩니다(`-1` = 마지막 메시지).
2. **Lua 패턴**: `%`가 특수 문자입니다. 리터럴 `%`는 `%%`, 단순 검색은 `str:find("text", 1, true)`.
3. **JSON 배열**: 1부터 빈칸 없이 채운 테이블만 배열로 인코딩됩니다. 빈 테이블 `{}`는 JS 쪽에 `{}`(객체)로 넘어갑니다.
4. `getDescription`은 그룹 채팅에서 오류를 던집니다. 그룹에서도 돌 수 있다면 `pcall`로 감싸세요.
5. `role` 값은 `"user"` 아니면 `"char"`입니다. 그 밖의 값은 `"char"`로 저장됩니다.

---

## 3. API 참조

표기: **[S]** Safe 이상, **[L]** 저수준, **[await]** `:await()` 필요, **[async]** `async` 안에서만 호출 가능. 표시가 없으면 읽기 티어입니다.

### 3.1 채팅 메시지

| 함수 | 설명 |
|------|------|
| `getChat(id, index)` | `{role, data, time, chatId}` 테이블. 범위 밖이면 `nil` |
| `getFullChat(id)` | 전체 메시지 배열 |
| `getRecentChats(id, count)` | 최근 `count`개 메시지 배열 (v2026.8.240+, #1459) |
| `getChatLength(id)` | 메시지 개수 |
| `getChatData(id, index)` / `getChatRole(id, index)` | 내용 / 역할만 가볍게 읽기 (v2026.8.240+, #1459). 0부터 시작하며 음수는 뒤에서 셉니다. 범위를 벗어나면 빈 문자열입니다(✅). |
| `getCharacterLastMessage(id)` | 마지막 `char` 메시지. 없으면 첫 메시지 |
| `getUserLastMessage(id)` | 마지막 `user` 메시지. 없으면 `""` |
| `setChat(id, index, text)` [S] | 내용 교체 |
| `setChatRole(id, index, role)` [S] | `"user"` / `"char"` |
| `addChat(id, role, text)` [S] | 끝에 추가 |
| `insertChat(id, index, role, text)` [S] | `index` 위치에 삽입 |
| `removeChat(id, index)` [S] | 삭제 |
| `cutChat(id, start, end)` [S] | `[start, end)` 구간만 남김 |
| `setFullChat(id, table)` [S] | 전체 교체. v2026.10.295까지는 메시지의 chatId·시간 등이 지워짐 (다음 릴리스에서 `chatId`가 같은 메시지는 정보 유지 — #1611, `main`에만 있음) |

### 3.2 변수와 상태

| 함수 | 설명 |
|------|------|
| `getChatVar(id, key)` | 채팅 변수 (없으면 `"null"`) |
| `setChatVar(id, key, value)` [S·editDisplay] | 채팅 변수 쓰기 |
| `setChatVarChanged(id, key, value)` [S·editDisplay] | 바뀌었으면 `true`, 아니면 `nil` (v2026.8.240+, ✅) |
| `getGlobalVar(id, key)` | 전역 변수 읽기 (쓰기 API 없음) |
| `getState(id, name)` | JSON으로 저장한 값 읽기 (없으면 `nil`) |
| `setState(id, name, value)` [S·editDisplay] | 테이블·숫자를 JSON으로 저장 (키는 `__name`) |
| `setStateChanged(id, name, value)` [S·editDisplay] | 바뀌었으면 `true`, 아니면 `nil` (v2026.8.240+, ✅) |

### 3.3 캐릭터·페르소나

| 함수 | 설명 |
|------|------|
| `getName(id)` / `setName(id, name)` [S] | 캐릭터 이름 |
| `getDescription(id)` [S] / `setDescription(id, desc)` [S] | 설명 (그룹 채팅에서 오류) |
| `getCharacterFirstMessage(id)` / `setCharacterFirstMessage(id, text)` [S] | 첫 메시지 |
| `getPersonaName(id)` / `getPersonaDescription(id)` | 유저 이름 / 페르소나 (CBS 파싱됨) |
| `getAuthorsNote(id)` | 작가의 노트 |
| `getBackgroundEmbedding(id)` [S] / `setBackgroundEmbedding(id, html)` [S] | 백그라운드 임베딩 |
| `getCharacterImage(id)` / `getPersonaImage(id)` [async] | `{{inlayed::...}}` 문자열, 실패 시 `""` |

### 3.4 로어북

| 함수 | 설명 |
|------|------|
| `getLoreBooks(id, name)` | **이름(comment)이 정확히 같은** 항목 배열. 채팅 로컬 → 캐릭터 → 모듈 순. `content`는 CBS 파싱됨 |
| `upsertLocalLoreBook(id, name, content, options)` [S] | 채팅 로컬 로어북 생성/교체 (같은 이름이면 덮어씀) |
| `loadLoreBooks(id)` [L·async] | 현재 활성 로어북 `{data, role}` 배열 |

`upsertLocalLoreBook`의 `options` (모두 생략 가능):

```lua
local options = {
    key = "성,왕성",        -- 쉼표로 구분한 **문자열**. 테이블로 넣으면 로어북 처리가 깨짐
    secondKey = "",         -- 넣으면 selective(두 키 모두 필요)가 켜짐
    alwaysActive = false,
    insertOrder = 100,      -- 카멜케이스 주의 (insertorder 아님)
    regex = false,
}
```

### 3.5 AI 모델 호출 [L]

| 함수 | 설명 |
|------|------|
| `LLM(id, prompt, useMultimodal?, options?)` [async] | 메인 모델. `{success, result}` |
| `axLLM(id, prompt, useMultimodal?, options?)` [async] | 보조 모델. `{success, result}` |
| `simpleLLM(id, text)` [await] | 문자열 하나로 메인 모델 호출. `{success, result}` |

- `prompt` = `{ {role="system", content="..."}, {role="user", content="..."} }`. role은 `system`/`sys`, `user`, `assistant`/`bot`/`char`.
- `useMultimodal=true`면 내용 속 `{{inlay::...}}` 이미지를 모델에 함께 보냅니다(텍스트에서는 지워짐).
- `options.streaming = true`는 v2026.3.330부터 지원합니다. 결과는 완성된 뒤 한 번에 돌아옵니다. ✅ 실제 `runScripted`·Lua 엔진과 모의 누적 스트림으로 `LLM`/`axLLM`의 최종 반환을 확인했습니다. 실제 모델 연결 검증은 아닙니다.
- `axLLM`의 `options.mode`: `"otherAx"`(기본), `"submodel"`, `"memory"`, `"emotion"`, `"translate"` 중 하나. 해당 용도에 설정된 모델로 보냅니다(v2026.10.210+, `baac5410`, 소스·태그 확인).

### 3.6 이미지

`generateImage(id, prompt, negative?, options?)` [L·await] → `"{{inlay::...}}"` 또는 `"Error: ..."` 문자열.

```lua
options = {
    orientation = "portrait",   -- "landscape" | "portrait" (v2026.10.210+)
    name = "scene_01",          -- 인레이 이름 (다음 릴리스 예정, #1648)
    characters = {              -- NovelAI v4/v4.5 다중 캐릭터 (다음 릴리스 예정, #1504)
        { prompt = "girl, red hair", negative = "", x = 0.3, y = 0.5 },
    },
    use_coords = true,
}
```

### 3.7 UI 알림 [S]

| 함수 | 반환 |
|------|------|
| `alertNormal(id, msg)` / `alertError(id, msg)` | — |
| `alertInput(id, msg, default?)` [await] | 입력한 문자열. 세 번째 인자 기본값은 **다음 릴리스 예정** (#1674, v2026.10.295에는 없음 → 무시됨) |
| `alertSelect(id, {"A","B","C"})` [await] | **고른 항목의 번호 문자열(0부터)**. 항목 텍스트가 아님 |
| `alertConfirm(id, msg)` [await] | `true` / `false` |
| `reloadDisplay(id)` | 채팅 화면 전체 다시 그리기 |
| `reloadChat(id, index)` | 특정 메시지만 다시 그리기 |
| `stopChat(id)` | `onStart`에서 전송 중단 (`return false`와 같음) |

### 3.8 유틸리티

| 함수 | 설명 |
|------|------|
| `cbs(text)` | CBS 파싱. **인자는 하나**입니다 (`cbs(id, text)` 아님) |
| `getTokens(id, text)` [S·await] | 토큰 수 |
| `hash(id, text)` [await] | SHA-256 16진수 문자열 |
| `sleep(id, ms)` [S·await] | 대기 |
| `similarity(id, source, list)` [L·await] | 임베딩 유사도 검색 |
| `request(id, url)` [L·await] | JSON 문자열 `{status, data}`. GET만, `https://`만, URL 120자 이하, 1분에 약 5회(초과 시 status 429), risuai 도메인 차단 |
| `log(value)` | 콘솔 출력 (인자 1개) |

---

## 4. 실전 예시

### 4.1 HP 시스템

```lua
function onStart(id)
    if getState(id, "hp") == nil then
        setState(id, "hp", 100)
    end
end

function onOutput(id)
    local msg = getCharacterLastMessage(id)
    if msg:find("공격", 1, true) or msg:find("타격", 1, true) then
        local hp = (getState(id, "hp") or 100) - 10
        setState(id, "hp", hp)
        if hp <= 0 then
            alertError(id, "HP가 0입니다!")
            addChat(id, "char", "*쓰러진다*")
        else
            alertNormal(id, "HP -10! 현재: " .. hp)
        end
    end
end
```

### 4.2 방금 보낸 메시지로 로어북 만들기

`onInput`에서는 방금 보낸 메시지가 아직 채팅에 없으므로 `onStart`에서 읽습니다. 로어북은 다음 턴부터 반영됩니다.

```lua
function onStart(id)
    local msg = getUserLastMessage(id)
    if msg:find("성", 1, true) then
        upsertLocalLoreBook(id, "왕의 성", "거대한 성. 높은 탑과 두꺼운 성벽.", {
            key = "성,왕성",
            insertOrder = 100,
        })
    end
end
```

### 4.3 선택지 받기 (`alertSelect`는 번호를 돌려줌)

```lua
selectClass = async(function(id)
    local classes = {"전사", "마법사", "궁수"}
    local picked = alertSelect(id, classes):await()
    local idx = tonumber(picked)
    if idx and classes[idx + 1] then
        setChatVar(id, "cv_class", classes[idx + 1])
        reloadDisplay(id)
    end
end)
```

```html
<div risu-trigger="selectClass">직업 고르기</div>
```

### 4.4 보조 모델로 요약해서 변수에 저장 (저수준 접근 필요)

```lua
onOutput = async(function(id)
    local last = getCharacterLastMessage(id)
    local res = axLLM(id, {
        { role = "system", content = "다음 장면을 한 문장으로 요약하라." },
        { role = "user", content = last },
    })
    if res and res.success then
        setChatVar(id, "cv_last_summary", res.result)
    end
end)
```

### 4.5 출력 필터 (`editOutput`)

```lua
listenEdit('editOutput', function(id, data, meta)
    local forbidden = {"금지어1", "금지어2"}
    for _, word in ipairs(forbidden) do
        data = data:gsub(word, "***")
    end
    return data
end)
```

### 4.6 리스너 안에서 await (async로 감싸지 않음)

```lua
listenEdit('editOutput', function(id, value, meta)
    local n = getTokens(id, value):await()
    setChatVar(id, "cv_last_tokens", tostring(n))
    return value
end)
```

---

*RisuAI 프로젝트 템플릿 · 문법가이드 Lua · 2026-12-05 Risuai 소스 기준 갱신*
