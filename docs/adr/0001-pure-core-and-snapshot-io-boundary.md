# ADR-0001: 순수 코어 엔진과 스냅샷 I/O 경계

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/M1-CONTRACT.md`](../M1-CONTRACT.md)

## Context

TOME은 CLI(`@tome/cli`)와 향후 Local Web Studio(`@tome/studio`)가 동일한 파싱·규칙 해석·린트·시뮬레이션·컴파일 파이프라인을 공유해야 합니다.
코어 엔진이 파일시스템(`fs`), 현재 작업 디렉토리(`process.cwd()`), 시스템 시계(`Date.now()`), 터미널 I/O에 직접 접근하면 다음 문제가 발생합니다.

1. Studio의 파일 워처 스냅샷과 CLI의 1회 실행 결과가 미묘하게 달라질 수 있습니다.
2. 테스트가 실제 디스크와 시스템 시계에 결합되어 재현성과 속도가 떨어집니다.
3. 동시 빌드나 파일 변경 도중 일관되지 않은 파일 상태를 읽는 레이스 조건이 생깁니다.

## Decision

`@tome/core`는 **완전한 순수 TypeScript 패키지**로 유지하며, 외부 어댑터(`@tome/cli`, 향후 `@tome/studio`)와의 경계를 불변 `WorkspaceSnapshot` 객체로 고정합니다.

- **어댑터 책임**:
  - `--target` 디렉토리 해석 및 `bot.yaml` / 소스 파일 열거(glob, 중복 제거, 코드포인트/파일명 정렬)
  - 파일 바이트/UTF-8 텍스트 읽기 및 호스트 I/O 오류(exit 2)와 누락 파일(프로젝트 오류, exit 1) 구분
  - `build.timestamp` 정책에 따른 Unix 타임스탬프 해석(`git`, `epoch`, `fixed`, `now`)
  - 산출물 파일 쓰기 및 잠금 관리
- **코어 책임**:
  - `WorkspaceSnapshot` + `timestamp` + 옵션을 받아 `BotIR`, `Diagnostic[]`, `ArtifactFile[]`을 순수하게 계산
  - `fs`, `child_process`, `process.cwd()`, `Date.now()`에 절대 의존하지 않음

## Consequences

- **장점**:
  - 모든 코어 단위 테스트를 메모리 내 스냅샷으로 빠르고 결정적으로 실행할 수 있습니다.
  - M2 Studio의 리비전 기반 갱신 계약(한 스냅샷 = 한 리비전)을 코어 수정 없이 그대로 연결할 수 있습니다.
- **트레이드오프**:
  - 어댑터가 `bot.yaml`을 먼저 가볍게 훑어 어떤 파일 경로/glob을 스냅샷에 담을지 결정해야 하므로, 어댑터 측에 매니페스트 경로 추출 단계가 추가됩니다. 이를 위해 `@tome/core`가 순수 `extractManifestInputSpecs(manifestRaw)` 헬퍼를 제공합니다.
