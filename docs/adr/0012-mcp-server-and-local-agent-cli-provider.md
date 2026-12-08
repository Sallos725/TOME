# ADR-0012: TOME MCP 서버 (`tome mcp`) 및 Studio Local Agent CLI 프로바이더 (`agy`/`claude`/`codex`/`gemini`)

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [ADR-0001](./0001-pure-core-and-snapshot-io-boundary.md), [ADR-0008](./0008-ai-authoring-chat-local-credentials-and-diff-review.md), [ADR-0011](./0011-custom-system-prompt-endpoint-and-vertex-ai.md)

## Context

TOME은 `@tome/core`의 순수 컴파일·린트·시뮬레이션 엔진 위에 CLI와 Studio IDE를 제공한다. 하지만 실전 봇 제작 워크플로우에서는 다음 두 가지 양방향 에이전트 연동 수요가 크다:

1. **에이전트 → TOME (`tome mcp`)**: 사용자가 `agy`, Claude Code, Codex, Cursor 같은 AI 코딩 에이전트 세션에서 TOME을 사용할 때, 매번 셸 출력을 파싱하는 대신 **표준 Model Context Protocol (MCP)** 도구로 `check`, `explain`, `probe`, `preview_regex`, `build`, `get_context`를 구조화된 JSON으로 호출할 수 있어야 한다.
2. **TOME Studio → 로컬 에이전트 CLI (`local-cli`)**: 사용자가 별도의 OpenAI/Anthropic/Vertex API 키 과금 없이, 이미 로컬 머신에 로그인해 둔 구독형 코딩 에이전트 CLI(`agy`, `claude`, `codex`, `gemini`)를 Studio 웹 채팅창의 백엔드로 바로 호출하고 싶어한다.

## Decision

### 1. 무의존성 표준 stdio MCP 서버 (`tome mcp [--target <dir>]`)
- `@tome/cli`에 `packages/cli/src/mcp.ts`를 추가하고, 외부 MCP SDK 의존성 없이 **UTF-8 줄바꿈 구분 JSON-RPC 2.0 stdio 프로토콜**(MCP `2024-11-05` / `2025-03-26` 호환)을 구현한다.
- stdout은 순수 JSON-RPC 메시지만 출력하고, 진단 로그는 stderr로만 출력한다.
- 노출 도구 6종 (모든 도구는 선택적 `targetDir` 오버라이드를 지원해 단일 전역 등록으로 여러 워크트리를 검사 가능):
  - `tome_check`: 정적 린트·진단 요약·토큰 예산 리포트
  - `tome_explain`: 로어북 엔트리 ID/제목 기준 출처(provenance)·최종 필드 조회
  - `tome_probe`: 대화 문장·토글·변수 기반 로어북 발동 및 토큰 추정 시뮬레이션
  - `tome_preview_regex`: RisuAI 정규식(`editdisplay`/`editoutput` 등) + CSS 스코핑/XSS 샌드박스 시뮬레이션
  - `tome_build`: `.json`, `.charx`, `.module.charx`, `.risum` 원자적 빌드 발행
  - `tome_get_context`: 대상 저장소의 `AGENTS.md`, `skills.md`/`.agents/skills/*/SKILL.md`, `docs/adr/*.md`, `world/*.md` 컨텍스트 번들 반환

### 2. Studio `local-cli` 프로바이더 (`agy` / `claude` / `codex` / `gemini` / `custom`)
- `AiProviderKind`에 `'local-cli'`를 추가하고 `~/.tome/ai-config.json`(`0600`)에 로컬 전용 설정(`cliPreset`, `cliCommand`, `cliArgs`, `cliMode`, `cliTimeoutSec`)을 저장한다.
- **안전 실행 경계**:
  - 모든 CLI 호출은 `spawn(cmd, args, { cwd: targetDir, shell: false })`로 실행해 셸 인젝션을 원천 차단하고, 긴 프롬프트(시스템 프롬프트 + 워크스페이스 컨텍스트 + 대화 내역)는 `stdin`으로 전달해 OS `ARG_MAX` 한계를 회피한다.
  - 실행 타임아웃(`cliTimeoutSec`, 기본 180초, 최대 600초) 초과 시 자식 프로세스를 안전하게 종료한다.
- **2가지 실행 모드**:
  - `propose-only` (기본·권장): 읽기 전용/플랜 모드 플래그(`agy --mode plan`, `claude --permission-mode plan`, `codex --sandbox read-only`, `gemini --approval-mode plan`)로 실행해 `<<<TOME_EDIT>>>` Diff 제안을 받아 Studio의 Diff 하이라이트 + `tome check` 드라이런 승인 게이트를 거친다.
  - `direct-edit` (선택): 편집 허용 플래그(`agy --mode accept-edits`, `claude --permission-mode acceptEdits`, `codex --full-auto`, `gemini --approval-mode auto_edit`)로 워크스페이스를 직접 수정하고, 실행 직후 Studio 상태를 새로고침해 `chokidar`·Git Diff 패널에 즉시 반영한다.
- **호스트 CLI 자동 감지 (`GET /api/ai/cli-detect`)**:
  - `agy`, `claude`, `codex`, `gemini`의 `PATH` 설치 여부를 확인해 설정 모달에서 설치 배지와 원클릭 프리셋 선택을 제공한다.

## Consequences

### 긍정적 영향
- **양방향 AI 생태계 통합**: `agy mcp add tome -- tome mcp`로 TOME을 `agy`에 물릴 수도 있고, 반대로 TOME Studio 안에서 `agy -p`를 API 키 없이 부를 수도 있다.
- **의존성 최소화**: `@tome/core` 순수성과 전체 패키지의 가벼운 의존성 트리를 그대로 유지한다.
- **보안 경계 유지**: `shell: false` 고정, 기본값 `propose-only` 안전 모드, 로컬 `~/.tome/` 격리 원칙을 준수한다.

### 트레이드오프 및 유의사항
- Docker 컨테이너 환경에서 `local-cli`를 쓰려면 호스트의 에이전트 CLI 바이너리와 로그인 세션이 컨테이너 내부에서 접근 가능해야 한다(로컬/Tailscale 네이티브 실행에서 가장 매끄럽게 동작).
- `local-cli`는 HTTP 스트리밍 대신 턴 완료 시 응답을 반환하므로, 긴 작업 시 적절한 타임아웃(`cliTimeoutSec`) 설정이 필요하다.
