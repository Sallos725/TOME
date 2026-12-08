# ADR-0015: Studio 에셋 갤러리 및 Git-Native 에셋 역기록 관리

- **상태**: Accepted
- **날짜**: 2026-12-08

## Context

TOME의 `@tome/core` 컴파일러와 `.charx` / `.module.charx` / `.risum` 패키저는 `bot.yaml`의 `assets.icon` 및 `assets.files` 글로브를 통해 이미지·오디오·비디오·폰트 에셋을 컴파일 및 패키징할 수 있었다.
그러나 `@tome/studio` 웹 UI에는 에셋을 **시각적으로 확인(썸네일/라이트박스), 업로드/교체, 이름 변경, 삭제, 대표 아이콘 지정**하는 전용 화면과 서버 API가 없어, 제작자가 `.charx`를 임포트하거나 새 캐릭터 카드를 만들 때 파일 탐색기와 `bot.yaml`을 수동으로 오가며 편집해야 하는 큰 체감 공백이 존재했다.

또한 `studio-server.ts`는 WebSocket 상태 페이로드 크기 폭증을 방지하기 위해 `BotIR.assets[].bytes`를 빈 버퍼로 비워 전송(`sanitizeIrForTransport`)하므로, 실제 바이너리 미리보기는 별도의 안전한 온디맨드 HTTP 스트리밍 엔드포인트가 필요했다.

## Decision

1. **Git-Native 에셋 관리 서버 계층 (`packages/studio/src/server/assets.ts`)**:
   - 모든 에셋은 내부 DB 없이 워크스페이스의 실제 파일(`assets/**/*` 및 `assets.icon` / `module.icon`)을 단일 진실 원천(SSOT)으로 유지한다.
   - `studio-server.ts`에 다음 6개 REST 엔드포인트를 추가한다:
     - `GET /api/assets`: `ir.assets` 및 디스크 `assets/**/*`를 병합하여 파일 크기, 미디어 타입(`image`/`audio`/`video`/`font`/`other`), 대표 아이콘 여부, `bot.yaml` 추적 여부, 프롬프트/로어북/정규식 참조 횟수(`refCount`)를 반환한다.
     - `GET /api/assets/file?path=...`: 워크스페이스 내부 및 허용된 에셋 경로(`assets/` 하위, `ir.assets` 등록 경로, 또는 대표 아이콘)만 검증 후 정확한 `Content-Type`과 `Cache-Control: no-store`로 바이너리를 스트리밍한다.
     - `POST /api/assets/upload`: Raw 바이너리 업로드(최대 50 MiB)를 지원하며, 신규 업로드(`?filename=&subdir=&setAsIcon=`)와 동일 경로 파일 교체(`?replacePath=`)를 모두 처리한다. 업로드 시 `yaml` AST(`parseDocument`)를 사용하여 기존 주석을 보존한 채 `assets.files: "assets/**/*"`가 비어 있으면 자동 등록하고, `setAsIcon=1`이면 카드(`assets.icon`) 또는 모듈(`module.icon`) 아이콘 경로를 갱신한다.
     - `POST /api/assets/set-icon`: 선택한 이미지 에셋을 대표 아이콘으로 지정한다.
     - `POST /api/assets/rename`: 에셋 파일 이름을 변경하고, 대표 아이콘 파일이었을 경우 `bot.yaml`의 아이콘 경로도 함께 갱신한다.
     - `POST /api/assets/delete`: 다중 선택 일괄 삭제를 지원하며, 대표 아이콘 삭제 시 `bot.yaml`의 아이콘 키를 정리한다.
   - **경로 격리 가드 (`assertInsideWorkspace` + `isAllowedAssetPath`)**: `../` 경로 탈출뿐 아니라 `bot.yaml`, `AGENTS.md` 등 비-에셋 파일에 대한 조회/교체/이름변경/삭제 요청을 명시적으로 차단한다.

2. **Studio 에셋 갤러리 UI 및 카드 개요 포트레이트 (`AssetsManager.tsx`, `CardOverviewEditor.tsx`)**:
   - 좌측 탐색기(`BotExplorer.tsx`)의 **봇 기본 구성** 섹션에 실시간 에셋 개수 배지가 붙은 **에셋 갤러리** 항목을 추가한다.
   - `CardOverviewEditor.tsx` 상단에 캐릭터/모듈 대표 아이콘 실시간 썸네일 카드, 원클릭 `아이콘 업로드`, `에셋 갤러리 열기` 버튼 및 `에셋 파일` 통계 카드를 배치한다.
   - `AssetsManager.tsx`는 다중 드래그-앤-드롭 업로드, 하위 폴더 지정, 대표 아이콘 지정 토글(명시적 `ON`/`OFF`), 검색(포커스 유지), 미디어 유형 필터, `전체 선택` 체크박스 기반 일괄 삭제, 투명 배경 체크무늬 썸네일, 풀사이즈 라이트박스(이미지/오디오/비디오 미리보기 · 키보드 화살표 탐색 · 인라인 이름 변경 · 파일 교체 · `{{img::name}}`/`{{raw::name}}` 원클릭 복사)를 제공한다.
   - 모든 체크박스/필터/목록 갱신 시 외부 스크롤 컨테이너의 `scrollTop`을 동기 + `requestAnimationFrame`으로 보존한다.

## Consequences

- **장점**:
  - `.charx` 임포트 직후 또는 신규 봇 작성 시 Studio 안에서 에셋 확인·추가·교체·아이콘 지정·태그 복사까지 끊김 없이 완료할 수 있다.
  - WebSocket 상태 JSON은 가볍게 유지되면서도 브라우저 지연 로딩(`loading="lazy"`)과 `Cache-Control: no-store` 캐시 버스팅으로 대량 에셋 프로젝트에서도 쾌적하게 동작한다.
  - 모든 파일 변경과 `bot.yaml` 주석 보존 업데이트가 Git 워킹트리에 그대로 반영되어 `GitPanel`에서 즉시 Diff 확인 및 커밋이 가능하다.
- **트레이드오프 / 유의사항**:
  - 본문(`bot/*.md`, `lore/*.md`) 내부의 `{{img::oldName}}` 텍스트 참조는 이름 변경 시 자동 치환하지 않는다(의도치 않은 본문 변형 방지). 필요 시 제작자가 검색/AI 채팅으로 일괄 수정할 수 있다.
  - 대용량 바이너리가 Git 저장소에 커밋되므로 팀 프로젝트에서는 향후 Git LFS 안내를 고려할 수 있다.
