# ADR-0013: M3 통합 설정(Catppuccin Mocha), BPE 토크나이저, 역임포트(`tome import`), Docs Sync 및 Tauri 데스크톱 번들(`.exe`/`.dmg`)

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [ADR-0001](./0001-pure-core-and-snapshot-io-boundary.md), [ADR-0003](./0003-cbs-partial-evaluator-and-pluggable-tokenizer.md), [ADR-0009](./0009-git-panel-workspace-registry-and-ci-container.md), [ADR-0010](./0010-charx-and-module-charx-packaging.md)

## Context

M1·M1.5·M2를 통해 TOME은 Docs-as-Code 컴파일러·`.charx`/`.module.charx` 패키저·AI/MCP 통합 Git-native IDE 기반을 완성했다. 실전 봇 제작·배포 단계(M3)에서 다음 5가지 요구사항을 하나로 정리해 완결한다:

1. **UI 완성도 & 통합 설정 화면**: 상단 바에 기능이 누적되면서 설정 동선이 분산되었고, 기본 다크 테마를 가독성과 장시간 편집 피로도가 우수한 **Catppuccin Mocha**로 개편하고 테마·언어·토크나이저·AI API/프롬프트·MCP 가이드를 한곳에 모은 전용 설정 화면이 필요하다.
2. **정밀 BPE 토크나이저**: [ADR-0003](./0003-cbs-partial-evaluator-and-pluggable-tokenizer.md)에서 플러그형 `Tokenizer` 경계를 설계해 두었으며, 이제 근사치(`approx`) 외에 실전 LLM 예산 산출용 **`o200k_base`(GPT-4o/5)** 및 **`cl100k_base`(GPT-4/Claude 기준)** BPE 토크나이저를 지원한다.
3. **CLI 스캐폴딩 & 역임포트 (`tome init` / `tome import`)**: 기존 RisuAI `.charx` / `.module.charx` / V3 `.json` 봇을 수동 분해 없이 한 번에 `bot.yaml` + 마크다운 + `assets/` Git 프로젝트로 전환할 수 있어야 한다.
4. **군상극 정합성 감사 (`Docs Sync` + Roster 매트릭스) & Git Worktree 전환**: `world/` 설정집 ↔ `bot/` 로어북·토글·에셋·필수 섹션 간 누락을 표로 감사하고, `git worktree list` 기반 워크트리 원클릭 전환을 지원한다.
5. **네이티브 데스크톱 앱 번들 (Windows `.exe` + macOS `.dmg`)**: 터미널 없이 데스크톱에서 바로 실행할 수 있도록 Tauri v2 경량 래퍼를 제공한다.

## Decision

1. **Catppuccin Mocha 기본 테마 + 통합 `⚙️ 설정` 화면 (`SettingsView`)**:
   - CSS 변수 토큰(`data-theme`)으로 `catppuccin-mocha`(기본), `catppuccin-latte`(라이트), `midnight-slate`(기존 다크) 3종 테마와 편집기 글꼴 크기를 `localStorage`에 저장한다.
   - `SettingsView`에서 **외관/일반 · 토크나이저 · AI 연결/프롬프트 · MCP 연동**을 탭으로 통합한다(상단 `🔑 AI` / `⚙️ 설정`에서 즉시 접근).
2. **순수 JS BPE 토크나이저 (`js-tiktoken`, 지연 캐시 로드)**:
   - `@tome/core`에 `getTokenizer(kind: 'approx' | 'o200k' | 'cl100k')`를 추가한다. WASM/네이티브 바인딩이 없는 순수 JS `js-tiktoken`을 사용해 Node·Docker·Windows·macOS·브라우저에서 동일하게 동작하며, 최초 요청 시에만 인코더를 초기화·캐시한다.
   - CLI(`tome check --tokenizer`, `tome probe --tokenizer`)와 Studio 설정(`/api/settings`)에서 토크나이저를 실시간 전환한다.
3. **순수 역임포터 (`@tome/core/src/importer.ts`) + `tome init` / `tome import`**:
   - 코어에 `importRisuPackageToFiles(input)` 순수 함수를 구현해 `.charx`, `.module.charx`, V3 `.json`을 `bot.yaml`, `bot/*.md`, `bot/first_messages/*.md`, `bot/lorebook/*.md`(frontmatter), `bot/scripts/01-regex.yaml`, `bot/triggers/main.lua`, `assets/...`, `AGENTS.md` 맵으로 변환한다(파일시스템 I/O는 CLI가 담당, ADR-0001 준수).
4. **순수 정합성 분석기 (`@tome/core/src/docs-sync.ts`) + `listGitWorktrees`**:
   - `analyzeDocsSync(ir, worldFiles)`가 각 로어북 엔트리의 폴더/세력, 토글 연결, 에셋 참조, `world/` 문서 언급 횟수, 미매칭 에셋/토글을 집계해 `RosterMatrixRow[]`와 `DocsSyncReport`를 생성한다.
   - `git-service.ts`에 `listGitWorktrees(targetDir)`(`git worktree list --porcelain`)를 추가해 `WorkspaceSwitcherModal`에서 같은 레포의 Orca 워크트리를 1클릭 전환한다.
5. **Tauri v2 데스크톱 앱 (`apps/desktop/`) + `.github/workflows/desktop.yml`**:
   - Tauri v2 Rust 셸이 앱 번들 리소스의 TOME Studio(`node` 사이드카 + 번들된 `@tome/cli`/`@tome/studio` dist)를 `127.0.0.1`의 사용 가능한 랜덤 포트로 기동하고, 준비 완료 시 네이티브 WebView를 해당 URL로 이동한다. 종료 시 자식 서버를 정리한다.
   - `.github/workflows/desktop.yml`에서 `windows-latest`(NSIS `.exe`)와 `macos-latest`(Apple Silicon `aarch64` `.dmg`)만 빌드해 GitHub Actions 아티팩트 및 릴리스 자산으로 생성한다(Intel macOS `x86_64`는 레거시로 제외).

## Consequences

### 긍정적 영향
- TOME의 M1 → M1.5 → M2 → M3 전 로드맵이 완성되며, 기존 RisuAI 봇의 Git 마이그레이션(`tome import`)부터 50인 군상극 감사(`Docs Sync`), 정밀 BPE 토큰 예산(`o200k`/`cl100k`), 네이티브 데스크톱 실행(`.exe`/`.dmg`)까지 단일 일관 아키텍처로 통합된다.
- `@tome/core`는 여전히 `node:*` I/O 없이 100% 순수 TypeScript를 유지한다.

### 트레이드오프 및 유의사항
- `js-tiktoken`의 `o200k_base` / `cl100k_base` BPE 랭크 데이터는 최초 로드 시 메모리(~20~40MB)를 사용하므로 기본값은 초고속 `approx`를 유지하고 사용자가 필요 시 정밀 모드로 전환한다.
- 데스크톱 번들(`.exe`/`.dmg`)은 macOS 공증(Apple Developer ID) 및 Windows EV 코드 서명 시크릿이 없을 경우 비서명 로컬 테스트용 설치 파일로 생성된다(추후 시크릿 추가만으로 서명 확장 가능).
