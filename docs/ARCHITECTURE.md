# TOME Architecture & Specification (v0.1 Draft)

본 문서는 **TOME (Typed Ontology & Markdown Engine)**의 3계층 아키텍처, 프로젝트 매니페스트 규격(`bot.yaml` + Markdown Frontmatter), 검증 규칙, 그리고 단계별 마일스톤(M1~M3)을 정의합니다.

---

## 1. System Architecture

TOME은 **단일 Core Engine**을 중심으로 CLI(에이전트·자동화)와 Local Web Studio(사람의 탐색·디버깅 UX)가 동일한 도메인 모델을 공유하는 3계층 구조입니다.

```mermaid
flowchart LR
    subgraph Target["Target Bot Workspace (Git Repo / Orca Worktree)"]
        M["bot.yaml"]
        L["lorebook/ & npcs/*.md"]
        G["first_messages/*.md"]
        T["Toggles / CSS / Scripts"]
        W["world/*.md (Bible)"]
        A["assets/"]
    end

    subgraph Core["@tome/core (Pure TypeScript)"]
        P["Loader & Adapters\n(Frontmatter + Legacy Comment)"]
        IR["Normalized Bot IR\n(Typed Graph)"]
        V["Static Linter & SSOT Checker"]
        S["Runtime Simulator\n(Keywords · CBS · JS RegExp · Tokens)"]
        C["Compilers\n(V3 JSON · Lore JSON · .charx · .risum)"]
    end

    subgraph Interfaces["Interfaces"]
        CLI["@tome/cli\ninit · check · probe · build · studio"]
        UI["@tome/studio\nHTTP/WS File Watcher + Local Web SPA"]
    end

    Target --> P --> IR
    IR --> V
    IR --> S
    IR --> C
    V & S & C --> CLI
    V & S & C --> UI
```

### 설계 원칙
- **Zero Hidden State**: 모든 봇 데이터는 대상 Git 워크스페이스에 존재합니다. 스튜디오는 메모리 내 IR(Intermediate Representation)만 캐싱하고 파일 변경 시 즉시 재파싱합니다.
- **Adapter-First Migration**: 표준 YAML Frontmatter를 1급 규격으로 지원하되, 기존 프로젝트(`afterglow`의 `<!-- Trigger Keys: ... | order=780 | toggle=... -->` 주석 블록 등)를 무중단으로 읽을 수 있는 **Source Adapter** 계층을 둡니다.
- **Deterministic Builds**: 동일한 Git 커밋에서 `tome build`를 실행하면 (타임스탬프 옵션 고정 시) 바이트 단위로 재현 가능한 산출물을 생성합니다.

---

## 2. Target Bot Specification (`bot.yaml` + Frontmatter)

### 2.1 `bot.yaml` (프로젝트 루트 선언)

```yaml
schemaVersion: 1
kind: card # card | module
id: afterglow-overlap
name: "잔향도시: 오버랩 (Afterglow: Overlap) [Wave 1]"
nickname: "Afterglow: Overlap"
version: "Wave 1 (v2.0)"
creator: "Original"
tags:
  - Urban Fantasy
  - Modern Seoul
  - Sandbox

paths:
  description: bot/Main_Description.md
  greetings: bot/first_messages/*.md
  toggles: bot/Toggles.md
  style: bot/Style.css
  creatorNotes: bot/Creator_Notes.html
  worldDocs: world/**/*.md
  assets: assets/
  outDir: dist/

folders:
  - id: custom
    name: "01. 커스텀 로어북"
    slots:
      - "커스텀 슬롯 1 — 페소 배경·소속 설정 (자유 입력)"
      - "커스텀 슬롯 2 — 추가 동료·개인 NPC (자유 입력)"
      - "커스텀 슬롯 3 — 전용 사건·하우스 룰 (자유 입력)"
  - id: system
    name: "02. 시스템"
    source: bot/lorebook/System_and_Events.md
  - id: npcs
    name: "05. NPC"
    glob: bot/npcs/**/*.md
    exclude:
      - bot/npcs/underground/**/*.md
  - id: under_npcs
    name: "06. 지하·회색지대 NPC"
    glob: bot/npcs/underground/**/*.md
    wrapCondition: "faction::tis::0"

scripts:
  - file: bot/scripts.yaml # editdisplay / editoutput / editinput regex definitions

ssot:
  npcListFile: bot/lorebook/NPC_List.md
  requiredNpcSections:
    - "Appearance & Presence"
    - "Background"
    - "Inner Complex & Defense/Tells"
    - "Human Loose Screw"
    - "Interlocking Sockets & Relationships"
    - "Hidden Circumstances (GM Only)"
    - "Speech Style (Korean)"

outputs:
  v3Json: Afterglow_Overlap_Wave1.json
  lorebookJson: lorebook_export.json
  charx: Afterglow_Overlap_Wave1.charx # optional
```

### 2.2 표준 마크다운 Frontmatter (신규 봇 기본 규격)

```markdown
---
id: npc-01-oh-sejin
name: "오세진 (Oh Se-jin)"
folder: npcs
keys: [오세진, 세진, Oh Se-jin, Se-jin]
order: 780
alwaysActive: false
toggle: NPC_Oh_Sejin
faction: ctb
portrait: assets/portraits/01_oh_sejin.webp
links: [npc-02-park-junghoon, npc-04-han-chaerin]
---

[Oh Se-jin / 오세진]
...
```

> **Legacy Adapter**: Frontmatter가 없고 `## [NN] 이름` + `<!-- Trigger Keys: ... -->` + ` ```markdown ... ``` ` 구조를 쓰는 파일도 설정(`parser: afterglow-legacy`)으로 동일 IR로 변환합니다.

---

## 3. Static Linter & SSOT Integrity Rules (`tome check`)

| 코드 | 심각도 | 검사 내용 |
| :--- | :---: | :--- |
| `CBS-001` | Error | `{{#when}}` / `{{/when}}` (및 중첩 블록) 짝 불일치 |
| `TOG-001` | Error | 로어북/퍼메에서 참조한 토글 변수가 `Toggles.md`에 미선언 |
| `TOG-002` | Warn | `Toggles.md`에 선언되었지만 어디서도 참조되지 않는 미사용 토글 |
| `KEY-001` | Error | `alwaysActive: false`인데 활성화 키도 `@@activate`/`@@force`도 없음 |
| `KEY-002` | Warn | 1글자 활성화 키(오발동 위험) 또는 정규식(`useRegex: true`) 문법 오류 |
| `KEY-003` | Warn | 서로 다른 엔트리 간 동일한 이름(`comment`) 중복 |
| `RGX-001` | Error | `customScripts`의 JS `RegExp` 컴파일 실패 또는 유효하지 않은 플래그 |
| `SSOT-001` | Error | NPC 파일 ↔ `NPC_List.md` ↔ `Toggles.md` 3중 정합성 불일치 |
| `SSOT-002` | Warn | `ssot.requiredNpcSections`에 정의된 필수 섹션 누락 |
| `SSOT-003` | Warn | `links`에 명시된 대상 NPC ID가 존재하지 않거나, 고립된 NPC(연결 0개) 발견 |
| `BUDGET-001` | Warn | 상시 활성화(`alwaysActive`) 총 토큰이 설정 임계치 초과 |

---

## 4. Local Web Studio Design (`tome studio`)

`tome studio [--target <path>] [--port 4173]` 실행 시 로컬 HTTP + WebSocket 서버를 띄워 브라우저로 UI를 제공합니다.

```mermaid
flowchart TB
    W["File Watcher (chokidar)"] -->|"File Changed"| R["Core Re-parse + Lint"]
    R -->|"WS Push (IR Snapshot)"| SPA["Local Web SPA"]
    SPA --> TAB1["1. Health & Build\nLint · Token Budget · Build Buttons"]
    SPA --> TAB2["2. Live Lab\nKeyword Probe · InsertOrder · HUD/CSS Preview"]
    SPA --> TAB3["3. Roster & Web\nFaction Matrix · Missing Checks · Relation Graph"]
    SPA --> TAB4["4. Docs Sync\nworld/ Bible vs bot/ Coverage · Git Diff"]
```

### Orca 멀티 워크트리 친화 기능
- 헤더의 **Workspace Switcher**에서 `--target` 경로를 즉시 전환.
- 환경에 Orca CLI가 감지되면(선택적, 실패 시 무시) `orca worktree list --json`으로 `bot.yaml`이 있는 활성 worktree 목록을 드롭다운으로 제안.

---

## 5. Milestones

### M1 — Core Engine + CLI (실전 투입 가능 최소 단위)
- Monorepo / TS 패키지 세팅 (`packages/core`, `packages/cli`)
- `bot.yaml` 스키마 검증(Zod) + Frontmatter 파서 + `afterglow` 레거시 어댑터
- `tome check` (CBS / 토글 / 키 / JS 정규식 / SSOT 3중 정합성 / 토큰 예산)
- `tome probe "<sample text>"` (키워드 매칭 & `insertorder` 정렬 결과 출력)
- `tome build` (V3 `.json`, `lorebook_export.json`, `.charx` ZIP+에셋)
- 검증: `afterglow`의 기존 `build_risu.sh` 출력과 구조적 동등성(55 엔트리, 토글, CSS, 정규식) 확인

### M2 — Local Web Studio MVP (UX 핵심)
- `packages/studio` 로컬 서버 + 파일 워처 + WebSocket 라이브 리로드
- **Health & Build** 화면 (에러/경고 필터, 토큰 예산 바, 원클릭 빌드)
- **Live Lab** 화면 (샘플 텍스트 입력 → 발동 로어북 목록 & 토큰 계산 + `[OVERLAP_HUD]` 등 정규식·`Style.css` 실시간 렌더링 프리뷰)

### M3 — 군상극 워크플로우 & 생태계 확장
- **Roster & Web** 화면 (세력별 매트릭스 + 인터랙티브 관계망 그래프)
- **Docs Sync** 화면 (`world/` 바이블 ↔ `bot/` 엔트리 매핑 & Git 변경 요약)
- `.risum` 바이너리 모듈 컴파일러 (`risuai-modules` 규격 준수)
- `tome init` 새 봇 프로젝트 스캐폴딩 + Orca 워크트리 스위처
