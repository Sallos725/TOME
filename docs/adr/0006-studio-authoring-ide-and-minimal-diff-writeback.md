# ADR-0006: Studio 3단 제작 IDE 전환, 최소 Diff 역기록(Write-back) 및 한국어 기본 i18n

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) §0.3·§8, [`AGENTS.md`](../../AGENTS.md), [`ADR-0004`](./0004-studio-frontend-stack-and-revision-sync.md)

## Context

M2 초기 MVP는 읽기 전용 진단/프로브 대시보드 형태로 구현되었으나, 실제 사용자 피드백에서 "봇 제작툴이 아니라 빌드/검사 도구처럼 느껴진다"는 문제와 "기본 UI 언어가 한국어(또는 언어 선택 가능)였으면 좋겠다"는 요구가 제기되었습니다.

`AGENTS.md` 가드레일 #1은 다음과 같이 규정합니다:
> "Any future UI editing feature MUST write clean, minimal, diff-friendly edits back to the target files and never silently rewrite unrelated formatting."

따라서 내부 DB를 도입하지 않고 **Git/마크다운 파일시스템 SSOT를 유지한 채**, Studio를 직접 편집·생성·미리보기가 가능한 3단 제작 IDE로 발전시키기 위한 역기록(Write-back) 계약을 정의할 필요가 있습니다.

## Decision

1. **최소 Diff 역기록(Minimal-diff Write-back) 엔진 (`packages/studio/src/server/writeback.ts`)**:
   - **경로 격리**: 모든 쓰기 경로는 `path.resolve(targetDir, relPath)` 후 `targetDir` 내부인지 검증해 경로 탈출(`..`)을 원천 차단합니다.
   - **`frontmatter` 엔트리 수정**: YAML frontmatter 구간(`---`..`---`)의 변경된 필드만 갱신하고, 변경되지 않은 사용자 정의 메타데이터(`faction` 등)와 본문 줄바꿈 스타일을 보존합니다.
   - **`heading-blocks` 엔트리 수정 (외과적 구간 패치)**: `entry.origin.startLine..endLine` 구간만 교체합니다. 같은 파일의 형제 블록, 상단 묶음 제목(`ignoreHeadings`), 파일 내 다른 주석은 **바이트 단위로 전혀 건드리지 않습니다.**
   - **`whole-file` 및 일반 텍스트 자산 (`Main_Description.md`, `Style.css`, `Toggles.md`, `first_messages/*.md`, `Creator_Notes.html`, `scripts/*.yaml`)**: 대상 파일 원문을 직접 편집·저장합니다.
   - **규칙 강제(`sourceForce`/`ruleForce`) 존중**: `bot.yaml`의 `force`로 덮어쓰여지는 필드는 UI에서 읽기 전용(출처 배지 표시)으로 안내해 저장해도 반영되지 않는 혼란을 막습니다.
   - **신규 생성**: `frontmatter` 소스는 지정 폴더에 새 `.md` 파일을 생성하고, `heading-blocks` 소스는 대상 파일 끝에 표준 블록을 깔끔하게 추가합니다.

2. **3단 제작 IDE 레이아웃 (`packages/studio/src/web/`)**:
   - **좌측 봇 탐색기**: 카드 메타·설명·노트, 퍼스트 메시지, 로어북 폴더/엔트리 트리(+ 새 엔트리), 토글, 정규식, CSS, 군상극/관계망 뷰.
   - **중앙 작업대**: 선택한 항목의 즉시 편집기(`Ctrl+S` 저장, 미저장 표시) + 원문/래핑 결과/출처 보조 탭.
   - **우측 상시 Live 프리뷰 독**(접기/펼치기): 실시간 HUD·CSS 샌드박스 프리뷰와 키워드 발동 프로브를 편집하면서 바로 확인.
   - **하단 문제(Problems) & 토큰 예산 드로어**(접기/펼치기): 진단 목록과 빌드 로그를 필요할 때만 열어 작업 공간을 확보.

3. **한국어 기본 i18n + 언어 전환 (`KO / EN`)**:
   - 기본 UI 언어를 **한국어(`ko`)**로 설정하고, 상단 헤더에 `한국어 / English` 전환 버튼을 제공합니다(사용자 선택은 `localStorage`에 저장).

## Consequences

- **장점**:
  - 내부 DB 없이도 Dusk-Studio/Obsidian에 준하는 직접 제작 워크플로우를 제공하면서 Git diff가 깔끔하게 유지됩니다.
  - 한국어 기본 UI와 즉시 전환 가능한 영어 UI로 접근성이 크게 개선됩니다.
- **트레이드오프**:
  - `heading-blocks` 파일의 다중 블록 편집 시 같은 파일의 줄 번호가 변동되므로, 저장 직후 서버가 즉시 리비전을 갱신하고 클라이언트가 최신 IR의 `origin` 스팬을 재동기화해야 합니다.
