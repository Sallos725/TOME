# ADR-0009: Studio Git 히스토리/커밋 패널, 멀티 프로젝트 스위처 및 CI/Docker 배포

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [`AGENTS.md`](../../AGENTS.md), [`ADR-0006`](./0006-studio-authoring-ide-and-minimal-diff-writeback.md), [`ADR-0008`](./0008-ai-authoring-chat-local-credentials-and-diff-review.md)

## Context

헤드리스 머신(Tailscale/LAN)에서 TOME Studio를 실제 봇 제작 IDE로 사용하려면 다음 세 가지가 필수적입니다.

1. **Git 히스토리·Diff·커밋**: 파일시스템이 SSOT이므로, 편집 후 워킹트리 Diff를 한눈에 확인하고 원하는 파일만 골라 원자적으로 커밋하며 과거 커밋의 변경 이력을 열람할 수 있어야 합니다.
2. **프로젝트 목록 & 워크스페이스 스위처**: 봇을 바꿀 때마다 CLI를 껐다 켜지 않고 브라우저에서 여러 봇 저장소를 등록·전환·스캐폴딩할 수 있어야 합니다.
3. **CI & 컨테이너 배포**: 데스크톱 네이티브 번들(Tauri `.exe`/`.dmg`/`.AppImage`)은 패키징(M1.5)과 UI 안정화 이후로 미루되, 지금 당장 회귀를 막는 GitHub Actions CI와 헤드리스 서버용 멀티아키텍처(`amd64`/`arm64`) Docker 이미지는 즉시 확보하는 것이 합리적입니다.

## Decision

1. **Git 서비스 (`packages/studio/src/server/git-service.ts`)**:
   - 모든 `git` 호출은 셸 보간 없이 `execFile('git', [...args])`로 실행합니다.
   - `GET /api/git/status`: 현재 브랜치, 변경 파일 목록(`M`/`A`/`D`/`??`), 파일별 줄 단위 워킹트리 Diff(`FileDiffSummary`) 반환.
   - `GET /api/git/log`: 최근 커밋 목록(해시, 제목, 작성자, 날짜) 반환.
   - `GET /api/git/commit?hash=<sha>`: 특정 커밋의 파일별 빨강/초록 줄 단위 Diff 반환.
   - `POST /api/git/commit`: 사용자가 선택한 경로만 `git add -- <paths>` 후 커밋(AI co-author 트레일러 절대 미첨부). Git 저장소가 아닌 폴더에서는 에러 크래시 없이 `isGitRepo: false`로 우아하게 안내합니다.

2. **로컬 워크스페이스 레지스트리 & 런타임 핫스위칭 (`packages/studio/src/server/workspaces.ts`)**:
   - 등록/최근 프로젝트 목록은 로컬 `~/.tome/workspaces.json`(테스트 시 `TOME_CONFIG_DIR` 오버라이드)에만 저장합니다.
   - `POST /api/workspaces/switch` 시 서버가 기존 `chokidar` 워처를 종료하고 새 `targetDir`로 워처를 재시작하며, IR/진단 상태를 갱신해 모든 WS 클라이언트에 브로드캐스트합니다.
   - `POST /api/workspaces/init`으로 새 봇 스타터(`bot.yaml`, `AGENTS.md`, `skills.md`, `lore/01-intro.md`, `Style.css`)를 즉시 생성하고 전환할 수 있습니다.

3. **CI & 멀티아키텍처 Docker**:
   - `.github/workflows/ci.yml`: `main` push/PR마다 `pnpm build && pnpm typecheck && pnpm test` 실행.
   - `Dockerfile` + `.dockerignore`: Node 22 slim 멀티스테이지 빌드, 기본 포트 `4173`(`--host 0.0.0.0 --target /workspace`), 비루트 실행.
   - `.github/workflows/docker.yml`: 태그(`v*`) 및 수동 실행 시 `linux/amd64`, `linux/arm64` 이미지를 GHCR에 발행(PR에서는 빌드 검증만 수행).

## Consequences

- **장점**:
  - 브라우저 안에서 봇 전환 → 편집/AI 협업 → Diff 검토 → 원자적 Git 커밋 → 빌드까지 완결된 제작 루프가 열립니다.
  - Docker 이미지 하나로 Linux/macOS/Windows 및 ARM64(Apple Silicon/Raspberry Pi/OCI) 헤드리스 서버 어디서나 동일하게 실행할 수 있습니다.
- **트레이드오프**:
  - 네이티브 데스크톱 앱(`.exe`/`.dmg`/`.AppImage`)은 v0.3+ 단계(M1.5 `.charx`/`.risum` 완료 후)에서 Tauri 래퍼로 별도 추가합니다.
