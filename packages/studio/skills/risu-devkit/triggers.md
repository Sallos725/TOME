# 문법가이드 트리거 스크립트

이벤트 기반 자동화 및 동적 제어 스크립트

> 2026-12-05 갱신: Risuai 소스(`src/ts/process/triggers.ts`, `index.svelte.ts`, `DefaultChatScreen.svelte`) 기준으로 이벤트 실행 시점을 바로잡았습니다.

---

## 트리거란?

채팅 전송, 수신, 버튼 클릭 등 **특정 이벤트가 발생했을 때 자동으로 실행**되는 스크립트입니다. 변수 조작, UI 변경, 프롬프트 제어 등 다양한 작업을 수행할 수 있습니다.

---

## 트리거 스크립트 버전

### V1 (지원 중단)

이제 기본 화면에서 숨겨져 있습니다 (설정의 '비권장 트리거 V1 보이기'를 켜야 보임). 새로 만들지 마세요.

### V2 (GUI 방식)

GUI 버튼과 메뉴를 통해 트리거를 생성하는 방식입니다.

| 구분 | 설명 |
|------|------|
| 장점 | 코딩 지식 불필요, 간편한 사용, 표시(display)·요청(request) 단계 트리거 등 Lua로 불가능한 동작 포함 |
| 단점 | 기능이 제한적이며 LLM 활용이 어려움 |

### V2의 AI 호출과 스트리밍

| 설정 | 동작 |
|------|------|
| `v2RunLLM.streaming` 생략 또는 `false` | 기본 비스트리밍 요청입니다. |
| `v2RunLLM.streaming = true` | v2026.3.330부터 지원합니다. 마지막 누적 텍스트를 출력 변수에 저장합니다. 조각별 사용자 콜백은 제공하지 않습니다. |

✅ 실제 스트림 수집 함수를 추출해 누적 조각·빈 스트림을 실행했고, 설정 UI와 요청 경로는 소스로 확인했습니다. 실제 모델 연결은 확인하지 않았습니다.

### Lua (Scripting)

Lua 5.4 엔진을 사용하는 스크립트 언어 방식입니다. **LLM 연동 등 복잡한 로직 구현에 최적화**되어 있습니다.

→ [문법가이드 Lua](lua.md) 참고

### 저수준 접근

캐릭터 설정의 **'저수준 접근'**을 켜야 트리거에서 AI 모델 호출(`LLM`, `axLLM`, `simpleLLM`), `request`, 이미지 생성 등을 쓸 수 있습니다. 끈 상태에서 호출하면 오류 없이 `nil`이 돌아옵니다. 이 설정이 켜진 캐릭터를 가져올 때 유저에게 확인 창이 뜹니다.

---

## 작동 순서 및 주의사항

유저가 메시지를 보낼 때의 실제 순서입니다.

```
① 유저 입력 트리거 (onInput)        ← 새 메시지가 채팅에 들어가기 전
② 입력문 수정 (Lua editInput → 정규식 editinput) 후 유저 메시지 저장
③ 프롬프트 조립 시작 → 로어북 활성화 판정
④ 채팅 보낼 시 트리거 (onStart)     ← 유저 메시지 포함, false로 전송 중단 가능
⑤ 메시지별 리퀘스트 정규식 (editprocess) → Lua editRequest
⑥ 모델 요청 → 응답 생성
⑦ 출력문 수정 (Lua editOutput → 정규식 editoutput) — 스트리밍 중에도 받을 때마다 반복 적용
⑧ 봇 출력 시 트리거 (onOutput)          ← 응답이 채팅에 저장된 뒤
⑨ 화면 표시: Lua editDisplay → V2 표시 트리거 → 정규식 editdisplay
```

### CBS 사용 주의

트리거 스크립트 **내부 로직**에서는 CBS가 파싱되지 않습니다.

- `if {{getvar::hp}} > 10 then` → 작동 안 함 (Lua에서는 `cbs("{{getvar::hp}}")` 또는 `getChatVar`를 사용)
- 채팅창에 출력하거나 데이터를 수정하여 내보내는 **문자열**에는 CBS를 포함할 수 있음

---

## 트리거 이벤트 종류

### 1. 채팅 보낼 시 (Start)

메시지를 보내거나 **재생성할 때마다**, 프롬프트를 조립하는 중에 발동합니다. 방금 보낸 유저 메시지는 이미 채팅에 들어 있습니다. `false`를 반환하거나 `stopChat(id)`를 부르면 전송이 중단됩니다.

로어북 활성화 판정은 이보다 먼저 끝나므로, 여기서 만든 로컬 로어북은 다음 턴부터 반영됩니다.

**V2 설정:** 활성화 조건 → 채팅 보낼 시

```lua
function onStart(id)
  local msg = getUserLastMessage(id)  -- 방금 보낸 메시지
end
```

### 2. 봇 출력 시 (Output)

AI의 답변이 완성되어 채팅에 저장된 뒤 발동합니다. 출력문을 고치거나 턴 종료 이벤트를 처리할 때 씁니다. `false`를 반환해도 아무 효과가 없습니다.

**V2 설정:** 활성화 조건 → 봇 출력 시

```lua
function onOutput(id)
  local msg = getCharacterLastMessage(id)
end

-- 저장 전에 텍스트를 바꾸려면 리스너 사용
listenEdit("editOutput", function(triggerId, data)
  return data
end)
```

### 3. 유저 입력 시 (Input)

유저가 전송했을 때, **새 유저 메시지가 채팅에 추가되기 전에** 발동합니다. 그래서 이 안에서 `getUserLastMessage`를 부르면 **이전** 유저 메시지가 나옵니다. 입력 내용이 비어 있으면 발동하지 않고, `false`를 반환해도 전송은 막히지 않습니다.

방금 입력한 내용을 다루려면 `listenEdit("editInput")`이나 `onStart`를 쓰세요.

**V2 설정:** 활성화 조건 → 유저 입력 시

```lua
function onInput(id)
  -- 직전 상태의 채팅을 정리하는 용도
end

-- 입력 텍스트를 저장 전에 바꾸기
listenEdit("editInput", function(triggerId, data)
  return data
end)
```

### 4. 수동 트리거 (Manual/Button)

버튼 클릭, 다른 트리거에서의 호출 등 **명시적인 호출**로 발동합니다.

**실행 방법:**
- 다른 트리거에서 함수 호출
- CBS: `{{button::Display::TriggerName}}` → `TriggerName(id)` 실행
- HTML: `<div risu-trigger="TriggerName">버튼</div>` → `TriggerName(id)` 실행
- HTML: `<div risu-btn="데이터">` → `onButtonClick(id, "데이터")` 실행
- HTML: `<form risu-form="이름">` 제출 → `onFormSubmit(id, "이름", metaJson)` 실행 (**신규**)

```lua
-- risu-trigger / {{button}} 으로 부르는 함수는 전역이어야 함
function onButton(triggerId)
  alertNormal(triggerId, "버튼 클릭!")
end

-- risu-btn="데이터"
function onButtonClick(id, data)
  -- data: risu-btn 속성의 값
end
```

> 수동 트리거에서 `alertInput` 같은 `:await()` 함수를 쓰려면 함수를 `async`로 감싸서 정의하세요: `onButton = async(function(id) ... end)` ([문법가이드_Lua.md](lua.md) 2.4)

### 5. 디스플레이 & 리퀘스트 수정

데이터를 가로채서 화면 표시(UI)나 전송 데이터(Prompt)를 수정합니다.

#### 디스플레이 수정 (editDisplay)

채팅 데이터 변경 없이 **UI만 변경** (상태창, 텍스트 숨김 등). 이 콜백 안에서는 변수 쓰기(`setChatVar`/`setState`)만 되고, 알림·`reloadDisplay`·채팅 수정은 무시됩니다.

```lua
listenEdit("editDisplay", function(triggerId, data, meta)
  -- data: 표시될 텍스트, meta.index: 메시지 번호
  return data .. "<div>추가됨</div>"
end)
```

#### 리퀘스트 데이터 수정 (editRequest)

채팅 데이터 변경 없이 **프롬프트만 수정**. `data`는 문자열이 아니라 `{role, content}` 메시지 **배열**입니다.

```lua
listenEdit("editRequest", function(triggerId, data)
  table.insert(data, 1, { role = "system", content = "[시스템 메시지 주입]" })
  return data
end)
```

---

**마지막 업데이트**: 2026년 12월 (Risuai 소스 기준)

## V2 효과 목록 (JSON 후보를 소스에서 확인합니다)

아래 표는 **기준 소스에 선언된 V2 효과 101개 전체**입니다. `triggers.ts`의 타입 선언을 직접 세고 실제 switch case 존재도 대조하여 선언 줄 번호 순서로 정렬했습니다. 모든 101개에 처리 case가 있습니다. 파라미터는 소스에 선언된 이름·타입입니다. **소스 확인**이며 모든 효과를 실제 실행했다는 뜻은 아닙니다.

| 공통 규칙 | 의미 |
|-----------|------|
| `type` | 첫 열의 효과 이름을 넣습니다. |
| `indent: number` | 모든 표 항목의 공통 필드로 들여쓰기 단계입니다. 아래 필드 열에서는 생략합니다. |
| `...Type: 'value' / 'var'` | 리터럴 또는 변수 참조를 선택합니다. 정확한 필드 이름은 효과별 표를 따릅니다. |
| `outputVar` | 결과를 기록할 변수 이름입니다. |
| `?` | 타입 선언의 선택 필드입니다. 선언하지 않은 기본값을 임의로 가정하지 않습니다. |

| 효과 이름 | type·indent 외 선언 필드 | 소스 위치 |
|-----------|-------------------------|-----------|
| `v2Header` | `code?: string` | `triggers.ts:176` |
| `v2If` | `condition: '=' / '!=' / '>' / '<' / '>=' / '<='; targetType: 'var' / 'value'; target: string; source: string` | `triggers.ts:182` |
| `v2Else` | `별도 필드가 없습니다.` | `triggers.ts:191` |
| `v2EndIndent` | `endOfLoop?: boolean` | `triggers.ts:196` |
| `v2SetVar` | `operator: '=' / '+=' / '-=' / '*=' / '/=' / '%='; var: string; valueType: 'var' / 'value'; value: string` | `triggers.ts:202` |
| `v2Loop` | `별도 필드가 없습니다.` | `triggers.ts:211` |
| `v2LoopNTimes` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:216` |
| `v2BreakLoop` | `별도 필드가 없습니다.` | `triggers.ts:223` |
| `v2RunTrigger` | `target: string` | `triggers.ts:228` |
| `v2ConsoleLog` | `sourceType: 'var' / 'value'; source: string` | `triggers.ts:234` |
| `v2StopTrigger` | `별도 필드가 없습니다.` | `triggers.ts:241` |
| `v2CutChat` | `start: string; startType: 'var' / 'value'; end: string; endType: 'var' / 'value'` | `triggers.ts:246` |
| `v2ModifyChat` | `index: string; indexType: 'var' / 'value'; value: string; valueType: 'var' / 'value'` | `triggers.ts:255` |
| `v2SystemPrompt` | `location: 'start' / 'historyend' / 'promptend'; value: string; valueType: 'var' / 'value'` | `triggers.ts:264` |
| `v2Impersonate` | `role: 'user' / 'char'; value: string; valueType: 'var' / 'value'` | `triggers.ts:272` |
| `v2Command` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:280` |
| `v2SendAIprompt` | `별도 필드가 없습니다.` | `triggers.ts:287` |
| `v2ImgGen` | `value: string; valueType: 'var' / 'value'; negValue: string; negValueType: 'var' / 'value'; outputVar: string` | `triggers.ts:292` |
| `v2CheckSimilarity` | `source: string; sourceType: 'var' / 'value'; value: string; valueType: 'var' / 'value'; outputVar: string` | `triggers.ts:302` |
| `v2RunLLM` | `value: string; valueType: 'var' / 'value'; model: 'model' / 'submodel'; streaming?: boolean; outputVar: string` | `triggers.ts:312` |
| `v2ShowAlert` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:322` |
| `v2ExtractRegex` | `value: string; valueType: 'var' / 'value'; regex: string; regexType: 'var' / 'value'; flags: string; flagsType: 'var' / 'value'; result: string; resultType: 'var' / 'value'; outputVar: string` | `triggers.ts:329` |
| `v2GetLastMessage` | `outputVar: string` | `triggers.ts:343` |
| `v2GetMessageAtIndex` | `index: string; indexType: 'var' / 'value'; outputVar: string` | `triggers.ts:349` |
| `v2GetMessageCount` | `outputVar: string` | `triggers.ts:357` |
| `v2ModifyLorebook` | `target: string; targetType: 'var' / 'value'; value: string; valueType: 'var' / 'value'` | `triggers.ts:363` |
| `v2GetLorebook` | `target: string; targetType: 'var' / 'value'; outputVar: string` | `triggers.ts:372` |
| `v2GetLorebookCount` | `outputVar: string` | `triggers.ts:380` |
| `v2GetLorebookEntry` | `index: string; indexType: 'var' / 'value'; outputVar: string` | `triggers.ts:386` |
| `v2SetLorebookActivation` | `index: string; indexType: 'var' / 'value'; value: boolean` | `triggers.ts:394` |
| `v2GetLorebookIndexViaName` | `name: string; nameType: 'var' / 'value'; outputVar: string` | `triggers.ts:402` |
| `v2Random` | `min: string; minType: 'var' / 'value'; max: string; maxType: 'var' / 'value'; outputVar: string` | `triggers.ts:410` |
| `v2GetCharAt` | `source: string; sourceType: 'var' / 'value'; index: string; indexType: 'var' / 'value'; outputVar: string` | `triggers.ts:420` |
| `v2GetCharCount` | `source: string; sourceType: 'var' / 'value'; outputVar: string` | `triggers.ts:430` |
| `v2ToLowerCase` | `source: string; sourceType: 'var' / 'value'; outputVar: string` | `triggers.ts:438` |
| `v2ToUpperCase` | `source: string; sourceType: 'var' / 'value'; outputVar: string` | `triggers.ts:446` |
| `v2SetCharAt` | `source: string; sourceType: 'var' / 'value'; index: string; indexType: 'var' / 'value'; value: string; valueType: 'var' / 'value'; outputVar: string` | `triggers.ts:454` |
| `v2SplitString` | `source: string; sourceType: 'var' / 'value'; delimiter: string; delimiterType: 'var' / 'value' / 'regex'; outputVar: string` | `triggers.ts:466` |
| `v2JoinArrayVar` | `var: string; varType: 'var' / 'value'; delimiter: string; delimiterType: 'var' / 'value'; outputVar: string` | `triggers.ts:476` |
| `v2GetCharacterDesc` | `outputVar: string` | `triggers.ts:486` |
| `v2SetCharacterDesc` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:492` |
| `v2GetPersonaDesc` | `outputVar: string` | `triggers.ts:499` |
| `v2SetPersonaDesc` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:505` |
| `v2MakeArrayVar` | `var: string` | `triggers.ts:512` |
| `v2GetArrayVarLength` | `var: string; outputVar: string` | `triggers.ts:518` |
| `v2GetArrayVar` | `var: string; index: string; indexType: 'var' / 'value'; outputVar: string` | `triggers.ts:525` |
| `v2SetArrayVar` | `var: string; index: string; indexType: 'var' / 'value'; value: string; valueType: 'var' / 'value'` | `triggers.ts:534` |
| `v2PushArrayVar` | `var: string; value: string; valueType: 'var' / 'value'` | `triggers.ts:544` |
| `v2PopArrayVar` | `var: string; outputVar: string` | `triggers.ts:552` |
| `v2ShiftArrayVar` | `var: string; outputVar: string` | `triggers.ts:559` |
| `v2UnshiftArrayVar` | `var: string; value: string; valueType: 'var' / 'value'` | `triggers.ts:566` |
| `v2SpliceArrayVar` | `var: string; start: string; startType: 'var' / 'value'; item: string; itemType: 'var' / 'value'` | `triggers.ts:574` |
| `v2SliceArrayVar` | `var: string; start: string; startType: 'var' / 'value'; end: string; endType: 'var' / 'value'; outputVar: string` | `triggers.ts:584` |
| `v2GetIndexOfValueInArrayVar` | `var: string; value: string; valueType: 'var' / 'value'; outputVar: string` | `triggers.ts:595` |
| `v2RemoveIndexFromArrayVar` | `var: string; index: string; indexType: 'var' / 'value'` | `triggers.ts:604` |
| `v2ConcatString` | `source1: string; source1Type: 'var' / 'value'; source2: string; source2Type: 'var' / 'value'; outputVar: string` | `triggers.ts:612` |
| `v2GetLastUserMessage` | `outputVar: string` | `triggers.ts:622` |
| `v2GetLastCharMessage` | `outputVar: string` | `triggers.ts:628` |
| `v2GetFirstMessage` | `outputVar: string` | `triggers.ts:634` |
| `v2GetAlertInput` | `display: string; displayType: 'var' / 'value'; outputVar: string` | `triggers.ts:640` |
| `v2GetDisplayState` | `outputVar: string` | `triggers.ts:648` |
| `v2SetDisplayState` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:654` |
| `v2GetRequestState` | `outputVar: string; index: string; indexType: 'var' / 'value'` | `triggers.ts:661` |
| `v2GetRequestStateRole` | `outputVar: string; index: string; indexType: 'var' / 'value'` | `triggers.ts:669` |
| `v2SetRequestState` | `value: string; valueType: 'var' / 'value'; index: string; indexType: 'var' / 'value'` | `triggers.ts:677` |
| `v2SetRequestStateRole` | `value: string; valueType: 'var' / 'value'; index: string; indexType: 'var' / 'value'` | `triggers.ts:686` |
| `v2GetRequestStateLength` | `outputVar: string` | `triggers.ts:695` |
| `v2UpdateGUI` | `별도 필드가 없습니다.` | `triggers.ts:701` |
| `v2UpdateChatAt` | `index: string` | `triggers.ts:706` |
| `v2Wait` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:712` |
| `v2IfAdvanced` | `condition: '=' / '!=' / '>' / '<' / '>=' / '<=' / '≒' / '∋' / '∈' / '∌' / '∉' / '≡'; targetType: 'var' / 'value'; target: string; sourceType: 'var' / 'value'; source: string` | `triggers.ts:719` |
| `v2QuickSearchChat` | `value: string; valueType: 'var' / 'value'; condition: 'loose' / 'strict' / 'regex'; depth: string; depthType: 'var' / 'value'; outputVar: string` | `triggers.ts:729` |
| `v2StopPromptSending` | `별도 필드가 없습니다.` | `triggers.ts:740` |
| `v2Tokenize` | `value: string; valueType: "var" / "value"; outputVar:string` | `triggers.ts:745` |
| `v2GetAllLorebooks` | `outputVar: string` | `triggers.ts:753` |
| `v2RegexTest` | `value: string; valueType: 'var' / 'value'; regex: string; regexType: 'var' / 'value'; flags: string; flagsType: 'var' / 'value'; outputVar: string` | `triggers.ts:758` |
| `v2GetLorebookByName` | `name: string; nameType: 'var' / 'value'; outputVar: string` | `triggers.ts:770` |
| `v2GetLorebookByIndex` | `index: string; indexType: 'var' / 'value'; outputVar: string` | `triggers.ts:778` |
| `v2CreateLorebook` | `name: string; nameType: 'var' / 'value'; key: string; keyType: 'var' / 'value'; content: string; contentType: 'var' / 'value'; insertOrder: string; insertOrderType: 'var' / 'value'` | `triggers.ts:786` |
| `v2ModifyLorebookByIndex` | `index: string; indexType: 'var' / 'value'; name: string; nameType: 'var' / 'value'; key: string; keyType: 'var' / 'value'; content: string; contentType: 'var' / 'value'; insertOrder: string; insertOrderType: 'var' / 'value'` | `triggers.ts:799` |
| `v2DeleteLorebookByIndex` | `index: string; indexType: 'var' / 'value'` | `triggers.ts:814` |
| `v2GetLorebookCountNew` | `outputVar: string` | `triggers.ts:821` |
| `v2SetLorebookAlwaysActive` | `index: string; indexType: 'var' / 'value'; value: boolean` | `triggers.ts:827` |
| `v2GetAlertSelect` | `display: string; displayType: 'var' / 'value'; value: string; valueType: 'var' / 'value'; outputVar: string` | `triggers.ts:835` |
| `v2GetReplaceGlobalNote` | `outputVar: string` | `triggers.ts:845` |
| `v2SetReplaceGlobalNote` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:851` |
| `v2GetAuthorNote` | `outputVar: string` | `triggers.ts:858` |
| `v2SetAuthorNote` | `value: string; valueType: 'var' / 'value'` | `triggers.ts:864` |
| `v2MakeDictVar` | `var: string` | `triggers.ts:871` |
| `v2GetDictVar` | `var: string; varType: 'var' / 'value'; key: string; keyType: 'var' / 'value'; outputVar: string` | `triggers.ts:877` |
| `v2SetDictVar` | `var: string; varType: 'var' / 'value'; key: string; keyType: 'var' / 'value'; value: string; valueType: 'var' / 'value'` | `triggers.ts:887` |
| `v2DeleteDictKey` | `var: string; varType: 'var' / 'value'; key: string; keyType: 'var' / 'value'` | `triggers.ts:898` |
| `v2HasDictKey` | `var: string; varType: 'var' / 'value'; key: string; keyType: 'var' / 'value'; outputVar: string` | `triggers.ts:907` |
| `v2ClearDict` | `var: string` | `triggers.ts:917` |
| `v2GetDictSize` | `var: string; varType: 'var' / 'value'; outputVar: string` | `triggers.ts:923` |
| `v2GetDictKeys` | `var: string; varType: 'var' / 'value'; outputVar: string` | `triggers.ts:931` |
| `v2GetDictValues` | `var: string; varType: 'var' / 'value'; outputVar: string` | `triggers.ts:939` |
| `v2Calculate` | `expression: string; expressionType: 'var' / 'value'; outputVar: string` | `triggers.ts:947` |
| `v2ReplaceString` | `source: string; sourceType: 'var' / 'value'; regex: string; regexType: 'var' / 'value'; result: string; resultType: 'var' / 'value'; replacement: string; replacementType: 'var' / 'value'; flags: string; flagsType: 'var' / 'value'; outputVar: string` | `triggers.ts:955` |
| `v2Comment` | `value: string` | `triggers.ts:971` |
| `v2DeclareLocalVar` | `var: string; value: string; valueType: 'var' / 'value'` | `triggers.ts:977` |

이름만 보고 결과 형식을 추측하면 안 됩니다. 아래 로어북 효과는 모두 **캐릭터 로어북 `char.globalLore`**를 대상으로 하며, 모듈·채팅 로어북을 합쳐 읽지 않습니다. `globalLore`라는 이름에 global이 있지만 캐릭터 객체의 로어북 필드입니다(소스 확인).

| 효과 | case 기준 실제 동작 | 근거 |
|------|---------------------|------|
| `v2GetAllLorebooks` | `char.globalLore`에서 `content !== undefined`인 항목의 본문 배열을 JSON으로 기록합니다. | `triggers.ts:2473-2483` |
| `v2GetLorebookByName` | 입력값을 `new RegExp(name, 'i')`로 만들어 각 항목의 `comment`를 검사하고 맞는 **인덱스 배열(JSON)**을 기록합니다. 문자 그대로의 이름을 찾으려면 정규식 특수문자를 이스케이프합니다. | `triggers.ts:2484-2497` |
| `v2GetLorebookByIndex` | 지정 인덱스의 `.content`를 읽습니다. 범위 밖이거나 본문이 없으면 문자열 `null`을 기록합니다. | `triggers.ts:2498-2512` |
| `v2GetLorebookCount`, `v2GetLorebookCountNew` | 둘 다 `char.globalLore.length`를 문자열로 기록합니다. 현재 case에서 집계 대상·계산 방식의 차이는 없습니다. | `triggers.ts:2002-2006`, `2588-2592` |
| `v2GetLorebookEntry` | 숫자 인덱스로 `char.globalLore[index]?.[1]`을 읽습니다. 숫자가 아니면 인덱스 0으로 처리하며, 값이 없으면 문자열 `null`입니다. `.content`를 읽는 효과와 구분합니다. | `triggers.ts:2007-2015` |
| `v2GetLorebookIndexViaName` | `char.globalLore`에서 `v[0] === name`인 첫 인덱스 또는 `-1`을 문자열로 기록합니다. `comment` 정규식 검색이 아닙니다. | `triggers.ts:2029-2035` |

`v2GetLorebookEntry`·`v2GetLorebookIndexViaName`에는 예전 배열형 항목의 `[1]`·`[0]` 접근이 남아 있습니다. 현재 객체형 항목의 `.content`·`.comment`를 읽는다고 가정하지 않습니다. 같은 계열의 `v2GetLorebook`·`v2ModifyLorebook`·`v2SetLorebookActivation`도 `char.globalLore`의 `[0]`·`[1]`·`[2]`를 사용하는 구현입니다(`triggers.ts:1979-2035`).

`v2QuickSearchChat`은 검색 결과 텍스트가 아니라 `1`/`0`을 기록합니다. `v2SpliceArrayVar`는 CBS `arraysplice`와 다른 별도 효과이므로 필드를 혼동하지 않습니다.

### 실행 조건을 확인할 효과

`display` 모드는 `displayAllowList`, `request` 모드는 `requestAllowList`에 있는 효과만 처리합니다(`triggers.ts:984-1036`, `1331-1338`). **아래 표의 모든 효과는 두 허용 목록에 없어 display/request 모드에서는 건너뜁니다.** 이는 각 효과 내부의 저수준 권한 검사와 별개입니다. 캐릭터/모듈의 `lowLevelAccess`가 트리거에 복사되는 기존 규칙은 그대로입니다.

| 효과 | case 기준 실행 조건·제한 | 근거 |
|------|-------------------------|------|
| `v2RunLLM` | 저수준 권한이 필요합니다. `model`/`submodel`로 요청하고 ChatML 해석 실패 시 user 메시지 하나로 보냅니다. 실패·multiline 응답은 문자열 `null`, 스트림은 최종 누적 텍스트를 출력 변수에 기록합니다. `streaming` 기본값은 false입니다. | `triggers.ts:1909-1936` |
| `v2SendAIprompt` | 저수준 권한이 필요합니다. case 자체는 `sendAIprompt=true`만 설정합니다. 모델 호출을 즉시 수행하지 않으며, `output` 트리거 결과를 받은 전송 경로가 추가 생성을 예약합니다. | `triggers.ts:1871-1877`; `index.svelte.ts:1763-1769`, `1871-1877` |
| `v2ImgGen` | 저수준 권한이 필요합니다. 이미지 생성 결과를 인레이로 저장해 `{{inlay::ID}}`를 출력 변수에 기록하며, 생성 결과가 없으면 문자열 `null`입니다. | `triggers.ts:1878-1896` |
| `v2CheckSimilarity` | 저수준 권한이 필요합니다. 후보 텍스트를 `§`로 나눠 임베딩 검색하고 결과도 `§`로 합칩니다. CBS 배열의 JSON 형식과 혼동하지 않습니다. | `triggers.ts:1897-1908` |
| `v2StopPromptSending` | case의 저수준 권한 검사는 없습니다. `stopSending=true`를 설정하며 현재 트리거의 나머지 효과를 즉시 종료하지 않습니다. 실제 전송 취소는 `start` 결과를 확인하는 호출부에서 이루어집니다. | `triggers.ts:1401-1404`; `index.svelte.ts:888-897` |
| `v2Wait` | case의 저수준 권한 검사는 없습니다. 숫자로 변환한 값에 1000을 곱해 `sleep`하므로 입력 단위는 초입니다. 별도의 범위 검사는 하지 않습니다. | `triggers.ts:2387-2391` |
| `v2UpdateGUI`, `v2UpdateChatAt` | case의 저수준 권한 검사는 없습니다. 각각 GUI 갱신 카운터 또는 지정 메시지의 갱신 카운터를 늘립니다. 새 AI 응답을 생성하는 효과가 아닙니다. | `triggers.ts:2376-2386` |

위 설명은 기준 소스의 case·호출부를 확인한 결과입니다. 외부 모델·이미지 서비스와 모든 V2 효과를 실제 실행한 검증은 아닙니다.
