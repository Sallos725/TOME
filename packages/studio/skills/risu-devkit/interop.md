# 계층 간 상호작용과 디버깅

CBS는 텍스트 안 매크로, Lua·V2 트리거는 시점별 로직, 정규식은 텍스트 변환, 플러그인은 앱 전체 확장입니다. 이 문서는 공유 상태와 연결 지점만 정리합니다. 개별 문법·권한은 [Lua](lua.md), [트리거](triggers.md), [정규식](regex.md), [플러그인](plugin-api.md)을 읽습니다.

## 변수 공유

| 접근 경로 | 같은 변수의 위치·규칙 |
|---|---|
| CBS getvar/setvar, Lua getChatVar/setChatVar, V1/V2 변수 처리 | 현재 채팅의 `chat.scriptstate['$'+key]`를 공유합니다. |
| getChatVar | 저장값이 undefined/null이면 캐릭터 defaultVariables → DB templateDefaultVariables → 문자열 `'null'` 순서입니다. 저장값이 있으면 toString() 결과입니다. |
| 기본변수 | 줄별 `key=value` 형식입니다. 콜론 형식으로 바꾸지 않습니다. |
| Lua getState/setState | 키에 `__`를 붙여 JSON을 저장·읽습니다. 실제 저장 키는 `$__` 접두사입니다. JSON 문자열과 일반 문자열 변수를 구분합니다. |
| 플러그인 | getChatFromIndex 결과의 scriptstate를 수정한 뒤 setChatToIndex로 저장할 수 있습니다. dbWrite 거절 시 쓰기를 생략합니다. |
| 전역 변수 | db.globalChatVariables와 채팅별 GLGlobalVariables를 구분합니다. getGlobalChatVar는 로컬 값이 truthy이고 `'null'`이 아니면 이를 우선합니다. |

공식 접근 함수의 값은 문자열입니다. 저장 타입 자체는 string/number/boolean을 허용하므로 전체 DB JSON의 모든 값이 문자열이라고 단정하지 않습니다. 빈 문자열·'null'·값 없음은 같은 의미로 취급하지 않습니다. 표시 단계의 임시 상태와 영구 쓰기의 차이는 기존 트리거·Lua 문서를 따릅니다.

[src/ts/parser/chatVar.svelte.ts:6](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/parser/chatVar.svelte.ts#L6) · [src/ts/parser/chatVar.svelte.ts:58](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/parser/chatVar.svelte.ts#L58) · [src/ts/process/scriptings.ts:1399](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/scriptings.ts#L1399)

## 텍스트 하나의 처리 순서

`processScriptFull`의 실제 순서입니다. display 트리거는 editdisplay 경로에만 추가됩니다.

| 순서 | 단계 |
|---|---|
| 1 | runLuaEditTrigger로 해당 edit 모드 Lua 리스너를 실행합니다. |
| 2 | editdisplay이면 display 트리거를 실행하고 displayData 결과를 받습니다. |
| 3 | pluginV2[mode] 레지스트리의 텍스트 핸들러를 순서대로 실행합니다. 이름은 레거시지만 v3 addRisuScriptHandler도 연결됩니다. |
| 4 | CBS risuChatParser를 실행합니다. |
| 5 | 프리셋 → 캐릭터 → 활성 모듈의 정규식을 모아 실행합니다. order 메타가 있으면 재정렬합니다. 치환 후 CBS를 다시 평가하는 경로도 있습니다. |
| 6 | 표시 경로에서는 결과를 Markdown 렌더링·DOMPurify로 처리합니다. 모든 내부 호출이 표시 단계까지 가는 것은 아닙니다. |

[src/ts/process/scripts.ts:99](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/scripts.ts#L99) · [src/ts/parser/parser.svelte.ts:759](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/parser/parser.svelte.ts#L759)

## 사용자 전송부터 출력까지

아래는 일반 텍스트 전송의 연결 지점입니다. 스트리밍·재생성·그룹·오류 분기는 원본 함수에 별도 경로가 있습니다. 하나의 전역 순서로 모든 분기를 단정하지 않습니다.

| 구간 | 연결 지점·중요한 상태 |
|---|---|
| 입력 UI | input 트리거 → editinput 처리 → 새 사용자 메시지 추가입니다. input 트리거는 아직 새 메시지가 없는 채팅을 봅니다. |
| sendChat 준비 | 저장 메시지를 runVar:true로 평가하고 본문을 갱신합니다. 메시지 안 setvar가 여기서 실행되어 제거됩니다. |
| 프롬프트 | 로어·템플릿·메시지 조합, start 트리거와 editprocess 처리 등이 수행됩니다. start는 매 전송 실행하며 취소 결과를 처리합니다. |
| 최종 요청 | editRequest Lua 뒤 request.ts의 beforeRequest replacer → request 트리거 → requestChatDataMain 경로입니다. 이후 HTTP 요청 본문 interceptor 등의 적용은 모델·라우트에서 확인합니다. |
| 출력 | 응답 변환·editoutput 처리 후 저장합니다. 스트리밍은 출력 처리 횟수가 달라질 수 있습니다. |
| 출력 확정 | runCurrentChatFunction의 runVar 평가 뒤 output 트리거를 실행합니다. 이후 저장·리스너와 재전송 분기가 이어집니다. |
| 표시 | editDisplay Lua → display 트리거 → 플러그인 display 핸들러 → CBS → editdisplay 정규식 → Markdown·정제 경로입니다. 재표시 시 반복될 수 있습니다. |

setvar 실행 여부는 문서 위치가 아니라 runVar 옵션과 저장 메시지 처리 경로로 판단합니다. 로어북·첫 인사·정규식 OUT에 넣으면 같은 방식으로 영구 실행된다고 기대하지 않습니다. `parseRisuChat({runVar:true})`처럼 플러그인이 명시적으로 옵션을 켜는 경로도 있으므로 "어떤 API에서도 오직 자동 전송 두 번뿐"이라고 일반화하지 않습니다.
onStart의 이름을 초기 1회 실행으로 해석하지 않습니다. 재생성·재전송 때 부작용이 반복되지 않도록 상태를 확인합니다. 세부 예시는 기존 문서에서 읽습니다.

[src/lib/ChatScreens/DefaultChatScreen.svelte:190](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/lib/ChatScreens/DefaultChatScreen.svelte#L190) · [src/ts/process/index.svelte.ts:144](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/index.svelte.ts#L144) · [src/ts/process/index.svelte.ts:888](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/index.svelte.ts#L888) · [src/ts/process/index.svelte.ts:1763](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/index.svelte.ts#L1763)

## 계층별 디버깅

| 계층 | 확인 방법·주의 |
|---|---|
| CBS | getvar로 상태를 표시하고 실제 runVar/표시/프롬프트 경로를 구분합니다. 미지원 태그를 새 API처럼 설명하지 않습니다. 간편/전체 CBS 참조를 확인합니다. |
| Lua | log는 JSON으로 직렬화한 값을 logMain에서 JSON.parse한 뒤 console.log합니다. 개발자 콘솔을 확인합니다. 로드 시 Running Lua code 로그가 있으며 콜백 실행 예외를 console.error로 처리하고 계속 진행하는 경로가 있습니다. 모든 Lua 오류가 항상 같은 방식이라고 일반화하지 않습니다. |
| V2 트리거 | v2ConsoleLog로 실행 위치와 상태를 확인합니다. 블록·indent와 권한은 기존 트리거 문서를 읽습니다. |
| 정규식 | mode, flag 단수 필드, CBS 재평가 여부, 캐시와 order를 확인합니다. 같은 텍스트가 여러 경로에서 다시 처리될 수 있습니다. |
| 플러그인 | iframe 콘솔, RPC 오류, null/false 권한 거절을 확인합니다. fetchLogs는 별도 권한과 민감 본문을 다룹니다. 개발 시 Import plugin with hot reload를 사용하고 재로드 시 메모리 상태·정리를 확인합니다. |

[src/ts/process/scriptings.ts:1103](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/scriptings.ts#L1103) · [src/ts/plugins/apiV3/developMode.ts:1](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/plugins/apiV3/developMode.ts#L1)

교차 계층에서 전체 DB를 디버그 로그로 남기지 않습니다. 데이터 필드명은 [JSON 구조](schemas.md), 모듈 공유는 [모듈](module.md), 세부 문법은 기존 참조를 사용합니다.

요청 연결 순서 근거: [src/ts/process/request/request.ts:239](https://github.com/kwaroran/Risuai/blob/7b2e80bdfd534dcf7a4eabc1f0907a552a448ac4/src/ts/process/request/request.ts#L239)
