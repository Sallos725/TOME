# ADR-0008: AI 제작 채팅, 로컬 API 자격증명 격리 및 Diff 하이라이트 승인 게이트

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`AGENTS.md`](../../AGENTS.md), [`ADR-0006`](./0006-studio-authoring-ide-and-minimal-diff-writeback.md), [`ADR-0007`](./0007-ssot-docs-governance-and-ai-api-layer.md)

## Context

TOME Studio를 **AI API가 연결된 Git-native 봇 제작 IDE**로 발전시키려면 사용자가 Studio 안에서 직접 다음 작업을 수행할 수 있어야 합니다.

1. `AGENTS.md`·`docs/adr/`·`world/`뿐 아니라 `skills.md` / `.agents/skills/**/SKILL.md` 같은 스킬 지침까지 함께 탐색·편집하고 AI 컨텍스트로 전달.
2. OpenAI 호환(OpenAI·OpenRouter·로컬 Ollama/vLLM 등)·Anthropic·Google Gemini API를 연결·테스트.
3. 채팅창에서 봇/로어북/CSS/정규식 수정을 요청하고, **AI가 제안한 변경사항을 적용 전에 줄 단위 빨강/초록 Diff 하이라이트와 `tome check` 사전 검증 결과로 한눈에 검토한 뒤 승인/거절**.
4. 적용된 AI/스튜디오 수정 이력을 하이라이트 뷰로 언제든 다시 확인.

## Decision

1. **스킬 문서 자동 탐지 및 스캐폴딩**:
   - `discoverGovernanceDocs`가 `skills.md`, `SKILLS.md`, `.agents/skills/**/*.md`, `skills/**/*.md`, `docs/skills/**/*.md`를 자동 수집해 `docs.skillDocs`로 노출합니다.
   - `POST /api/create/skills-doc`로 봇 전용 `skills.md` 템플릿 생성을 지원합니다.

2. **로컬 자격증명 격리 (`packages/studio/src/server/ai-config.ts`)**:
   - API 설정(프로바이더, Base URL, 모델, API 키, 기본 온도)은 대상 봇 저장소가 아닌 머신 로컬 경로 `~/.tome/ai-config.json`(권한 `0600`, 테스트 시 `TOME_CONFIG_DIR` 오버라이드)에만 저장합니다.
   - HTTP API(`GET /api/ai/config`)는 API 키 원문을 브라우저에 재노출하지 않고 `hasApiKey: boolean`과 마스킹 힌트(`****abcd`)만 반환합니다.

3. **무의존성 표준 `fetch` 프로바이더 어댑터 (`packages/studio/src/server/ai-provider.ts`)**:
   - `@tome/core`는 계속 순수하게 유지하며, Studio 서버에서만 Node 22 내장 `fetch`로 `openai-compatible` · `anthropic` · `gemini` API를 호출합니다.
   - AI 응답에서 구조화된 편집 제안 블록(`<<<TOME_EDIT path="..." >>> ... <<<END_TOME_EDIT>>>`)을 파싱해 파일별 제안 목록으로 추출합니다.

4. **2단계 Diff 하이라이트 & Dry-run 검증 게이트 (`packages/studio/src/server/diff.ts`)**:
   - AI가 제안한 파일 변경은 **절대 디스크에 즉시 쓰지 않습니다.**
   - 서버가 기존 파일과 제안 내용 사이의 LCS 줄 단위 Diff(`added` / `removed` / `context`, `+N / -M`)를 계산하고, 제안 내용을 메모리 내 `WorkspaceSnapshot`에 합성해 `@tome/core`의 `compileProject`로 **사전 검증(dry-run `tome check`)**을 수행합니다.
   - 사용자가 UI에서 하이라이트된 Diff와 사전 검증 결과를 확인하고 파일별 체크박스로 승인(`POST /api/ai/apply`)할 때만 `assertInsideWorkspace`를 거쳐 디스크에 기록합니다.
   - 승인된 변경과 Studio 편집 내역은 서버의 최근 변경 이력 버퍼(`/api/changes`)에 Diff와 함께 기록되어 "변경 하이라이트" 탭에서 언제든 한눈에 검토할 수 있습니다.

## Consequences

- **장점**:
  - API 키가 봇 Git 저장소에 실수로 커밋될 위험이 구조적으로 차단됩니다.
  - AI 환각으로 인한 CBS/토글/매니페스트 깨짐을 파일 적용 전에 Diff + `tome check`로 사전에 잡아낼 수 있습니다.
  - 무거운 외부 LLM SDK 없이 Node 22 표준 `fetch`만으로 주요 3대 API 계열과 로컬 OpenAI 호환 서버를 모두 지원합니다.
- **트레이드오프**:
  - 최근 변경 이력(`/api/changes`)은 서버 메모리 버퍼로 유지되므로 Studio 재시작 시 초기화됩니다(영구 이력은 Git이 SSOT로 담당).
