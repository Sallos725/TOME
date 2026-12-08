# ADR-0014: TOME 내장 RisuAI 핵심 문법 치트시트 (`includeBuiltInRisuSpec`)

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [ADR-0008](./0008-ai-authoring-chat-local-credentials-and-diff-review.md), [ADR-0011](./0011-custom-system-prompt-endpoint-and-vertex-ai.md)

## Context

TOME Studio의 내장 AI 어시스턴트를 사용해 RisuAI 캐릭터 카드·로어북·모듈을 편집할 때, 모델이 프로젝트 `AGENTS.md` / `skills.md`만으로는 RisuAI 고유의 문법 제약(CBS `{{#when}}`, `setvar`의 정규식 OUT 미동작, 로어북 `@@depth`/`@@dont_activate` 최상단 배치, 정규식 `flag` 단수형, 커스텀 토글 그룹 `=그룹명=group`..`==groupEnd` 등)을 놓치는 경우가 있다.

외부 스킬팩(예: `risu-devkit`)을 저장소에 통째로 복붙 내장하는 방안도 검토했으나, 다음과 같은 이유로 **자체 작성한 경량 핵심 스펙 치트시트만 기본 내장**하기로 했다:

1. 외부 스킬팩은 원 제작자 라이선스/크레딧 합의가 선행되어야 하며, TOME 공개 저장소의 저작권 청결성을 유지해야 한다.
2. 외부 스킬팩의 비-Git 수동 작업 규칙(수동 `백업/` 폴더 생성, `build.ps1` 금지 등)은 Git + Diff 승인 기반인 TOME 워크플로우와 충돌할 수 있다.
3. 대용량 레퍼런스 전체를 매 턴 주입하면 컨텍스트 토큰 부담이 커진다.

## Decision

1. **`packages/studio/src/server/risuai-spec.ts`에 TOME 자체 작성 `TOME_BUILTIN_RISUAI_SPEC` 내장 (~750 토큰)**:
   - CBS 문법, 로어북 데코레이터(`@@depth`, `@@role`, `@@dont_activate`, `@@exclude_keys` 등), 정규식 `customScripts`(`flag` 단수형, `editprocess` 등), 커스텀 토글 그룹(`=그룹명=group`..`==groupEnd`), 기본변수(`키=값`), CSS 스코핑, `.charx`/`.module.charx` 패키징 핵심만 간결히 정리한다.
2. **명시적 ON/OFF 토글 (`includeBuiltInRisuSpec`, 기본값 `true`)**:
   - `~/.tome/ai-config.json`에 `includeBuiltInRisuSpec` 불리언 설정을 영속화하고, AI 설정 화면(`AiSettingsModal`) 및 실시간 채팅 시스템 프롬프트 드로어(`AiChatPanel`)에서 `ON`/`OFF` 토글 및 치트시트 원문 미리보기를 제공한다.
   - `full-raw` 모드에서도 사용자가 원할 경우 `{{RISUAI_SPEC}}` 플레이스홀더로 원하는 위치에 삽입할 수 있게 지원한다.
3. **원 제작자 허가 기반 `risu-devkit` 심화 문법 레퍼런스 10종 온디맨드 번들 (`packages/studio/skills/risu-devkit/`)**:
   - `risu-devkit` 원 제작자의 명시적 허가를 받아 순수 RisuAI 문법 마크다운 문서 10종(`cbs-quick-ref.md`, `lorebook.md`, `regex.md`, `module.md`, `character-fields.md`, `core-patterns.md`, `html-css.md`, `lua.md`, `triggers.md`, `interop.md`)만 선별 내장한다(비-Git 수동 백업 규칙 `SKILL.md`·`assets/build.ps1` 및 Python `scripts/` 제외).
   - 기본값은 빈 배열(`selectedRisuRefs: []`)로 토큰 오버헤드를 0으로 유지하고, 사용자가 AI 설정 또는 채팅 프롬프트 드로어에서 필요한 주제만 체크(전체 선택 및 문서 원문 미리보기 포함)해 시스템 프롬프트에 선택 주입한다.
   - 데스크톱 번들에서도 `TOME_STUDIO_SKILLS_DIR` 환경변수로 동일하게 접근하며, 크레딧 및 RPack AGPL-3.0 라이선스 고지는 루트 `LICENSE`와 `THIRD_PARTY_NOTICES.md`에 명시한다.

## Consequences

### 긍정적 영향
- 별도 스킬 설치가 없는 신규 사용자·데스크톱 앱 환경에서도 AI가 첫 대화부터 정확한 RisuAI 문법으로 로어북·정규식·토글을 제안한다.
- 저작권·라이선스 리스크와 비-Git 워크플로우 충돌 없이 ~750 토큰 수준의 가벼운 오버헤드만 유지하며, 필요 시 1클릭으로 끌 수 있다.

### 트레이드오프
- Lua 트리거 상세 API나 플러그인 API v3 등 방대한 세부 스펙은 포함하지 않으므로, 프로젝트별 세부 지침은 기존처럼 저장소 내부 `skills.md` 또는 `.agents/skills/`에 작성해 자동 컨텍스트 번들로 주입한다.
