# TOME Architecture & Specification (v0.2 Draft)

이 문서는 **TOME (Typed Ontology & Markdown Engine)**의 다음 내용을 정의합니다.

- 아키텍처
- 프로젝트 매니페스트(`bot.yaml`)와 선언형 소스 규칙
- 정규화 IR
- 에미터
- 검증 규칙과 시뮬레이터 범위
- 마일스톤

> **v0.1 → v0.2 변경 근거**: [`docs/notes/2026-12-08-design-gap-audit.md`](./notes/2026-12-08-design-gap-audit.md)
> afterglow `build_risu.sh` 실측, RisuAI 레퍼런스 스킬 대조, 참조 샘플 분석 결과를 담고 있습니다.
>
> 표기 규칙:
> - **[결정]** 사용자가 정했습니다.
> - **[제안]** 작성자가 정했고, 사용자 검토를 기다립니다.
> - **[미확인]** 근거를 확보해야 합니다.

The [M1 implementation contract](./M1-CONTRACT.md) specifies workspace inputs, command outcomes and acceptance cases. Its design choices are proposals for review.

---

## 0. 목적과 범위

### 0.1 목적

Git에 있는 Markdown·YAML·CSS 소스를 RisuAI 산출물(V3 카드 `.json`, 로어북·정규식 export, `.risum`, `.charx`)로 컴파일합니다. 그 과정에서 다음을 제공합니다.

- 사람과 AI 에이전트가 같은 피드백 루프(`tome check`)를 쓸 수 있는 정적 검증
- 시뮬레이션
- 시각화

### 0.2 목표

1. afterglow의 기존 빌드 결과를 **원본 소스 수정 없이** 재현합니다. 구조적 동등성 기준은 §9.3을 보세요.
2. 새 봇은 frontmatter만으로 같은 기능을 씁니다. 레거시 형식과 신규 형식이 **하나의 규칙 엔진**을 공유합니다.
3. 모든 필드 값은 **출처를 추적**할 수 있어야 합니다(`tome explain`).
4. 진단은 사람과 기계가 모두 읽을 수 있어야 합니다. 그래서 `file:line`과 `--json` 출력을 함께 제공합니다.

### 0.3 비목표 (v0.2)

- **Studio의 역방향 쓰기**: 초기 v0.2 초안에서는 보류했으나, [ADR-0006](./adr/0006-studio-authoring-ide-and-minimal-diff-writeback.md)을 통해 `AGENTS.md` 가드레일 #1(최소 diff, 서식·형제 블록 보존, 경로 격리)을 만족하는 최소 diff 역기록을 정식 채택했습니다.
- **LLM 호출과 채팅 실행.** TOME은 채팅 클라이언트가 아닙니다.
- **CBS 전체 해석과 Lua·V2 트리거 실행.** 지원하는 부분집합은 §7.2에 있습니다.
- **프리셋(프롬프트 템플릿) 정규식과 프리셋 토글 시뮬레이션.** 선택 입력으로 받을 수 있는 확장 지점만 둡니다.

### 0.4 안티목표

다음 중 하나라도 해당하면, 기술적으로 동작해도 실패로 봅니다.

- 형식이 안 맞는 소스 블록이 **조용히 누락**되는 것. 레거시 스크립트의 버그를 TOME이 재현하면 안 됩니다.
- 규칙 언어가 범용 프로그래밍 언어처럼 커지는 것. §2.4의 울타리를 넘는 기능은 추가하지 않습니다.
- 같은 커밋에서 빌드할 때마다 산출물이 달라지는 것.
- TOME이 봇 콘텐츠를 자체 저장소에 보관하는 것.

---

## 1. System Architecture

```mermaid
flowchart LR
    subgraph Target["Target Bot Workspace (Git Repo / Orca Worktree)"]
        M["bot.yaml"]
        SRC["Markdown / YAML / CSS / Toggles"]
        A["assets/"]
    end

    subgraph Core["@tome/core (Pure TypeScript)"]
        L["1. Load\nFormat Readers → RawBlock[]"]
        R["2. Resolve\nRules · Precedence · Provenance"]
        T["3. Transform\nToggle Wrap · CSS · Greetings"]
        IR["Bot IR\n(source body + emitted content + source map)"]
        V["Linter"]
        S["Simulator\nKeywords · CBS subset · Regex · Tokens"]
        E["Emitters\nV3 · Risu Lore · Regex · .risum · .charx"]
    end

    subgraph Interfaces
        CLI["@tome/cli\ncheck · explain · probe · build · studio · init"]
        UI["@tome/studio\nHTTP/WS + SPA (read-only)"]
    end

    M & SRC & A --> IO["CLI / Studio workspace reader"]
    IO -->|Input snapshot| L --> R --> T --> IR
    IR --> V & S & E
    V & S & E --> CLI & UI
```

### 1.1 파이프라인 단계

| 단계 | 입력 → 출력 | 책임 |
|------|-------------|------|
| **Load** | 파일 → `RawBlock[]` | Readers (§2.3) split input into blocks with a title, typed frontmatter or legacy metadata, body and file spans. Field resolution follows in the next stage. |
| **Resolve** | `RawBlock` → `EntryDraft` | 소스 규칙(§2.4)을 적용해 폴더, 제목, 키, order 같은 필드를 확정합니다. 필드마다 **출처(provenance)**를 기록합니다. |
| **Transform** | `EntryDraft` → `EntryIR` | 토글 래핑(§2.6) 같은 본문 변환을 적용하고, `body`(원문)와 `emitted`(최종 content)를 함께 보관합니다. 둘 사이의 줄 매핑(source map)도 함께 둡니다. |
| **Lint / Simulate / Emit** | `BotIR` → 진단·결과·파일 | 모든 소비자는 IR만 봅니다. 파일을 다시 읽지 않습니다. |

### 1.2 설계 원칙

- **Zero Hidden State**: 봇 데이터는 대상 워크스페이스에만 있습니다. Studio는 메모리에 IR만 캐시하고, 파일이 바뀌면 다시 파싱합니다.
- **One Engine**: 레거시 형식(`heading-blocks`)과 신규 형식(`frontmatter`)은 Load 단계의 리더만 다릅니다. Resolve 이후는 동일합니다. **[결정: B안]**
- **Deterministic Builds**: 같은 커밋과 같은 설정이면 바이트 단위로 같은 산출물이 나옵니다(§5.4).
- **Fail Loud**: 리더나 규칙에 안 맞는 입력은 진단으로 올립니다. 버리지 않습니다.

---

## 2. Target Bot Specification

### 2.1 `bot.yaml` 최상위 구조 [제안]

```yaml
schemaVersion: 1
kind: card            # card | module
id: afterglow-overlap # 폴더 키 기본값, 산출물 이름 등에 쓰는 안정 식별자

card:        { ... }  # §2.2 카드 메타·본문 소스
folders:     [ ... ]  # §2.5 로어북 폴더 (선언 순서 = 출력 순서)
sources:     [ ... ]  # §2.4 로어북 엔트리 소스와 규칙
transforms:  { ... }  # §2.6 토글 래핑 등 전역 변환 설정
scripts:     [ ... ]  # §2.7 정규식 스크립트 파일
triggers:    { ... }  # §2.7 Lua / V2 트리거 (선택)
lorebookSettings: { ... }  # §2.8
module:      { ... }  # §2.9 kind: module 전용
passthrough: { ... }  # §2.10 TOME이 모델링하지 않는 필드
ssot:        { ... }  # §6.3
lint:        { ... }  # §6.2
build:       { ... }  # §5.4
budget:      { ... }  # §7.3
outputs:     { ... }  # §5
```

모든 경로는 `bot.yaml` 위치를 기준으로 한 상대 경로입니다. `bot.yaml`의 모든 정규식은 **JS `RegExp` 문법**입니다. 플래그가 필요하면 문자열 대신 `{ pattern, flags }`로 씁니다(`(?m)` 같은 인라인 플래그는 지원하지 않음). glob 결과의 정렬 기본값은 **경로의 코드포인트 순**이고, `sort: name`을 주면 파일명 순으로 정렬합니다.

### 2.2 `card` — 카드 메타와 본문

```yaml
card:
  name: "잔향도시: 오버랩 (Afterglow: Overlap) [Wave 1]"
  nickname: "Afterglow: Overlap"
  version: "Wave 1 (v2.0)"           # → character_version
  creator: "Original"
  tags: [Urban Fantasy, Modern Seoul, ...]
  description: { file: bot/Main_Description.md, trim: true }
  greetings:
    files: bot/first_messages/*.md
    sort: name
    stripPattern: '^※※\r?\n?'       # 각 파일 앞에서 제거할 정규식 (선택)
    trim: true
  creatorNotes: { file: bot/Creator_Notes.html }
  toggles: { file: bot/Toggles.md, fence: risutoggle }   # fence 생략 시 파일 전체
  style:   { files: [bot/Style.css], minify: afterglow-compat }   # §2.11
  # defaultVariables: { file: bot/default_variables.txt }  # optional name=value input
  systemPrompt:           { file: ... }   # 선택. 없으면 ""
  postHistoryInstructions: { file: ... }   # 선택 (글로벌노트)
  personality: ...
  scenario: ...
  exampleMessages: ...                    # → mes_example
  assets: { ... }                         # §5.3 (.charx 단계)
```

문자열 필드는 인라인 값과 `{ file: ... }` 둘 다 받습니다. 첫 번째 greeting이 `first_mes`가 되고, 나머지가 `alternate_greetings`가 됩니다. 빈 greeting도 순서대로 유지합니다(afterglow 호환).

### 2.3 형식 리더 (Load 단계)

| `format` | 블록 단위 | `title` / `meta` / `body` |
|----------|-----------|---------------------------|
| `frontmatter` | 파일 1개 = 블록 1개 | `title` = frontmatter `name`. 없으면 파일명입니다. `meta` = frontmatter 맵입니다(타입 보존). `body` = frontmatter 뒤의 본문 전체입니다. |
| `heading-blocks` | `##`/`###` 제목, 바로 다음 줄의 `<!-- meta -->`, `` ```markdown `` 펜스 묶음 | afterglow 레거시 문법입니다. 정확한 문법은 §2.3.1에 있습니다. |
| `whole-file` | 파일 1개 = 블록 1개 | `meta` = {} 입니다. `body` = 파일 전체에서 `stripPattern`(선택)을 제거한 뒤 trim한 결과입니다. |

#### 2.3.1 `heading-blocks` grammar (afterglow compatibility)

```
^#{2,3}[ \t]+<title>\r?\n
<!--\s*<meta>\s*-->[ \t]*\r?\n
(빈 줄 0개 이상)
```markdown\r?\n<body>\r?\n```
```

- `<meta>`는 `|`로 나눈 뒤 각 조각을 **첫 `:` 또는 `=`**에서 key와 value로 자릅니다. key는 trim한 뒤 소문자로 바꿉니다. 구분자가 없는 조각(예: `Always Active`)은 `meta[key] = ""`로 둡니다. 이 경우 진단은 `SRC-003`입니다.
- Consume a complete fence before scanning for another heading. A heading inside a consumed body is content. Trim the captured legacy body as the shell builder does, retaining its original file lines for diagnostics. After alias expansion, map the lowercase spelling of each built-in metadata key to its canonical field (e.g. `alwaysactive` to `alwaysActive`).
- 리더 옵션 `metaAliases: { "trigger keys": keys }`로 key 이름을 정규화합니다.
- **누락 감지**: 제목 줄(`^#{2,3} `)은 있는데 위 문법에 맞지 않는 경우는 `SRC-001`(블록 형식 불일치)로 보고합니다. 단, 소스별 `ignoreHeadings` 정규식에 맞는 제목은 의도적인 묶음 제목으로 보고 무시합니다(예: `^\[EVT-\d+ ~`).

### 2.4 `sources` — 선언형 규칙 엔진 [결정: B안]

```yaml
sources:
  - id: sys_evt
    files: bot/lorebook/System_and_Events.md
    format: heading-blocks
    ignoreHeadings: ['^\[EVT-\d+ ~ EVT-\d+\]']
    rules:
      - when: { title: '^\[SYS-\d+\]\s*' }
        folder: system
        title: { strip: true }            # when.title에 맞은 부분을 제거
        defaults: { order: 850 }
        force: { keys: [] }
      - when: { title: '^EVT-\d+:\s*' }
        folder: events
        title: { strip: true, prefix: "[이벤트] " }
        defaults: { order: 500 }
        force: { alwaysActive: true, keys: [] }
    unmatched: error                      # error | warn | skip

  - id: world_lore
    files: bot/lorebook/World_Lore.md
    format: heading-blocks
    rules:
      - when: { title: '^\[(WLD|DEEP)-\d+\]\s*' }
        folder: world
        title: { strip: true }
        defaults: { order: 800 }
      - when: { title: '^\[(FAC|LOC)-\d+\]\s*' }
        folder: factions
        title: { strip: true }
        defaults: { order: 680 }
    unmatched: error

  - id: npc_list
    files: bot/lorebook/NPC_List.md
    format: whole-file
    stripPattern: { pattern: '^<!--.*?-->\r?\n', flags: 'gm' }
    folder: npcs
    force: { title: "NPC List (Wave 1 — 16인)", order: 800, alwaysActive: true }

  - id: npcs
    files: bot/npcs/**/*.md
    sort: name
    format: heading-blocks
    metaAliases: { "trigger keys": keys }
    rules:
      - when: { path: '**/underground/**' }
        folder: under_npcs
        title: { stripPattern: '^\[\d+\]\s*' }
      - folder: npcs
        title: { stripPattern: '^\[\d+\]\s*' }
    defaults: { order: 780 }
    force: { alwaysActive: false }
```

#### 규칙 의미

- **매칭**: `rules`를 위에서부터 평가하고, `when`이 맞는 **첫 규칙 하나**만 적용합니다. `when`이 없는 규칙은 항상 맞습니다.
  - `when.title`: 정규식입니다.
  - `when.path`: glob입니다. 블록이 속한 파일 경로에 대해 검사합니다.
  - `when.meta`: `{ key: 정규식 }` 형태입니다.
  - 조건 여러 개는 AND입니다.
- **맞는 규칙이 없을 때**: `unmatched` 정책을 따릅니다. 기본값은 `error`입니다. `rules`가 없는 소스는 모든 블록이 소스 수준 설정을 받습니다.
- **값 우선순위** (오른쪽이 이김):
  `folders[].defaults` < `sources[].defaults` < `rule.defaults` < 블록 `meta` < `sources[].force` < `rule.force`
- **설정 가능한 엔트리 필드**: `title`, `keys`, `secondaryKeys`, `selective`, `order`, `alwaysActive`, `useRegex`, `caseSensitive`, `toggle`, `links`, 그 밖의 사용자 정의 메타(`faction` 등은 `meta`로 보존)
- **제목 가공** `title:` 옵션:
  - `strip: true`: `when.title` 매칭 부분 제거
  - `stripPattern`: 임의 정규식 제거
  - `prefix` / `suffix`
  - `set`: 고정값
  - 적용 순서는 strip → stripPattern → prefix/suffix입니다. `force.title`은 가공 결과를 통째로 덮어씁니다.
- **값 변환**:
  - `keys`: 문자열이면 `,`로 나누고 trim한 뒤 빈 값을 제거합니다. 중복 제거와 정렬은 하지 않습니다.
  - `order`: 정수로 바꿉니다. 실패하면 `SRC-002` 에러입니다.
  - `alwaysActive`: `true`/`false`를 대소문자 무관하게 받습니다. 그 밖의 값은 `SRC-002`입니다.
- **출처 기록**: 확정된 필드마다 `{ layer, sourceId, ruleIndex?, span? }`를 IR에 저장합니다(§4).

#### 울타리 (규칙 언어에 넣지 않는 것)

- 조건 분기, 반복, 계산식, 사용자 스크립트, 플러그인 훅은 넣지 않습니다.
- 새 기능은 **실제 봇 두 개 이상이 필요로 하거나, afterglow 재현에 필수**일 때만 추가합니다. 추가할 때는 이 문서를 먼저 개정합니다.

### 2.5 `folders`

```yaml
folders:
  - id: custom
    name: "01. 커스텀 로어북"
    key: afterglow-custom-0001      # 생략 시 "<id(bot)>-<id(folder)>"
    slots:                          # 빈 사용자 입력 슬롯 (keys "", content "", order 100, alwaysActive false)
      - "커스텀 슬롯 1 — 페소 배경·소속 설정 (자유 입력)"
  - { id: system,     name: "02. 시스템",            key: afterglow-system-0002 }
  - { id: world,      name: "03. 세계관",            key: afterglow-world-0003 }
  - { id: factions,   name: "04. 권력·세력",          key: afterglow-factions-0004 }
  - { id: npcs,       name: "05. NPC",              key: afterglow-npcs-0005 }
  - id: under_npcs
    name: "06. 지하·회색지대 NPC"
    key: afterglow-undernpcs-0006
    toggleWrap: { outer: ["faction::tis::0"] }   # §2.6
  - { id: events,     name: "07. 이벤트 트리거",       key: afterglow-events-0007 }
```

- **폴더 참조 문자열**은 `"\uf000folder:" + key`입니다. afterglow 빌드 결과를 실제 Risu에 가져와 폴더 7개가 정상 표시되는 것을 사용자가 확인했습니다 [확인].
- **`key`는 한 번 배포되면 바꾸지 않습니다.** 바뀌면 사용자 쪽 폴더 구조가 깨질 수 있습니다. 매니페스트를 정의할 때는 `key`를 명시하는 것을 권장합니다.
- **출력 순서**:
  1. `folders` 선언 순서대로, 각 폴더마다 폴더 엔트리를 먼저 쓰고 그 뒤에 자식 엔트리를 씁니다.
  2. 자식 엔트리는 slots → `sources` 선언 순서 → 소스 안의 파일 정렬 순서 → 파일 안의 블록 순서로 놓습니다.
  - 이 규칙만으로 afterglow 순서(지하 NPC가 05 폴더 뒤 06 폴더에 오는 것)가 재현됩니다.

### 2.6 `transforms.toggleWrap` — 토글 래핑 [제안]

엔트리에 `toggle: T`가 있으면 본문을 감쌉니다. **토글이 없는 엔트리는 감싸지 않습니다**(폴더 `outer` 조건 포함, afterglow 호환).

```yaml
transforms:
  toggleWrap:
    test: "tis::0"          # 기본 조건: {{#when::T::tis::0}}
```

- **바이트 형식** (afterglow `build_risu.sh:187-191`과 동치):
  - 여는 부분: `outer[0]`부터 `outer[n-1]`까지 각각 `{{#when::<C>}}`를 이어 붙이고, `{{#when::T::<test>}}`와 `"\n"`을 붙입니다.
  - 닫는 부분: `"\n"` 뒤에 `{{/when}}`을 `(n+1)`번 붙입니다.
- `outer`는 폴더(`folders[].toggleWrap.outer`) → 소스 → 규칙 순서로 이어 붙입니다.
- **데코레이터 끌어올리기** [제안]: Risu는 본문 **맨 위에 연속된** `@@` 줄만 데코레이터로 인식합니다. 그래서 래핑하기 전에 본문 앞부분의 데코레이터 줄을 떼어낸 뒤, 다음 순서로 조립합니다.
  > 데코레이터 줄 → 여는 부분 → 나머지 본문 → 닫는 부분

  이렇게 하지 않으면 토글이 있는 엔트리의 데코레이터가 경고 없이 본문 글자로 바뀝니다. afterglow는 토글이 있는 엔트리에 데코레이터를 쓰지 않으므로 동등성에는 영향이 없습니다.
- IR에는 `body`(원문)와 `emitted`(감싼 결과)를 함께 둡니다. 둘 사이의 줄 대응은 **구간 목록 형태의 source map**으로 저장합니다(§4).

### 2.7 `scripts`, `triggers`

```yaml
scripts:
  - files: bot/scripts/*.yaml      # 정렬된 파일 순서, 파일 안 배열 순서 = customScripts 순서
triggers:
  lua: { files: bot/lua/*.lua, join: "\n\n" }   # 선택. Lua 트리거 1개로 병합
```

정규식 스크립트 파일은 **Risu 필드명을 그대로** 씁니다. 이름을 바꾸면 혼란만 생깁니다.

```yaml
- comment: "OVERLAP_HUD 8항목"
  type: editdisplay          # editinput | editoutput | editprocess | editdisplay | edittrans | disabled
  in: |-
    `?\[OVERLAP_HUD\s*\|...`?
  out: |-
    <div class="hud">...</div>
  flag: "gm"                 # 단수. `flags`는 RGX-002 에러
  ableFlag: true
```

Lua 트리거는 Risu 형식 `[{comment:"", type:"start", conditions:[], effect:[{type:"triggerlua", code}]}]`으로 내보냅니다. V2 트리거는 원본 JSON 통과(passthrough)만 지원합니다.

### 2.8 `lorebookSettings`

```yaml
lorebookSettings:            # → extensions.risuai.loreSettings (+ character_book.extensions.risu_fullWordMatching)
  tokenBudget: null
  scanDepth: null
  recursiveScanning: null
  fullWordMatching: false
```

생략하면 해당 필드를 내보내지 않습니다. 이렇게 해야 afterglow와 동등하게 나옵니다. 사용처는 참조 샘플에서 관찰했습니다(감사 문서 E 보강).

### 2.9 `module` (`kind: module`)

```yaml
module:
  name: "..."
  description: "..."
  namespace: my-module       # 가져오기 후에도 유지되는 유일한 식별자. 필수 권장
  lowLevelAccess: false
  hideIcon: false
```

모듈에서는 `card.style`이 `backgroundEmbedding`으로, `card.toggles`가 `customModuleToggle`로 매핑됩니다. `lorebook`, `regex`, `trigger`, `assets`의 형식은 카드와 같습니다. 모듈 `id`는 가져올 때마다 새로 발급되므로, 빌드에서는 `id`(bot)에서 파생한 결정적 UUID(v5)를 넣습니다.

### 2.10 `passthrough`

```yaml
passthrough:
  risuai: { largePortrait: true, escapeOutput: false }   # extensions.risuai에 병합
  extensions: { ... }                                    # data.extensions에 병합
```

TOME이 모델링하지 않는 필드를 그대로 내보내는 통로입니다. **TOME이 생성하는 키와 겹치면 `MAN-002` 에러**를 냅니다(조용한 덮어쓰기 금지).

### 2.11 `style.minify`

| 값 | 동작 |
|----|------|
| `none` (기본) | 파일 내용을 그대로 `<style>…</style>`로 감쌉니다. |
| `afterglow-compat` | `build_risu.sh:236-239`와 동일한 4단계입니다: `/*…*/` 제거, `\s+`를 공백 하나로, `\s*([{};:,])\s*`를 `$1`로, `;}`를 `}`로. **문자열 리터럴이나 `a :hover` 같은 선택자 안의 공백까지 바꾸는 손실 변환**이라서, 호환용으로만 씁니다. |

### 2.12 표준 Frontmatter (신규 봇)

```markdown
---
name: "오세진 (Oh Se-jin)"
folder: npcs
keys: [오세진, 세진, Oh Se-jin]
secondaryKeys: []          # selective: true일 때만 의미
selective: false
order: 780
alwaysActive: false
useRegex: false            # true면 각 키는 /패턴/플래그 형식이고, 패턴 안에 쉼표 불가
caseSensitive: false
toggle: NPC_Oh_Sejin
id: npc-01-oh-sejin       # 생략 시 파일명 (§4 id 규칙)
links: [npc-02-park-junghoon]
lintIgnore: [KEY-002]      # 엔트리 단위 규칙 끄기 (§6.2)
faction: ctb               # 사용자 정의 메타 → IR meta에 보존
---
본문...
```

**데코레이터(`@@depth 0` 등)는 본문 맨 위에 그대로 둡니다** [제안]. Risu 원형과 같아서 export와 import를 왕복해도 손실이 없습니다. 대신 린터와 시뮬레이터가 파싱해서 이해합니다(§4의 `decorators`). frontmatter 필드로 올리는 건 나중에 검토합니다.

---

## 3. (예약) 레거시 마이그레이션

afterglow 소스는 바꾸지 않습니다. 다만 **현재 셸 스크립트 안에 하드코딩된 산출물**(customScripts 3개, creator_notes HTML)은 소스 파일이 없습니다. 그래서 afterglow 저장소에 다음 파일을 **추가**해야 합니다 [제안].

- `bot/scripts/*.yaml`
- `bot/Creator_Notes.html`

기존 파일은 수정하지 않습니다. 커스텀 슬롯 이름, 태그 같은 메타는 `bot.yaml`로 옮깁니다.

**`build_risu.sh` 은퇴 계획** [결정]

1. **짧은 병행기**: M1 완료 후 `build_risu.sh`와 `tome build`를 **한두 번 더 함께 돌려** §9.3 절차로 비교합니다.
2. **은퇴**: 병행기 동안 차이가 없으면 마지막 동등성 통과 시점의 산출물을 기준 스냅샷으로 남깁니다. 그 뒤로는 셸 스크립트를 쓰지 않습니다.
3. **이중 소스 주의**: 병행기에는 정규식 스크립트와 creator notes가 셸 스크립트와 새 파일 두 곳에 있습니다. 그동안에는 이 내용을 수정하지 않는 것을 원칙으로 합니다.
4. **미정**: 위 파일들을 afterglow의 어느 브랜치나 워크트리에 추가할지 정해야 합니다. 작성자 제안은 main에서 새 브랜치를 따는 것입니다.

---

## 4. Bot IR [제안]

```ts
type SourceSpan = { file: string; startLine: number; endLine: number };
type Provenance = {
  layer: 'builtin' | 'folderDefaults' | 'sourceDefaults' | 'ruleDefaults' | 'meta' | 'sourceForce' | 'ruleForce' | 'reader' | 'transform';
  sourceId?: string; ruleIndex?: number; span?: SourceSpan;
};

interface BotIR {
  manifest: Manifest;                       // 검증된 bot.yaml
  card: CardIR;                             // 이름·설명·인사말·노트·토글 원문·style·defaultVariables…
  toggles: ToggleDef[];                     // 파싱한 토글 정의 (§6.1 TOG-*)
  lorebook: { settings?: LoreSettings; folders: FolderIR[]; entries: EntryIR[] };
  regex: RegexScriptIR[];
  triggers: TriggerIR[];
  assets: AssetIR[];
  passthrough: Record<string, unknown>;
  diagnostics: Diagnostic[];                // Load/Resolve 단계에서 생긴 것
}

interface FolderIR { id: string; name: string; key: string; refString: string; span?: SourceSpan }

interface EntryIR {
  id: string;                               // 사람이 쓰는 안정 식별자 (아래 참고). links·explain·Roster의 기준
  uid: string;                              // 내부용: sourceId + 파일 경로 + 블록 인덱스
  title: string;                            // → comment / name
  keys: string[]; secondaryKeys: string[]; selective: boolean;
  order: number; alwaysActive: boolean; useRegex: boolean; caseSensitive: boolean;
  folderId: string | null;
  toggle?: string; links: string[]; meta: Record<string, unknown>;
  body: string;                             // 원문 (데코레이터 포함)
  emitted: string;                          // 변환 후 최종 content
  sourceMap: { emittedStart: number; emittedEnd: number; bodyStart: number | null;
               generatedBy?: SourceSpan[] }[]; // wrapper declarations in emission order
                                            // emitted 줄 구간 → body 줄 (래퍼 줄은 null)
  decorators: { name: string; args: string[]; fallback: boolean; line: number }[];
  origin: SourceSpan;                       // entire block in the source file
  bodyLines: number[];                      // original file line for each retained body line
  provenance: Partial<Record<keyof EntryIR, Provenance>>;
  lintIgnore: string[];
}

interface ToggleDef {
  key: string; label: string;
  type: 'check' | 'select' | 'text' | 'textarea' | 'group' | 'groupEnd' | 'divider' | 'caption';
  options?: string[]; line: number;
}
```

- `body`와 `emitted`를 둘 다 들고 있는 이유: SSOT·섹션 검사는 원문에서 해야 하고, CBS 짝 검사와 토큰 계산은 실제로 나가는 결과에서 해야 하기 때문입니다.
- **엔트리 `id` 규칙** [제안]:
  - frontmatter에 `id`가 있으면 그 값을 씁니다.
  - 없으면 형식별로 파생합니다.
    - `frontmatter`, `whole-file`: 파일명에서 확장자를 뺀 값
    - `heading-blocks` uses the block UID below. Two files in one glob can both contain block zero.
    - 규칙에서 `id: { fromTitle: '<정규식 캡처1>' }`로 덮어쓸 수 있습니다.
  - Source IDs must be unique in a manifest. The block UID is `<sourceId>:<path>:<index>`. Apply URI component encoding to the source ID and to each component of the manifest-relative path, preserving path separators. The decimal index starts at zero in each file and counts successfully parsed blocks before rule matching. Moving a file or inserting a block can change this fallback ID. Use a declared ID or a unique title capture for durable links.
  - 중복되면 `MAN-003` 에러입니다.
  - `links`, `tome explain <id|title>`, Roster는 모두 `id`를 기준으로 합니다.

---

## 5. Emitters [제안]

### 5.1 필드 매핑

| IR | V3 카드 `character_book.entries[]` | Risu 내부 `loreBook` (`lorebook_export.json`, `.risum`) |
|----|------------------------------------|----------------------------------------------------------|
| keys | `keys: string[]` | `key: "a,b"` (CSV) |
| emitted | `content` | `content` |
| selective | `selective` | `selective` |
| secondaryKeys | `secondary_keys`, 비어 있으면 **생략** (afterglow 호환) | `secondkey: secondaryKeys.join(",")` (empty list gives `""`) |
| order | `insertion_order` | `insertorder` |
| alwaysActive | `constant` | `alwaysActive` |
| title | `name`, `comment` (같은 값) | `comment` |
| caseSensitive | `case_sensitive`, `extensions.risu_case_sensitive` | `extentions.risu_case_sensitive` (**철자 그대로**) |
| useRegex | `use_regex` | `useRegex` |
| (고정) | `enabled: true`, `extensions.risu_loreCache: null` | `loreCache: null`, `bookVersion: 2` |
| folderId | `folder: "\uf000folder:<key>"` (최상위) | `folder: "\uf000folder:<key>"` |
| 폴더 엔트리 | `keys: [ref]`, `mode: "folder"`, `content: ""`, `insertion_order: 100` | `key: ref`, `mode: "folder"`. `extentions`, `loreCache`, `useRegex`, `folder`는 **넣지 않음** |

- 필드 순서와 값의 기준은 `build_risu.sh:64-128`입니다.
- 산출물 외곽 형식:
  - `lorebook_export.json`: `{type:"risu", ver:1, data}`
  - 정규식 export: `{type:"regex", data}`

### 5.2 `.risum` [확인: RisuAI `7be08696` + 실물 2종 검증 완료]

```
u8 0x6F | u8 0x00 | u32 LE len | payload(len) | (u8 0x01 | u32 LE len | asset)* | u8 0x00
```

- `payload`는 `JSON.stringify({ module, type: 'risuModule' }, null, 2)`를 RisuAI MIT 라이선스 `rpack_map.bin`(512B 고정 치환표)으로 인코딩한 바이트열입니다([ADR-0010](./adr/0010-charx-and-module-charx-packaging.md)).
- RisuAI 최신 버전에서는 단독 `.risum` 내보내기가 `exportModuleLegacy`로 강등되었고, 모듈의 기본 배포 포맷은 `.module.charx`입니다. 다만 `.charx`와 `.module.charx` ZIP 내부에서도 `regex`/`trigger`/`lorebook` 운반용으로 `module.risum`(`assets: []`)이 함께 사용됩니다.

### 5.3 `.charx` 및 `.module.charx` [확인: RisuAI `7be08696` + 실물 2종 검증 완료]

- ZIP 루트 구성: `card.json`, `module.risum`, `assets/<kind>/<itype>/<uniqueName>.<ext>`, `x_meta/<uniqueName>.json`
- `data.assets[]` 항목: `{type: 'icon'|'x-risu-asset'|…, uri: 'embeded://assets/…', name, ext}`
- `card.json`의 `extensions.risuai.customScripts`와 `triggerscript`는 ZIP 내 `module.risum`으로 이동되며 `card.json`에서는 제거됩니다(`characterCards.ts:1547-1563`).
- `.module.charx`(`kind: module`)는 `convertModuleToCharacter` 매핑을 거쳐 동일한 CCv3 `.charx` ZIP 구조를 사용하며 `extensions.risuai.moduleNamespace`, `hideChatIcon`, `lowLevelAccess`, `toggles`, `backgroundHTML`, `extensions.moduleNoneImage`를 기록합니다.

### 5.4 결정성

- `creation_date`와 `modification_date`는 `build.timestamp` 설정을 따릅니다.
  - `git` (기본): HEAD 커밋 시각
  - `epoch`: `SOURCE_DATE_EPOCH`
  - `fixed:<unix>`
  - `now`: 비결정적. 경고를 냅니다.
- JSON serialization uses a fixed emitter field order for modeled objects. Sort keys recursively by Unicode code point inside passthrough objects and preserve array order. Use UTF-8, two-space indentation, LF line endings, literal non-ASCII characters and no final newline.
- UUID가 필요하면 v5(`id`, 경로)로 만듭니다. 난수는 쓰지 않습니다.

---

## 6. Static Linter (`tome check`)

### 6.1 규칙 [제안]

`대상` 열의 의미:
- **원문**: `body`, 진단 위치 = 원문 줄
- **결과**: `emitted`, 진단 위치는 source map으로 원문 줄로 되돌림
- **매니페스트**: `bot.yaml`

| 코드 | 심각도 | 대상 | 검사 |
|------|:---:|------|------|
| `MAN-001` | Error | 매니페스트 | `bot.yaml` 스키마 위반 (Zod) |
| `MAN-002` | Error | 매니페스트 | `passthrough` 키가 TOME 생성 키와 충돌 |
| `MAN-003` | Error | 해석 | 엔트리 `id` 중복 |
| `SRC-001` | Error | 원문 | `heading-blocks` 제목은 있는데 블록 문법 불일치, 또는 `unmatched: error`에 걸림 |
| `SRC-002` | Error | 원문 | 메타 값 타입 오류 (`order`가 숫자 아님 등) |
| `SRC-003` | Warn | 원문 | 값 없는 메타 조각이나 알 수 없는 메타 키 |
| `CBS-001` | Error | 결과 | 블록 짝 불일치. 대상 블록: `#when`, `#each`, `#escape`, `#func`, `#code`, `#pure`, `#puredisplay`, `#if`, `#if_pure`. `{{/}}`와 `{{/이름}}` 모두 허용합니다. 태그 이름은 대소문자, `_`, `-`, 공백을 무시하고 비교합니다. |
| `CBS-002` | Warn | 원문 | 여러 줄 블록의 `{{:else}}`가 단독 줄이 아님 |
| `CBS-003` | Warn | 원문 | 지원 중단 문법: `#if`, `#if_pure`, `#pure` |
| `CBS-004` | Warn | 원문 | 동작하지 않는 표기: `{{// …}}`, `{{:}}`, `{{func::}}` |
| `TOG-001` | Error | 결과 + frontmatter | 참조한 토글이 미선언. 인식하는 형태: `{{#when::toggle::X}}`, `{{#when[::keep\|legacy]::X::tis\|tisnot::V}}`, `{{getglobalvar::toggle_X}}`, frontmatter·메타 `toggle`, `toggleWrap.outer` |
| `TOG-002` | Warn | 토글 | 선언했지만 어디서도 참조하지 않는 토글 |
| `TOG-003` | Error | 결과 | `select` 토글의 `tis` 값이 옵션 인덱스 범위 밖. 값은 **0부터 시작하는 번호**입니다. |
| `TOG-004` | Error | 토글 | 토글 정의 문법 오류 (`key=Label[=type[=options]]`, group과 groupEnd 짝) |
| `KEY-001` | Error | 해석 | 키가 비어 있고 `alwaysActive: false`인데 `@@activate` 계열 데코레이터가 있음. **이런 항목은 Risu가 아예 검사하지 않아서** 데코레이터가 동작하지 않습니다. |
| `KEY-002` | Info | 해석 | 키가 비어 있고 상시 활성화도 꺼진 항목. 의도한 빈 슬롯이면 정상입니다(커스텀 슬롯). |
| `KEY-003` | Warn | 해석 | 1글자 키 (오발동 위험) |
| `KEY-004` | Error | 해석 | `useRegex: true`인데 키가 `/패턴/플래그` 형식이 아니거나 컴파일 실패. 이 경우 **항목 전체가 비활성화**됩니다. |
| `KEY-005` | Warn | 해석 | 서로 다른 엔트리의 `title`(comment) 중복. `@@inject_lore` 대상이 모호해집니다. |
| `DEC-001` | Warn | 원문 | 알 수 없는 데코레이터 (검증된 목록 기준, `@@force`는 목록에 없음) |
| `DEC-002` | Warn | 원문 | 데코레이터 줄이 본문 맨 위에 연속으로 있지 않음 (본문으로 취급됨) |
| `DEC-003` | Error | 결과 | 최종 `emitted`에서 데코레이터가 맨 위에 있지 않음 (변환 단계가 망가뜨린 경우의 안전망) |
| `RGX-001` | Error | 스크립트 | `in` 정규식 컴파일 실패 |
| `RGX-002` | Error | 스크립트 | `flags`(복수) 필드, `editrequest` 같은 잘못된 `type`, 빈 `in` |
| `RGX-003` | Warn | 스크립트 | `ableFlag: false`인데 `flag`에 값이나 `<…>` 특수 플래그가 있음 (무시됨) |
| `VAR-001` | Error | 카드 | `defaultVariables` 줄이 `name=value` 형식이 아님 (콜론 형식은 통째로 무시됨) |
| `SSOT-001` | Error | 원문 | §6.3 교차 정합성 불일치 |
| `SSOT-002` | Warn | 원문 | 필수 섹션 누락 (`anyOf` 대안 허용) |
| `SSOT-003` | Warn | 해석 | `links` 대상이 없음, 또는 고립된 엔트리 |
| `BUDGET-001` | Warn | 결과 | 시나리오별 상시 활성화 토큰 합계가 임계치를 넘음. CBS를 계산한 **뒤** 크기로 셉니다(§7.3). |

- 검증된 데코레이터 목록은 `risuai-bot-maker/references/lorebook.md`(2026-12 기준)를 기준선으로 고정합니다. 목록을 갱신할 때는 근거와 함께 이 문서를 개정합니다.

### 6.2 진단 모델과 설정

```ts
interface Diagnostic {
  code: string; severity: 'error' | 'warn' | 'info';
  message: string; file: string; line: number; column?: number;
  entryUid?: string; provenance?: Provenance; hint?: string; related?: SourceSpan[];
}
```

- `bot.yaml`의 `lint.rules: { KEY-003: off, TOG-002: error }`로 심각도를 오버라이드합니다.
- 엔트리 단위로는 frontmatter나 메타의 `lintIgnore`를 씁니다.
- **본문 안 억제 주석은 지원하지 않습니다.** HTML 주석도 CBS로 파싱되어 프롬프트에 그대로 들어가기 때문입니다.
- The CLI prints human-readable diagnostics by default. The M1 contract defines the `check --json` envelope.
- 종료 코드: 0 = 에러 없음, 1 = 에러 있음, 2 = 실행 실패(매니페스트 로드 불가 등).
- Build runs the same validation as check. An error blocks every output. Policy rules can be tuned in `lint.rules` or `lintIgnore`. Failures that prevent a valid manifest, unique identity, complete input or well-typed IR always block emission. See [M1 failure cases](./M1-CONTRACT.md#command-outcomes).

### 6.3 `ssot` — 교차 정합성 (일반화) [제안]

```yaml
ssot:
  registries:
    - id: npc
      members: { sources: [npcs], key: toggle }   # 엔트리 집합 → 각 엔트리의 toggle 값
      mustEqual:                                              # 세 집합이 서로 같아야 함 (양방향)
        - toggles: { group: "Wave 1 NPC 개별 설정", types: [select] }   # 토글 그룹 안의 select 토글만 (caption 제외)
        - file: bot/lorebook/NPC_List.md
          pattern: '\{\{#when::(\w+)::tis::0\}\}'          # 캡처 1 = 토글 이름
  # 토글 선택자: group(그룹 이름) | pattern(키 정규식) | list(명시 목록) | types(토글 타입) — 여러 개면 AND
  # mustEqual: 집합 동일성. 한쪽에만 있는 항목마다 SSOT-001을 냅니다 (NPC 추가 체크리스트 4단계를 기계화)
  requiredSections:
    appliesTo: { sources: [npcs] }
    heading: '^#{3,4}\s+(.+)$'
    sections:
      - "Appearance & Presence"
      - anyOf: ["Unique Ability & Hard Limits", "Capability & Practical Limits"]
      - "Background"
      # ...
```

The `sources` selector matches source IDs. This selects individual NPC files and leaves the summary entry in the same folder outside both checks. Each selected member must supply the registry key. Report its absence at the member origin.

---

## 7. Simulator [제안]

### 7.1 키워드 프로브 (`tome probe`)

- **입력**: 메시지 배열(파일 또는 인자), 토글 상태, 변수 상태, `--seed`
- **흉내 내는 동작**:
  - 쉼표 키, 대소문자 옵션, 단어 단위 매칭 옵션
  - 정규식 키, `selective` + `secondaryKeys`
  - `alwaysActive`
  - **빈 키 + 비상시 항목은 검사 제외**
  - 검색 깊이
  - 데코레이터: `@@activate`, `@@dont_activate`, `@@additional_keys`, `@@exclude_keys`, `@@exclude_keys_all`, `@@match_full_word`, `@@match_partial_word`, `@@scan_depth`, `@@activate_only_after`, `@@activate_only_every`, `@@probability`(확률로 표시), `@@is_greeting`
- **보고만 하고 흉내 내지 않는 것**:
  - `@@depth`, `@@position`, `@@role`, `@@priority`, `@@ignore_on_max_context`: 배치 위치와 우선순위로 표시만 합니다.
  - `@@inject_*`, `@@keep_activate_after_match`, `@@dont_activate_after_match`, 재귀 검색: 상태가 필요해서 "미시뮬레이션"으로 표시합니다.
- **출력**: 발동한 엔트리, 발동 이유(어떤 키나 데코레이터), insertorder 정렬, 엔트리별 토큰

### 7.2 CBS 부분 평가기

- **지원**:
  - `#when`의 모든 연산자(`is`, `isnot`, `>`, `<`, `>=`, `<=`, `and`, `or`, `not`, `var`, `vis`, `visnot`, `toggle`, `tis`, `tisnot`, `keep`, `legacy`)와 `:else`
  - `getvar`, `getglobalvar`(`toggle_*`), `tempvar`, `settempvar`
  - `roll`, `random`, `dice`: 시드로 고정하거나 확률 분포로 표시합니다.
  - `user`, `char`, 그리고 `<user>`, `<char>` 치환
- **비지원 태그**는 **불투명 토큰**으로 남깁니다. 결과에 "미평가" 표시를 하고, 토큰 계산에서는 원문 길이로 셉니다.
- 거짓 `#when` 안의 CBS도 먼저 실행된다는 Risu의 규칙은 출력 부작용이 없는 범위에서만 따릅니다. `setvar` 계열은 로어북에서 실행되지 않으므로 무시합니다.

### 7.3 토큰 예산

- 토크나이저는 교체할 수 있는 인터페이스로 둡니다. 기본값은 범용 BPE 근사치이고, 결과에는 **"근사치"라고 표시**합니다(E5).
- `BUDGET-001`과 리포트는 **토글 시나리오별**로 계산합니다(`bot.yaml`의 `budget.scenarios`, 기본값은 "모두 기본값"과 "모두 켬"). 상시 활성화 엔트리의 `emitted`를 §7.2로 평가한 결과로 셉니다.

### 7.4 정규식 시뮬레이션

- 실행 순서: (선택) 프리셋 → 캐릭터 → 모듈. `<order N>`이 하나라도 있으면 큰 순서대로 다시 정렬합니다.
- 플래그 정리 (`risuai-modules` §5.2 기준):
  - Start with `g` when `ableFlag` is false or the flag string is absent or empty.
  - Remove `<…>` tags, keep only `dgimsuvy` and remove duplicate flags in first-seen order.
  - 비어 있으면 `u`를 씁니다.
- OUT 처리:
  - `$n`은 줄바꿈으로 바꿉니다. `{{data}}`는 별칭이 아닙니다.
  - OUT이 `>`로 끝나면 줄바꿈을 붙입니다(`<no_end_nl>`이면 제외).
  - 치환 결과는 §7.2로 다시 평가합니다.
- `@@emo`, `@@inject`, `@@repeat_back`은 "미시뮬레이션"으로 표시합니다. `@@move_top`, `@@move_bottom`은 지원합니다.

### 7.5 Live Lab 렌더링 충실도

- 모든 선택자 앞에 `.chattext `를 붙입니다.
- 클래스에 `x-risu-` 접두사를 붙입니다(이미 붙은 클래스는 건너뜀).
- `:root`, `html`, `body` 선택자는 무효 처리합니다.
- **CSS 문법 오류가 있으면 해당 `<style>` 블록 전체를 버립니다.**
- `<script>`와 이벤트 속성은 제거합니다.
- 렌더링은 sandbox iframe에서 합니다.

---

## 8. Local Web Studio — Git-native 봇 제작 IDE (`tome studio`)

[ADR-0004](./adr/0004-studio-frontend-stack-and-revision-sync.md)·[ADR-0005](./adr/0005-risuai-live-lab-regex-and-css-sandbox.md)·[ADR-0006](./adr/0006-studio-authoring-ide-and-minimal-diff-writeback.md)에 따라 Studio는 **한국어 기본(`KO/EN` 전환) · 3단 제작 IDE**로 구성됩니다.

1. **좌측 봇 탐색기**: 카드 개요(메타 직접 편집), 메인 설명, 제작자 노트(HTML 프리뷰), 퍼스트 메시지(`+` 추가), 폴더별 로어북 트리(`+ 새 로어북`), 토글, 정규식 스크립트(폼/YAML 듀얼 편집기), 스타일 CSS, 군상극·관계 캔버스
2. **중앙 작업대**: 최소 diff 역기록(`Ctrl+S`)을 지원하는 에디터 + 원문(`body`)/결과(`emitted`) 비교 + Provenance 패널 + 드래그/줌 가능한 SVG 관계 캔버스
3. **우측 상시 Live 프리뷰 독** (`ON/OFF` 토글): RisuAI `.chattext` + `x-risu-` 샌드박스 HUD·CSS 프리뷰 & 키워드 발동 프로브
4. **하단 접이식 문제·예산·빌드 드로어**: 진단 필터, 시나리오별 상시 토큰 예산, 수동 빌드 로그

 UI 불변식(스크롤 복원, 입력 포커스 유지, 명시적 ON/OFF, 전체 선택, 긴 화면 빠른 이동)은 `AGENTS.md`를 따릅니다. 다음 두 가지를 추가합니다.

- **Provenance 패널**: 엔트리를 클릭하면 `tome explain`과 같은 출처 정보를 보여줍니다.
- **원문/결과 토글**: `body`와 `emitted`를 나란히 보여줍니다.

**M2 refresh contract [proposal].** The server owns file enumeration and gives Core one input snapshot per refresh. Watch the manifest and source directories so that creation, deletion and rename can change glob membership. Exclude generated outputs. Publish diagnostics and IR with one increasing revision per workspace. Discard a slow refresh if a newer revision has already been requested. On invalid input, show the current diagnostics, mark any previous preview stale and disable Build until validation succeeds. On WebSocket reconnect, fetch the current snapshot. A manual Build revalidates the current files and writes only generated artifacts.

**M2 acceptance.** Rename a source while the filter has focus, introduce a manifest error, repair it, then reconnect. Check that the final entry list matches CLI results, the filter retains focus, both scroll positions are restored and the stale indicator clears. M3 adds the Orca workspace switcher and the Roster and Docs Sync views.

---

## 9. Milestones (개정)

### M1 — Core + CLI (afterglow 재현)

1. pnpm 모노레포 구성(`packages/core`, `packages/cli`)과 테스트·린트·타입 검사
2. `bot.yaml` 스키마(Zod), 형식 리더 3종, 규칙 엔진과 출처 기록, `toggleWrap`, `style.minify`
3. IR, `tome explain <id|title>`
4. 린트 §6.1 전체, `--json`
5. `tome probe` (§7.1, §7.2)
6. 에미터: V3 카드 `.json`, `lorebook_export.json`, 정규식 export
7. afterglow `bot.yaml` 작성과 §9.3 동등성 통과. 이 작업은 afterglow 저장소에 `bot.yaml`과 §3의 파일을 추가하는 것을 포함합니다.

### M1.5 — 패키징 (`.charx` · `.module.charx` · 선택적 `.risum`)

1. MIT 라이선스 `rpack_map.bin` 기반 순수 TS `.risum` 코덱 구현 및 실물 테스트 벡터 검증.
2. 순수 TS 결정적 ZIP + `.charx`(캐릭터) 및 `.module.charx`(`kind: module`) 패키저 구현(에셋 + `x_meta` + 내장 `module.risum`).
3. CLI(`--charx`, `--module-charx`, `--risum`) 및 Studio 원클릭 내보내기(`/api/export`) 연동 ([ADR-0010](./adr/0010-charx-and-module-charx-packaging.md)).

### M2 — Studio MVP (읽기 전용)

파일 워처와 WS, Health & Build, Live Lab(§7.4·§7.5), Provenance 패널

### M3 — 군상극 워크플로우와 확장

Roster & Web, Docs Sync, `kind: module` 완성, `tome init`, Orca 워크트리 스위처

- **M3 착수 전 별도 설계가 필요한 것**:
  - 세력과 관계 데이터의 출처. afterglow는 `faction`과 `links` 메타가 없고, 세력은 폴더 경로로만 드러납니다. 규칙에서 `meta`를 파생하는 방식이 후보입니다.
  - `world/` ↔ `bot/` 매핑 스키마

### 9.3 동등성 검증 절차 (M1 완료 기준)

afterglow 콘텐츠는 TOME 저장소에 **복사하지 않습니다**(`fixtures/`는 합성 데이터만). 검증은 afterglow 워크트리를 대상으로 실행합니다.

1. Record the afterglow revision and stage the same input bytes for both builds outside the source worktree. For a committed baseline, extract the revision into a temporary directory and run `bash bot/build_risu.sh` there. The script always writes beside its own `bot/` directory. Include the matching §3 manifest and extracted script/notes files for TOME.
2. Run `tome build --target <staged-root> --out <separate-temp-dir>` with a fixed timestamp in the staged manifest (an archive has no Git metadata).
3. Compare parsed card and lorebook JSON recursively. Ignore only `/data/creation_date` and `/data/modification_date` on the card. Object member order is immaterial. Array order, missing versus null fields, and string whitespace are significant. Compare the standalone regex export to `{"type":"regex","data": <legacy card's data.extensions.risuai.customScripts>}`.
4. Require zero differences and report the artifact and JSON Pointer of each mismatch. At afterglow `4555357` the legacy build produced 55 entries including 7 folders, and 3 embedded scripts. Counts help diagnose drift. Only the full comparison passes this gate.
5. 이 절차는 `tome` 저장소의 스크립트(`scripts/verify-afterglow.*`)로 두고, 경로는 인자로 받습니다. 경로를 하드코딩하지 않습니다.
6. 이 스크립트는 §3의 병행기 동안만 쓰는 **임시 도구**입니다. 은퇴 후에는 기준 스냅샷과 비교하는 회귀 테스트로 바꿉니다. 이렇게 하면 CI에서 계속 관리해야 하는 이중 소스 비교 작업이 생기지 않습니다.

---

## 10. 미확인 항목과 확보 계획

| ID | 항목 | 상태 | 근거 |
|----|------|------|------|
| E2 | rpack 치환표 | **해소 (M1.5)** | RisuAI `7be08696` `src/ts/rpack/rpack_map.bin` (MIT 라이선스), 실물 `.charx`·`.module.charx` 디코딩 검증 완료 |
| E1 | `.charx` / `.module.charx`의 정규식·트리거 배치 | **해소 (M1.5)** | RisuAI `characterCards.ts:1547-1563` 및 `modules.ts:37-59` 확인 완료 (`module.risum` 내장) |
| E5 | 토크나이저 | M1 (근사치로 운영, 플러그형) | 기본은 근사치로 두고 플러그형으로 유지 |
| — | Risu가 V3 엔트리의 `secondary_keys` 생략을 허용하는지 | 확인 완료 | afterglow에서 생략한 채로 정상 동작 중 |
