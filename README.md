# TOME — Typed Ontology & Markdown Engine

**TOME**은 **Docs-as-Code(문서 기반 SSOT + Git 원자적 커밋 + AI 에이전트 협업)** 방식으로 RisuAI 봇·로어북·모듈을 제작하기 위한 **빌드·검증 CLI + Git-native 봇 제작 IDE (로컬 웹 스튜디오)**입니다.

> **Core Principle**: 앱 전용 DB를 두지 않습니다. **Git 저장소의 마크다운과 `bot.yaml`이 유일한 진실의 원천(SSOT)**이며, TOME은 이를 읽고 검증·시뮬레이션·시각화·패키징하는 계층입니다.

**Project status:** M1 Core + CLI (`check`, `explain`, `probe`, `build`) · **M1.5 패키징 (`.charx`, `.module.charx`, `.risum`)** · **M2 Git-native 봇 제작 IDE (`tome studio`, `tome mcp`, AI API/로컬 CLI 연동)** · **M3 확장 (Catppuccin Mocha 기본 테마 & 통합 설정 화면, `o200k`/`cl100k` BPE 토크나이저, `tome init`/`tome import`, `world/`↔`bot/` Docs Sync & 로스터 매트릭스, Git Worktree 스위처, Tauri v2 Windows `.exe` / macOS `.dmg` 데스크톱 번들)** 구현 완료. 모든 주요 설계 결정은 [`docs/adr/`](./docs/adr/README.md)에 기록되어 있습니다.

---

## 왜 TOME인가?

| 관심사 | 기존 GUI 봇 에디터 | TOME (Docs-as-Code) |
| :--- | :--- | :--- |
| **SSOT & 버전 관리** | 내부 DB/단일 JSON 중심 (diff·병합 어려움) | 1인 1파일 마크다운 + 선언적 `bot.yaml` + Git 원자적 커밋 |
| **AI 에이전트 협업** | MCP/GUI 승인 경유 또는 수동 복사 | 파일시스템 직접 편집 + `tome check` / `tome build` CLI 피드백 루프 |
| **검증·디버깅 UX** | 실제 채팅에서 시행착오 | CBS·토글·키워드 정적 린트, 토큰 예산 분석, JS 정규식/HUD 실시간 프리뷰 |
| **다중 봇 재사용** | 프로젝트마다 빌드 스크립트 복붙 | 단일 CLI + 프로젝트별 `bot.yaml` 선언으로 무제한 재사용 |

---

## 아키텍처 개요

```mermaid
flowchart TD
    subgraph SSOT["Bot Git Repository (SSOT)"]
        YAML["bot.yaml (Manifest)"]
        WORLD["world/ (Design Bible)"]
        BOT["bot/ (Markdown + Frontmatter, CSS, Scripts)"]
        ASSETS["assets/ (Portraits, UI Images)"]
    end

    subgraph TOME["TOME (TypeScript Monorepo / Package)"]
        CORE["Layer 1: Core Engine\nParser · Linter · Token Budget · Simulator · Compiler"]
        CLI["Layer 2: CLI (tome)\ninit · check · probe · build · studio"]
        WEB["Layer 3: Local Web Studio (localhost)\nHealth · Live Lab · Roster & Web · Docs Sync"]
    end

    subgraph OUT["RisuAI Artifacts (dist/)"]
        JSON["V3 Card (.json) & Lorebook (.json)"]
        CHARX["Character Package (.charx)"]
        RISUM["RisuAI Module (.risum)"]
    end

    SSOT -->|"Read files"| CLI
    SSOT -->|"Read & watch"| WEB
    CLI -->|"Input snapshot"| CORE
    WEB -->|"Input snapshot"| CORE
    CORE --> CLI
    CORE --> WEB
    CLI --> OUT
    WEB -->|"Trigger Build / Preview"| OUT
```

상세 설계는 [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)를 참고하세요.

---

## 주요 기능 (3대 기둥)

1. **빌드 & 패키징 (`tome init`, `tome import`, `tome build`)**
   - 마크다운 + Frontmatter + CSS + 정규식 + 에셋 → RisuAI **V3 `.json`**, 에셋 포함 **`.charx`**, 모듈 **`.module.charx` / `.risum`** 원클릭 컴파일.
   - `tome init`: 새 봇 프로젝트 스캐폴딩 (`bot.yaml`, 폴더 컨벤션, `AGENTS.md`, `world/` 포함).
   - `tome import`: 기존 `.charx` · `.module.charx` · `.risum` · V3 `.json`을 Git-native 마크다운 프로젝트로 역임포트.
2. **검증 & 디버깅 (`tome check`, `tome probe`, `tome studio`)**
   - **정적 린터**: CBS `{{#when}}...{{/when}}` 짝 불일치, 미선언/미사용 토글 변수, 빈 키·1글자 키 오발동 위험, JS `RegExp` 컴파일 오류 탐지.
   - **토큰 예산 리포트 (`--tokenizer approx|o200k|cl100k`)**: 빠른 근사치뿐 아니라 OpenAI `o200k_base` / `cl100k_base` 정확한 BPE 토크나이저로 `alwaysActive` 고정 토큰 및 키워드 동시 발동 시나리오 분석.
   - **Live Lab & 통합 설정 (`⚙️ 설정`)**: Catppuccin Mocha 기본 테마(Latte / Midnight Slate 전환 지원), 통합 설정 화면(외관·토크나이저·AI API/로컬 CLI/프롬프트·MCP 가이드), 실시간 로어북 발동 시뮬레이션 및 CSS/HUD 핫리로드 렌더링.
3. **군상극 & 문서 워크플로우 (`Roster & Web`, `Docs Sync`, `Desktop`)**
   - 50인 이상 대규모 군상극용 세력별 매트릭스(로어북 항목 ↔ `world/` 참조 ↔ 토글 ↔ 초상화 ↔ 필수 섹션 체크) 및 `world/` 설정집 ↔ `bot/` 로어북 정합성 자동 감사.
   - Git Worktree 자동 감지 및 원클릭 스위처, **Tauri v2 데스크톱 번들 (Windows `.exe` / macOS `.dmg`)**.

---

## Orca / 다중 워크트리 연동 방식

TOME은 프로젝트 경로를 하드코딩하지 않습니다. 전역 링크(`npm link` / `pnpm link --global`) 후 **어느 봇의 어느 Orca worktree에서든** 실행할 수 있습니다.

```bash
# 방법 1: 봇 worktree 내부에서 실행 (현재 디렉토리의 bot.yaml 자동 인식)
cd /path/to/bot-worktree
tome check
tome build
tome studio

# 방법 2: TOME 개발 중 외부 봇 worktree를 지정해 실시간 테스트
tome studio --target /path/to/bot-worktree

# 방법 3: Docker 컨테이너 실행 (멀티아키텍처 amd64/arm64, 헤드리스 서버/NAS 권장)
docker run --rm -p 4173:4173 \
  -v /path/to/bot-repo:/workspace \
  -v ~/.tome:/home/node/.tome \
  ghcr.io/sallos725/tome:latest

# 방법 4: agy / Claude Code / Codex에 MCP 서버로 등록
agy mcp add tome -- tome mcp --target /path/to/bot-repo

# 방법 5: 새 프로젝트 생성 / 기존 카드·모듈 역임포트
tome init --target ./my-bot --name "My Bot"
tome import ./existing.charx --out ./imported-bot

# 방법 6: 데스크톱 앱 (.exe / .dmg)
# GitHub Actions "Desktop Bundles" 워크플로우(수동 실행 또는 v* 태그 푸시)에서 Windows .exe / macOS .dmg 아티팩트 다운로드
```

---

## 로드맵

- [x] **M1 — Core + CLI (afterglow 재현)**: `bot.yaml` 선언형 규칙 엔진(레거시 `heading-blocks` + frontmatter), 출처 추적(`tome explain`), 린터(`--json`), `tome probe`, V3 `.json`·`lorebook_export.json`·정규식 export, afterglow `4555357` 구조적 동등성 검증 통과
- [x] **M1.5 — 패키징 (`.charx` · `.module.charx` · 호환 `.risum`)**: AGPL-3.0 `rpack` 코덱 + 순수 TS 결정적 ZIP + CCv3 `.charx` / `kind: module` `.module.charx` 패키저(에셋·`x_meta`·내장 `module.risum`), CLI `--charx`/`--module-charx`/`--risum` 플래그, Studio 원클릭 패키지 다운로드([ADR-0010](./docs/adr/0010-charx-and-module-charx-packaging.md))
- [x] **M2 — Git-native 봇 제작 IDE (`tome studio`)**: 3단 제작 작업대(탐색기·편집기·상시 Live HUD/프로브 독), 최소 diff 역기록(카드 메타·로어북·퍼메·정규식 폼·CSS·토글), 드래그/줌 관계 캔버스, SSOT/ADR/Skills 거버넌스 허브, AI API 채팅·Diff 승인(키 로컬 격리 `~/.tome/`), Git 워킹트리 Diff·히스토리·원자적 커밋, 다중 프로젝트 스위처, 한국어 기본(`KO/EN`) i18n, CI + 멀티아키텍처 Docker ([ADR-0006](./docs/adr/0006-studio-authoring-ide-and-minimal-diff-writeback.md) ~ [ADR-0009](./docs/adr/0009-git-panel-workspace-registry-and-ci-container.md))
- [x] **M3 — 통합 설정·BPE 토크나이저·임포트·정합성 감사 & 데스크톱 번들**: Catppuccin Mocha 기본 테마 + 통합 `⚙️ 설정` 화면, `o200k`/`cl100k` 순수 JS BPE 토크나이저(`--tokenizer`), `tome init` 스캐폴딩 & `tome import`(`.charx`/`.module.charx`/`.risum`/V3 `.json`), `world/`↔`bot/` Docs Sync & 로스터 매트릭스, Git Worktree 스위처, Tauri v2 Windows `.exe` / macOS `.dmg` 번들 및 CI 워크플로우 ([ADR-0013](./docs/adr/0013-m3-settings-bpe-tokenizer-import-docs-sync-and-tauri-desktop.md))

상세 범위와 근거는 [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) §9를 참고하세요.

---

## 라이선스 & 크레딧

- **License**: [`GNU AGPL-3.0`](./LICENSE) (RisuAI 외부 앱에서의 RPack `.risum` 코덱 사용 조건 준수)
- **Third-Party Notices & Credits**: RisuAI RPack 및 원 제작자 허가로 내장된 `risu-devkit` RisuAI 문법 레퍼런스 안내는 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)를 참고하세요.
