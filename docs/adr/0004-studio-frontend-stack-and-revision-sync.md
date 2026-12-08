# ADR-0004: Local Web Studio 프론트엔드 스택과 리비전 동기화 계약

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) §8, [`AGENTS.md`](../../AGENTS.md)

## Context

M2 Local Web Studio(`@tome/studio`)는 파일시스템을 SSOT로 유지하면서 실시간 진단(Health & Build), Live Lab(프로브 + 정규식/HUD 프리뷰), Provenance 패널, `body`/`emitted` 비교를 제공해야 합니다. 향후 M3에서는 세력 매트릭스·관계망 그래프(Roster & Web), Docs Sync, 그리고 잠재적 역방향 편집기(Write-back)까지 확장될 예정입니다.

동시에 `AGENTS.md`의 UI 불변식(리렌더 시 내·외부 `scrollTop` 보존, 필터 입력 포커스 유지, 명시적 ON/OFF 토글, 다중 선택 전체 선택, 긴 화면 빠른 이동)과 M2 갱신 계약(리비전 기반 경합 폐기, 오류 시 stale 표시 및 Build 비활성화, WS 재연결 시 전체 스냅샷 동기화)을 엄격히 지켜야 합니다.

## Decision

1. **프론트엔드 스택**: **React 19 + TypeScript + Vite** (`packages/studio/src/web/`)를 채택합니다.
   - 향후 M3의 관계망 그래프, 복잡한 분할 패널, 양방향 편집기 확장에 유리합니다.
   - 정적 빌드 산출물(`packages/studio/dist/web/`)을 Studio Node 서버가 직접 서빙하므로 `tome studio` 실행 시 별도 Vite dev 서버 없이 단일 프로세스로 동작합니다.

2. **서버 & 리비전 동기화 계약 (`packages/studio/src/server/`)**:
   - 서버가 파일 감시(`chokidar`)와 스냅샷 생성을 소유하며, `dist/`, `.git/`, `node_modules/`, `.tome-build.lock`, `.tome-tmp-*` 등 생성 산출물을 감시에서 제외합니다.
   - 워크스페이스 갱신 요청마다 단조 증가하는 `revision` 번호를 발급하고, 비동기 컴파일 완료 시점에 더 최신 `revision`이 요청된 상태라면 느린 결과를 폐기합니다.
   - 현재 스냅샷에 오류가 발생하면 현재 `diagnostics`를 게시하고, 직전 정상 IR을 `lastValidIr`로 유지한 채 `stale: true`와 `buildEnabled: false`를 내려줍니다.
   - WebSocket(`/ws`)은 리비전 변경 시 최신 상태를 푸시하며, 클라이언트 재연결 시 `GET /api/state`로 전체 스냅샷을 재동기화합니다.
   - 수동 Build(`POST /api/build`)는 현재 디스크 파일을 재검증하고 `@tome/cli`와 동일한 잠금·스테이징 원자적 발행 경로를 공유합니다.

3. **UI 불변식 구현 전략**:
   - 외부 스크롤 컨테이너와 내부 목록 컨테이너의 `scrollTop`을 리렌더 전후로 동기 + `requestAnimationFrame` 이중 복원하는 훅을 적용하고, 탭 전환 시에만 `0`으로 초기화합니다.
   - 검색 `<input>` / `<textarea>`는 목록 컨테이너와 컴포넌트·키 경계를 분리해 WS 라이브 갱신 중에도 포커스를 잃지 않도록 보장합니다.

## Consequences

- **장점**:
  - `@tome/core`의 순수성을 100% 유지하면서 CLI와 동일한 진단·프로브·빌드 결과를 브라우저에 실시간 제공합니다.
  - M3 그래프·에디터 확장 시 React 생태계를 자연스럽게 활용할 수 있습니다.
- **트레이드오프**:
  - Vanilla SPA 대비 React/Vite 빌드 의존성이 추가되지만, 런타임 배포는 정적 번들 서빙으로 가볍게 유지됩니다.
