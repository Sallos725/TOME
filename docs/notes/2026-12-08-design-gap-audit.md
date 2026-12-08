# TOME v0.1 설계 갭 감사 (2026-12-08)

> 대상: `docs/ARCHITECTURE.md` v0.1 Draft
> 대조 근거:
> - afterglow `arapaima` 워크트리의 `bot/build_risu.sh`. 줄 번호는 이 파일 기준입니다. 서브에이전트가 python 부분을 떼어 실제로 실행해 확인했고, :60-232는 직접 읽어 교차 확인했습니다.
> - 설치된 `risuai-bot-maker` 레퍼런스(`lorebook.md`, `regex.md`, `module.md`, `html-css.md`, `cbs-changelog.md`, `update-notes-2026-12.md`)
> - `risuai-modules/SKILL.md`
>
> 태그:
> - **[확인]** 소스나 실행으로 확인함
> - **[미확인]** 근거를 아직 확보하지 못함. 기억으로 채우지 말 것

---

## A. 스펙이 RisuAI 레퍼런스와 모순되는 것

| # | 항목 | 내용 | 근거 |
|---|------|------|------|
| A1 | `KEY-001` 규칙 | 스펙은 "키도 `@@activate`/`@@force`도 없으면 에러"라고 했습니다. 그런데 실제로는 **키가 비어 있고 alwaysActive도 꺼진 항목은 데코레이터와 상관없이 아예 검사되지 않습니다.** 그래서 `@@activate`가 있어도 발동하지 않습니다. 규칙을 "빈 키 + 비상시 + `@@activate` 있음 → 에러(죽은 데코레이터)"로 고쳐야 합니다. | `lorebook.md` 데코레이터 작성 규칙 [확인] |
| A2 | `@@force` | 데코레이터 목록에 없습니다. 실존 여부를 확인하기 전까지 스펙에서 빼야 합니다. | `references/` 전체 grep 결과 0건 [미확인] |
| A3 | `BUDGET-001` 토큰 계산 | v2026.6.215 이후 로어북 토큰 한도는 **CBS를 계산한 뒤의 결과**로 셉니다. `{{#when}}`으로 비는 항목은 0에 가깝습니다. 원문 길이로 세면 afterglow 같은 토글 래핑 봇은 예산이 과대 추정됩니다. 따라서 예산은 토글 상태 시나리오별로 내야 합니다. | `cbs-changelog.md` #1490 [확인] |
| A4 | 정규식 타입 | 스펙에는 4종만 있는데 `edittrans`와 `disabled`도 있습니다. | `regex.md`, modules §5.2 [확인] |
| A5 | 정규식 실행 순서 | 실제 순서는 프리셋 → 캐릭터 → 모듈이고, `<order N>`이 하나라도 있으면 큰 순서로 재정렬합니다. OUT 결과는 CBS로 다시 파싱하지만, OUT 안의 `setvar`는 실행되지 않습니다. 시뮬레이터가 이걸 따라야 합니다. | `regex.md` [확인] |

## B. 스키마로 표현할 수 없는 afterglow 빌드 동작

`bot.yaml` 예시에 이게 빠졌다는 수준이 아니라, **현재 스키마 개념으로는 아예 적을 수 없는 것**들입니다.

| # | 동작 | 위치 |
|---|------|------|
| B1 | **한 파일, 여러 폴더**: `System_and_Events.md` 하나에서 `[SYS-` 블록은 02 시스템 폴더, `EVT-` 블록은 07 이벤트 폴더로 갑니다. `World_Lore.md`도 `[WLD\|DEEP]` 블록은 03, `[FAC\|LOC]` 블록은 04로 갑니다. 스펙의 `source: 파일 → 폴더 1개` 모델로는 표현이 안 됩니다. | :143-170, :204-208 |
| B2 | **종류별 강제값**: EVT는 `alwaysActive=true`가 고정이고 keys를 무시합니다. SYS는 keys를 무시합니다. NPC는 `alwaysActive=false`가 고정입니다. 메타 주석에 무엇을 적든 덮어씁니다. | :149, :195, :207 |
| B3 | **종류별 기본 order**: SYS 850, WLD 800, FAC 680, NPC 780, EVT 500, 커스텀 슬롯 100 | 같은 구간 |
| B4 | **제목 가공**: `[SYS-01] ` 같은 접두어를 떼고, EVT에는 `[이벤트] `를 덧붙입니다. | :146, :205 |
| B5 | **파일 통째로 엔트리 1개**: `NPC_List.md`는 주석 줄만 지우고 order 800, alwaysActive true로 하드코딩해서 넣습니다. | :173-176 |
| B6 | **토글 래핑은 빌드 단계의 변환입니다**: `toggle=T`를 `{{#when::T::tis::0}}…{{/when}}`로 감쌉니다. 지하 NPC는 `faction`으로 한 겹 더 감싸는데, **toggle이 있을 때만** 감쌉니다. 지하 여부는 부모 폴더 이름(`underground`)으로 판단합니다. 스펙의 `wrapCondition` 의미와 다릅니다. | :187-191 |
| B7 | **메타 키 이원화**: World_Lore는 `keys:`, NPC는 `Trigger Keys:`를 씁니다. 키 이름은 소문자로 바꾸고, 구분자로 `:`와 `=`를 모두 받습니다. | :53-56 |
| B8 | **지하 NPC 재배치**: 지하 NPC는 버퍼에 모았다가 05 폴더 뒤 06 폴더에 넣습니다. NPC 정렬은 경로가 아니라 **파일명 기준**입니다. | :177-199 |
| B9 | **소스 파일이 없는 산출물**: customScripts 3개와 creator_notes HTML, 커스텀 슬롯 이름, tags 같은 카드 메타가 스크립트 안에 하드코딩돼 있습니다. 스펙이 가리키는 `bot/scripts.yaml`과 `bot/Creator_Notes.html`은 **실제로 존재하지 않습니다.** | :133, :243-306 |
| B10 | **CSS 압축**: `Style.css`를 주석 제거, 공백 축약 등을 거쳐 `<style>…</style>` 한 줄로 만들어 `backgroundHTML`에 넣습니다. | :233-241 |
| B11 | **퍼메 전처리**: 맨 앞의 `※※`를 떼고, 파일명 순서대로 정렬합니다. `06.md`처럼 빈 퍼메도 alternate greeting에 들어갑니다. | :217-224 |
| B12 | **조용한 누락**: 정규식에 안 맞는 블록과 알 수 없는 접두어는 경고 없이 빠집니다. `order` 값이 숫자가 아니면 크래시가 납니다. TOME에서는 이걸 진단으로 올려야 합니다. | :40, :143-208 |
| B13 | **필수 섹션 별칭**: AGENTS.md는 섹션 8개를 요구합니다. `Unique Ability & Hard Limits`와 `Capability & Practical Limits` 중 하나만 있으면 되고, 실제로 NPC 01과 16이 후자를 씁니다. 스펙의 `requiredNpcSections`는 7개 고정 목록이라 OR 조건을 표현할 수 없습니다. | afterglow `AGENTS.md:97-105` |

## C. 정의되지 않은 기반

| # | 항목 | 왜 중요한가 |
|---|------|-------------|
| C1 | **IR 타입** | 어댑터, 린터, 시뮬레이터, 컴파일러가 전부 기대는데, 필드 정의가 하나도 없습니다. |
| C2 | **린트와 시뮬레이션이 보는 대상** | 원문 본문을 볼지, 토글 래핑 등을 거쳐 실제로 내보내는 content를 볼지 정해야 합니다. 예를 들어 CBS-001은 래핑 뒤 결과도 검사해야 하고, SSOT 검사는 원문 기준입니다. 이 구분 없이는 진단 위치(file:line)를 낼 수 없습니다. |
| C3 | **산출물 모양이 두 가지** | 아래 표처럼 V3 카드 엔트리와 Risu 내부 엔트리는 필드가 다릅니다. IR → 에미터 2개로 분리해야 합니다. |
| C4 | **"구조적 동등성"의 정의** | M1 완료 기준인데, 무엇을 정규화하고 비교할지 정의가 없습니다(날짜, 키 순서, JSON 포맷 등). `.sh`와 `.ps1`도 바이트 단위로는 같지 않습니다. PS 5.1의 `<` 이스케이프 여부는 [미확인]입니다. |
| C5 | **결정적 빌드와 날짜** | `creation_date`와 `modification_date`가 `time.time()`입니다. 고정값(`SOURCE_DATE_EPOCH` 또는 git 커밋 시각)으로 정하는 정책이 필요합니다. |
| C6 | **진단 모델** | 소스 위치, 규칙별 심각도 오버라이드와 끄기, 억제 주석, 기계가 읽는 출력(`--json`) 형식이 정의돼 있지 않습니다. 에이전트가 쓰는 피드백 루프의 핵심입니다. |
| C7 | **CBS 시뮬레이터 범위** | CBS 전체를 해석하는 건 사실상 Risu 포크입니다. 이건 AGENTS.md 가드레일 4번과 충돌합니다. 지원하는 부분집합(`#when` 변형, `getvar`, `tis`, `roll` 등)과 "모르는 태그는 불투명하게 처리"하는 정책이 필요합니다. EVT는 `{{roll::500}}` 기반이라 확률을 표시하거나 시드를 고정해야 합니다. |
| C8 | **Studio 역방향 쓰기 범위** | AGENTS.md 가드레일 1번이 미래 기능으로 언급합니다. v0.1에서는 비목표로 명시해 두는 게 좋겠습니다. |

산출물 두 가지의 필드 차이 (C3):

| 산출물 | 필드 |
|--------|------|
| V3 카드 `character_book.entries` | `keys[]`, `insertion_order`, `constant`, `name`과 `comment`, `extensions.risu_*`, `mode`, `folder` |
| Risu 내부 `loreBook` (`lorebook_export.json`, `.risum`) | `key`(CSV), `insertorder`, `alwaysActive`, `extentions`(**철자 그대로**), `bookVersion`, `folder`. 폴더 엔트리에는 extentions와 folder가 없습니다. |

## D. 모델링되지 않은 RisuAI 기능

afterglow는 지금 이 기능들을 쓰지 않지만, 범용 도구라면 필요한 것들입니다.

- **카드 필드**
  - `defaultVariables`: 형식이 `name=value`이고, 콜론으로 쓰면 통째로 무시됩니다 [확인]
  - `triggerscript`: Lua와 V2
  - `system_prompt`, `post_history_instructions`(글로벌노트), `personality`, `scenario`, `additionalText`
  - `additionalAssets`와 emotion 에셋
- **로어북 엔트리**
  - `selective`와 `secondkey`, `useRegex`(키 형식 `/패턴/플래그`, 쉼표 불가)
  - 대소문자 구분, `activationPercent`
- **데코레이터**: `@@depth`, `@@position`, `@@role`, `@@priority`, `@@probability`, `@@inject_*` 등. Frontmatter의 타입 필드로 올릴지, 본문에 두고 파싱만 할지 정해야 합니다. afterglow는 17개 블록이 `@@depth 0`을 쓰고 있습니다.
- **로어북 전역 설정**: 검색 깊이, 최대 토큰, 재귀 검색, 단어 단위 매칭
- **정규식 필드**: `flag`(단수), `ableFlag`, 특수 플래그(`<order N>`, `<cbs>`, `<move_top>` 등)
- **모듈**
  - `namespace`: 가져오기 후에도 유지되는 유일한 식별자입니다. `id`는 가져올 때마다 새로 발급됩니다.
  - `customModuleToggle`, `lowLevelAccess`, `hideIcon`, `backgroundEmbedding`
  - assets: 정확한 이름으로만 찾고, 유사 이름 매칭은 없습니다.
  - `kind: module`일 때의 스키마가 사실상 비어 있습니다.
- **토글 문법**: `key=Label[=type=options]`, 타입은 `select`, `text`, `textarea`, `group`, `groupEnd`, `divider`, `caption`. 참조 형태는 `{{getglobalvar::toggle_X}}`, `tis`, 채팅별 로컬 토글 우선. TOG-001과 TOG-002가 이 형태를 전부 인식해야 합니다. 작성 전에 `cbs-quick-ref.md`의 `#when` 절을 정독해야 합니다.
- **Live Lab CSS 재현**
  - 모든 선택자 앞에 `.chattext `가 붙습니다.
  - 클래스에는 `x-risu-` 접두사가 붙습니다.
  - `:root`, `html`, `body`는 동작하지 않습니다.
  - CSS 문법 오류가 있으면 해당 `<style>` 블록 전체가 버려집니다.
  - `<script>`와 이벤트 속성은 제거됩니다.
  - 근거: `html-css.md` [확인]

## E. 근거를 아직 확보하지 못한 것 [미확인]

| # | 항목 | 필요한 근거 |
|---|------|-------------|
| E1 | `.charx` 컨테이너 레이아웃(ZIP 내부 경로, `card.json`, 에셋 경로 규칙) | RisuAI 내보내기와 가져오기 코드. 설치된 스킬에는 없습니다. |
| E2 | `.risum` 바이너리 포맷 | `risuai-modules/SKILL.md`의 소제목이 §1에서 §4로 건너뛰고, 패키징 절이 없습니다. |
| E3 | 폴더 키 형식 | 모듈 스킬은 `'folder:' + uuid`라고 하는데, afterglow는 `\uf000folder:…`를 내보냅니다. V3 카드를 가져올 때 RisuAI가 어느 쪽을 기대하는지, V3 엔트리에서 `mode`와 `folder`가 최상위에 있어도 되는지 확인해야 합니다. |
| E3a | ↳ **샘플 대조 결과** (`~/data/RisuAI/inProgress/afterglow/ref/`) | 아래 "E 보강"을 보세요. SGU 샘플과 afterglow 빌드가 같은 `\uf000folder:` 형식을 쓰지만, SGU 파일은 Risu 호환 근거가 아닙니다. **[확인]** 사용자가 afterglow 빌드 결과를 Risu에 가져와 폴더 7개가 정상 표시되는 것을 확인했습니다(2026-12-08). |
| E4 | `@@force` 실존 여부 | A2와 같습니다. |
| E5 | 토큰 추정에 쓸 토크나이저 | 모델마다 다릅니다. 근사치 정책(예: tiktoken 계열 + 한국어 보정)을 명시해야 합니다. |

## F. 수용 기준과 운영

- afterglow 워크트리가 4개(arapaima, bichir, burbot, mooneye)라서, 소스 형식을 마이그레이션하면 브랜치 병합 비용이 생깁니다.
- 동등성 검증은 afterglow 콘텐츠를 TOME 저장소에 복사하지 않고, **afterglow 워크트리를 대상으로 실행하는 diff 절차**로 정의합니다. TOME의 `fixtures/`는 합성 데이터만 둡니다.
- afterglow 문서와 실제 동작도 서로 다릅니다.
  - AGENTS.md:32는 Toggles.md에 defaultVariables가 있다고 하지만 실제로는 없습니다.
  - AGENTS.md:41은 지하 NPC를 "faction=1"로 감싼다고 하지만 실제 래핑은 `tis::0`입니다.
  - 동등성 기준은 문서가 아니라 `.sh` 출력으로 잡습니다.

---

## E 보강: 참조 샘플 분석 (2026-12-08)

샘플은 2개입니다. **둘 다 `extensions.sgu`가 붙은 SGU(다른 봇 제작툴)의 프로젝트 파일**입니다. 사용자 확인 결과 **RisuAI는 SGU 프로젝트 파일을 불러오지 못합니다.**

따라서 아래 관찰은 "RisuAI 호환 근거"가 아니라 **"다른 툴이 RisuAI 형식을 어떻게 흉내 내는지"에 대한 참고 자료**로만 씁니다.

RisuAI 호환의 실제 근거는 두 가지입니다.
1. 사용자가 실제로 Risu에 가져오는 afterglow `build_risu.sh` 출력
2. RisuAI 앱이 직접 내보낸 파일 (아직 확보하지 못함)

| 샘플 | 내용 |
|------|------|
| `Archedia/Archedia.charx` | 844MB, 파일 1397개 |
| `잔향도시 오버랩_export.json` | afterglow의 **이전 SGU 시절 버전**. 엔트리 50개, 폴더 7개인데 지금 빌드와 폴더 구성이 다릅니다. |

### `.charx` 컨테이너 [확인: 샘플 1개]

ZIP 루트 구성:

| 경로 | 내용 |
|------|------|
| `card.json` | CCv3 카드 |
| `module.risum` | 임베디드 모듈 |
| `assets/icon/image/main.png` | 아이콘 |
| `assets/other/image/*.png` | 추가 에셋 1394개 |

- `data.assets[]` 항목은 `{type, uri, name, ext}` 형태입니다.
  - `type`: `icon` 또는 `x-risu-asset`
  - `uri`: `embeded://assets/...` (**철자 그대로**)
  - `name`: 확장자를 뺀 이름. 확장자는 `ext`에 따로 둡니다.
  - 에셋이 없는 기본 아이콘은 `uri: "ccdefault:"`입니다.
- Archedia의 `card.json`에는 `extensions.risuai.customScripts`와 `triggerscript` 키가 **없습니다**. 정규식과 트리거는 `module.risum` 쪽에 들어가는 것으로 보입니다. 다만 디코딩하지 못해서 [미확인]입니다.
- 결론: `.charx` 컴파일러에는 `.risum` 인코더가 선행 조건입니다.

### `.risum` 바이너리 [프레이밍 확인, 페이로드 인코딩은 부분 확인]

```
u8  0x6F        매직(111)
u8  0x00        버전
u32 LE          본문 길이 (샘플: 103447)
[...]           본문: JSON을 바이트 치환으로 인코딩
(u8 0x01, u32 LE, [...])*   에셋 블록 (샘플에는 없음)
u8  0x00        끝
```

- 파일 크기가 정확히 맞습니다: 1 + 1 + 4 + 103447 + 1 = 103454.
- 본문은 1:1 바이트 치환입니다. `"module"`과 `"name"` 위치를 평문으로 대입하면 `m=0x2d`, `e=0x05`, `"=0x20`, `{=0xE6`, `\n=0x6E`, 공백=`0x61`로 일관되게 맞습니다. 즉 들여쓰기된 JSON입니다.
- **전체 치환표는 RisuAI 소스(rpack)에서 가져와야 합니다.** 추측으로 채우면 안 됩니다.

### V3 로어북 엔트리 [확인: 샘플 2개 + afterglow 빌드]

- 폴더 엔트리 모양: `keys: ["\uf000folder:<id>"]`, `mode: "folder"`, `content: ""`
- 자식 엔트리는 최상위 `folder: "\uf000folder:<id>"`로 부모를 가리킵니다.
- afterglow 빌드 방식(`\uf000folder:` 접두사, 최상위 `mode`/`folder`)과 SGU가 같은 모양을 씁니다. 다만 이것만으로 Risu 호환이 증명되지는 않습니다(위 주의 참고).
- 모듈 스킬의 `'folder:' + uuid`는 **Risu 내부 저장 형식**으로 보이고, 교환 포맷과는 별개입니다.
- 샘플별 차이:
  - SGU 샘플의 폴더 id는 `lore_<랜덤>` 형태이고, afterglow는 결정적 이름(`afterglow-npcs-0005`)을 씁니다. 결정적인 쪽이 TOME에 맞습니다.
  - 오버랩 SGU 샘플에는 `secondary_keys: []`가 있고, afterglow 빌드에는 없습니다. selective를 쓸 때는 필요합니다.
- 카드 단위 로어북 설정 위치는 두 곳입니다.
  - `extensions.risuai.loreSettings`: `{tokenBudget, scanDepth, recursiveScanning, fullWordMatching}`
  - `character_book.extensions.risu_fullWordMatching`
- `extensions.risuai`에는 스펙에 없던 필드가 다수 있습니다: `onboarding{...}`, `lowLevelAccess`, `largePortrait`, `hideChatIcon`, `escapeOutput`, `translatorNote`, `bias`, `sdData`, `vits`, `prebuiltAsset*` 등. TOME은 **모르는 필드를 보존하는 통과(passthrough) 슬롯**을 가져야 합니다.
