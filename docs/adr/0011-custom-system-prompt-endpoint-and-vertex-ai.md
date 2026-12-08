# ADR-0011: 커스텀 시스템 프롬프트, Custom Endpoint 및 Google Vertex AI 지원

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [ADR-0008](./0008-ai-authoring-chat-local-credentials-and-diff-review.md), [AGENTS.md](../../AGENTS.md)

## Context

[ADR-0008](./0008-ai-authoring-chat-local-credentials-and-diff-review.md)에서 도입한 AI 제작 채팅 계층은 다음 세 가지 실사용 제약을 가지고 있었다:

1. **고정된 시스템 프롬프트**: `buildAuthoringSystemPrompt()`가 `packages/studio/src/server/ai-provider.ts`에 하드코딩되어 있어, 제작자가 대화 도중 문체·서사 방향·작업 규칙을 조정하거나 자신만의 프롬프트로 교체할 수 없었다.
2. **프록시/게이트웨이 엔드포인트 유연성 부족**: `openai-compatible`은 항상 `${baseUrl}/chat/completions`를 강제 조합하므로, 임의 경로를 쓰는 사설 프록시, Cloudflare AI Gateway, Azure OpenAI, 커스텀 헤더가 필요한 사내/개인 게이트웨이 연결이 어려웠다.
3. **Google Cloud Vertex AI 미지원**: RisuAI 봇 제작자들이 자주 사용하는 Vertex AI(Service Account `.json` 키 기반 OAuth2 인증, 리전/`global` 엔드포인트, Vertex Gemini 및 Vertex Claude `rawPredict`)를 직접 연결할 수 없었다.

## Decision

1. **계층형 커스텀 시스템 프롬프트 + 통짜 편집 + Post(PHI) 프롬프트 (설정 기본값 + 채팅 중 실시간 오버라이드)**:
   - `~/.tome/ai-config.json`에 `customSystemPrompt`, `systemPromptMode` (`'append' | 'prepend' | 'replace' | 'full-raw'`), `includeEditProtocol` (`boolean`, 기본 `true`), `postHistoryPrompt` (`string`)를 저장한다.
   - `append` / `prepend` 모드: 기본 TOME 제작 어시스턴트 지침 뒤 또는 앞에 사용자 커스텀 프롬프트를 배치한다.
   - `replace` 모드: 기본 페르소나 문구를 사용자 커스텀 프롬프트로 대체하되, `includeEditProtocol: true`이면 `<<<TOME_EDIT path="...">>>` 프로토콜을 자동 유지한다.
   - `full-raw` (통짜 직접 편집) 모드: 사용자가 전체 시스템 프롬프트를 100% 원문 제어한다. `{{WORKSPACE_CONTEXT}}` 플레이스홀더를 포함하면 원하는 위치에 워크스페이스 컨텍스트가 치환되며, UI의 **"기본 통짜 프롬프트 불러오기"** 버튼으로 기본 전문을 즉시 복사해 수정할 수 있다.
   - `postHistoryPrompt` (Post / PHI): 대화 히스토리 맨 끝(OpenAI 계열은 말미 `system` 메시지, Anthropic/Gemini 계열은 마지막 `user` 턴 말미, Local CLI는 `=== POST-HISTORY INSTRUCTIONS ===` 블록)에 주입해 긴 대화에서도 문체·규칙 준수력을 높인다.
   - AI 채팅 패널(`AiChatPanel`)의 접이식 **"시스템 프롬프트"** 패널에서 대화 중에도 System / Post 프롬프트와 모드를 즉시 수정·저장할 수 있다.
2. **`custom-endpoint` 프로바이더 및 전 프로바이더 공용 `customBodyJson` 추가**:
   - `baseUrl`을 전체 엔드포인트 URL 그대로 호출한다(경로 강제 조합 없음).
   - 페이로드 포맷 `customEndpointFormat`: `'openai' | 'anthropic' | 'gemini'` 선택 지원.
   - `customHeaders: Record<string, string>` 지원 — `~/.tome/ai-config.json`(`0600`)에만 저장하고, 브라우저용 `AiPublicConfig`에는 헤더 키와 마스킹 힌트만 노출한다(시크릿 비노출).
   - `customBodyJson: string`: 전 프로바이더(`openai-compatible`, `anthropic`, `gemini`, `vertex-ai`, `custom-endpoint`) 요청 페이로드에 재귀 Deep-Merge되는 선택적 JSON 객체(`{ ... }`)를 지원한다(`thinking`, `reasoning_effort`, `generationConfig.thinkingConfig`, `safetySettings` 등). `__proto__`/`constructor`/`prototype` 키는 병합 단계에서 차단한다.
3. **`vertex-ai` 프로바이더 추가 (외부 SDK 의존성 0개)**:
   - **인증 모드 2종**:
     - `service-account` (기본): Google Cloud Service Account JSON 파일 업로드 또는 붙여넣기. `client_email`, `private_key`, `project_id`, `token_uri`를 파싱 검증해 `~/.tome/ai-config.json`(`0600`)에 로컬 격리 저장하며, `private_key`는 **절대** 클라이언트로 반환하지 않는다(`hasVertexServiceAccount`, `vertexClientEmail`, `vertexProjectId`만 노출). Node.js 내장 `node:crypto`(`RSA-SHA256`)로 OAuth2 JWT assertion을 서명해 `token_uri`에서 단기 Bearer `access_token`을 교환·메모리 캐시한다.
     - `api-key`: Vertex AI Express API Key 또는 사전 발급된 Bearer 토큰 직접 입력.
   - **엔드포인트 및 모델 자동 라우팅**:
     - `vertexLocation === 'global'` → `https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/publishers/{publisher}/models/{model}:{action}`
     - 그 외 리전(예: `us-central1`, `asia-northeast3`) → `https://{location}-aiplatform.googleapis.com/v1/projects/{project}/locations/{location}/publishers/{publisher}/models/{model}:{action}`
     - 모델명이 `claude`로 시작하면 `publishers/anthropic` + `:rawPredict`(`anthropic_version: "vertex-2023-10-16"`), 그 외에는 `publishers/google` + `:generateContent`를 자동 사용한다. 사용자 지정 `baseUrl`이 있으면 해당 베이스 URL로 오버라이드한다.

## Consequences

### 긍정적 영향
- 제작자가 대화 중에도 시스템 프롬프트를 즉각 튜닝하면서 Diff 승인 워크플로우를 유지할 수 있다.
- `@google-cloud/vertexai` 같은 거대한 SDK 의존성을 추가하지 않고 Node.js 내장 `node:crypto` + 표준 `fetch`만으로 Vertex AI Service Account JSON 인증을 깔끔하게 구현한다.
- 모든 비밀 정보(`apiKey`, `customHeaders` 값, `vertexServiceAccount.private_key`)는 `~/.tome/ai-config.json`(`0600`)에 엄격히 격리되며 봇 Git 저장소나 브라우저 응답으로 유출되지 않는다.

### 트레이드오프 및 유의사항
- Service Account JSON 인증 시 로컬 머신의 시스템 시계가 Google OAuth2 서버와 크게 어긋나 있으면(`iat`/`exp` 검증 실패) 토큰 교환이 거부될 수 있다.
- `custom-endpoint`의 경우 사용자가 경로(`/v1/chat/completions` 등)를 포함한 전체 URL을 명시해야 한다(안내 플레이스홀더로 명확히 표시).
