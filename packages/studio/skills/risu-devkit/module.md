# 문법가이드 모듈

> 기준은 Risuai `main` 커밋 `7b2e80b`입니다. 이 문서는 JSON 참고 자료의 후보 내용을 `src/ts/process/modules.ts`, `parser.svelte.ts`, `cbs.ts`와 대조한 **소스 확인** 결과입니다. JSON 자체나 SGU의 내보내기 동작을 Risu의 보장으로 옮기지 않습니다.

## 모듈이란?

캐릭터·채팅에 켜서 덧붙이는 기능 묶음입니다. 여러 캐릭터에 공통으로 쓸 상태창·로어북·게임 규칙에 활용합니다. 모듈을 켜는 동작과 캐릭터에 내용을 복사하는 `applyModule`은 다릅니다.

| 필드 | 내용·근거 |
|------|-----------|
| `name`, `description`, `id` | 목록 이름·설명·ID입니다. 가져오면 `id`는 새 UUID로 발급됩니다. |
| `lorebook`, `regex`, `trigger` | 로어북·정규식·트리거 배열입니다. 캐릭터와 같은 요소 형식을 사용합니다. |
| `assets` | `[이름, 저장경로, 확장자]` 배열입니다. 이름은 파일 경로와 구분합니다. |
| `backgroundEmbedding` | 백그라운드 HTML/Markdown입니다. `moduleUpdate`가 모으고 `BackgroundDom.svelte`가 캐릭터 배경과 함께 `ParseMarkdown(..., 'back')`으로 표시합니다. |
| `customModuleToggle` | 토글 정의입니다. [CBS_CHANGELOG.md의 토글 절](cbs-changelog.md#토글-20266100-캐릭터-커스텀-토글)에 정의 문법이 있습니다. |
| `lowLevelAccess` | 모듈 트리거의 저수준 함수 권한입니다. `getModuleTriggers`가 각 트리거에 복사합니다. 가져올 때 사용자 확인 대상입니다. |
| `hideIcon` | 켜진 모듈 중 하나라도 true이면 채팅 아이콘을 숨기는 값에 반영합니다. |
| `namespace` | 공유 후에도 사용할 제작자 지정 식별자입니다. 가져올 때 바뀌는 ID와 달리 유지됩니다. 서로 다른 모듈이 같은 namespace를 쓰지 않도록 정합니다. |

소스의 `cjs`처럼 선언만 있고 사용 경로를 확인하지 못한 필드는 제작용 가이드에 추가하지 않습니다. MCP·플러그인·NAI 설명도 이 문서 범위에서 제외합니다.

## 모듈 활성화 방식

`getModules`는 아래 목록을 합치고 ID로 중복을 제거합니다. 프리셋 통합 등에서는 namespace도 찾습니다(`getModuleByIds`).

| 범위 | 저장 위치·사용법 |
|------|-----------------|
| 전역 | `db.enabledModules`입니다. 모듈 설정의 전역 활성화를 사용합니다. |
| 채팅별 | `currentChat.modules`입니다. 현재 채팅에 켭니다. |
| 캐릭터별 | `character.modules`입니다. 해당 캐릭터에 켭니다. |
| 페르소나 | 연결된 페르소나의 `embeddedModule`입니다. |
| 프리셋 모듈 통합 | `db.moduleIntergration`(소스 철자 그대로)에 ID/namespace를 쉼표로 구분합니다. |

`{{moduleenabled::mymodule}}`은 활성 모듈 중 namespace가 `mymodule`인 것이 있으면 `1`, 아니면 `0`입니다(`cbs.ts`). 활성 여부 조회에 재발급될 ID 대신 namespace를 사용합니다.

## 모듈 에셋 이름

| 규칙 | 설명 |
|------|------|
| 정확한 이름 | 대소문자만 무시합니다. 이름이 `bg.png`라면 `{{raw::bg.png}}`로 참조합니다. 확장자를 빼도 된다고 가정하지 않습니다. |
| 비슷한 이름 찾기 | `getClosestMatch`는 캐릭터의 `additionalAssets`만 검사합니다. 모듈 에셋 이름을 비슷하게 써도 찾아준다고 기대하지 않습니다. |
| 동명·동확장자 | 내부 `getAssetSrc`는 같은 키·같은 확장자의 경로들을 묶습니다. 메시지 기준 선택이므로 매번 호출할 때 무작위로 바뀌는 규칙이 아닙니다. |
| 목록 CBS | `{{assetlist}}`는 현재 캐릭터의 에셋 목록입니다. 모듈은 `{{moduleassetlist::네임스페이스}}`로 읽습니다. |

근거는 `parser.svelte.ts`의 `getAssetSrc`, `resetAssetsCache`, `parseAdditionalAssets`, `getClosestMatch`와 `cbs.ts`의 두 목록 태그입니다. 정확한 참조 예시는 일반 표시 경로 기준이며 동적 에셋 재작성 기능과 구분합니다.

## 트리거·정규식·배경과 결합

| 대상 | 규칙 |
|------|------|
| 트리거 | 캐릭터 트리거 뒤에 활성 모듈 트리거를 붙입니다(`triggers.ts`). 모듈의 `lowLevelAccess` 값이 적용되며 Lua edit 리스너의 권한 제한은 그대로입니다. |
| 정규식 | 프리셋 → 캐릭터 → 모듈 순으로 모읍니다. `<order N>`이 있으면 재정렬합니다(`scripts.ts`). |
| 배경 | 활성 모듈 배경을 모아 표시합니다. 마지막 배경 모듈을 끌 때 합친 값이 빈 문자열이면 store를 갱신하지 않는 구현이므로 즉시 지워진다고 보장하지 않습니다(`moduleUpdate`). |
| 적용/복사 | `applyModule`은 로어북·정규식·트리거를 캐릭터에 복사합니다. 에셋 복사나 모듈 활성화와 동일한 동작으로 안내하지 않습니다. |

실제 모듈 가져오기·배경 렌더링 전체 검증은 하지 않았습니다. 각 경로는 소스로 확인했습니다.

## v1.2 추가: 모듈 파일로 내보내기·가져오기

현재 exportModule은 모듈을 캐릭터로 변환해 v3 charx로 저장합니다. 웹 기본 파일명은 `<이름>.module.charx`이며 Tauri는 저장 대화상자의 선택 경로를 사용합니다. 이전 exportModuleLegacy는 `<이름>.risum`을 저장합니다. 확장자만 바꾸지 않습니다.
가져오기에서 charx는 캐릭터 importer를 거쳐 모듈로 변환하고, risum은 readModule로 읽습니다. readModule은 id를 새로 발급하고 mcp를 제거하며 lowLevelAccess 승인을 별도로 처리합니다.
파일 내부 경로·RPack 구조·Python 풀기/묶기·재가져오기 점검은 [파일 형식](file-formats.md), 필드 구조는 [JSON 구조](schemas.md)를 확인합니다.
