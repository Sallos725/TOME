# ADR-0007: SSOT · ADR · AGENTS.md 거버넌스 워크스페이스와 향후 AI API 제작 계층

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`AGENTS.md`](../../AGENTS.md), [`ADR-0001`](./0001-pure-core-and-snapshot-io-boundary.md), [`ADR-0006`](./0006-studio-authoring-ide-and-minimal-diff-writeback.md)

## Context

대규모 봇 프로젝트(예: `afterglow`)의 진실의 원천(SSOT)은 `bot/` 로어북 파일만이 아니라, 다음 거버넌스·설계 문서들을 모두 포함합니다.

1. **`AGENTS.md` / `CLAUDE.md` / `GEMINI.md`**: 이 봇을 제작·수정할 때 사람과 AI가 반드시 지켜야 하는 작성 지침, 필수 섹션, 네이밍·토글 규칙.
2. **`docs/adr/*.md`**: 세계관 규칙, 토글 구조, HUD 포맷, 캐릭터 설계 등의 중대한 결정을 기록하는 ADR.
3. **`world/**/*.md`**: 봇 로어북의 원천이 되는 설정집(World Bible), 군상극 로스터, 기획 메모.

또한 TOME의 궁극적 목표는 **외부 LLM API를 연결한 Git-native AI 봇 제작 IDE**입니다. AI가 봇을 생성·수정할 때 일관성과 품질을 보장하려면, Studio 안에서 `AGENTS.md`·`docs/adr/`·`world/` 문서를 직접 열람·갱신하고 이를 AI 컨텍스트의 기준점으로 삼을 수 있어야 합니다.

## Decision

1. **Studio 내 1급 시민(First-class) SSOT·거버넌스 워크스페이스**:
   - Studio 서버는 대상 봇 저장소에서 `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, `docs/adr/**/*.md`, `world/**/*.md`, `README.md`/`docs/*.md`/`analysis/**/*.md`를 자동 탐지해 탐색기와 전용 허브에 노출합니다.
   - Studio에서 마크다운 실시간 분할 미리보기와 `Ctrl+S` 직접 저장을 지원합니다.
   - **`+ 새 ADR 작성`**: `docs/adr/NNNN-<slug>.md` 번호를 자동 채번하고 표준 템플릿(Context / Decision / Consequences)으로 즉시 생성합니다.
   - **`+ AGENTS.md 생성`**: 대상 봇 저장소에 `AGENTS.md`가 없을 때 TOME CLI(`tome check --json`, `tome probe`, `tome build`), SSOT 규칙, ADR 작성 원칙을 담은 표준 템플릿을 스캐폴딩합니다.
   - **AI 컨텍스트 번들**: `AGENTS.md` + ADR 요약 + 카드/폴더 구조를 즉시 복사 가능한 컨텍스트 패키지로 조합해 외부 에이전트나 향후 내장 AI API에 일관된 지침을 제공합니다.

2. **향후 AI API 연동 계층의 비타협 가드레일**:
   - `@tome/core`는 계속 순수 TypeScript로 유지하며 LLM SDK나 네트워크 호출에 의존하지 않습니다.
   - 향후 AI 제작 기능은 별도 어댑터 계층(예: `@tome/ai` 또는 Studio 서버 AI 라우트)으로 분리합니다.
   - **비밀키 격리**: API 키·엔드포인트 설정은 로컬 머신 환경변수 또는 사용자 홈 설정(`~/.tome/`)에만 보관하며, 대상 봇 Git 저장소(`bot.yaml`, `bot/`, `world/`)에 절대 기록하지 않습니다.
   - **검증 게이트**: AI가 생성한 모든 변경은 직접 덮어쓰지 않고 **최소 diff 미리보기 + `tome check` 정적 검증 통과 확인** 후 사용자 승인으로 디스크에 반영합니다.

## Consequences

- **장점**:
  - 봇 제작자와 AI 에이전트가 동일한 `AGENTS.md`·`docs/adr/`·`world/` 문서를 Studio 안에서 보고 갱신하며 정합성을 유지할 수 있습니다.
  - 향후 LLM API를 연결할 때 프롬프트 컨텍스트 조립, 비밀키 보안, diff 승인 흐름의 아키텍처 경계가 미리 확립됩니다.
- **트레이드오프**:
  - Studio가 `bot/` 외부의 루트 마크다운(`AGENTS.md`, `world/`, `docs/`)도 읽고 쓰게 되므로, [ADR-0006](./0006-studio-authoring-ide-and-minimal-diff-writeback.md)의 `assertInsideWorkspace` 경로 격리와 `.git/` 보호를 모든 문서 쓰기 경로에 일관되게 강제해야 합니다.
