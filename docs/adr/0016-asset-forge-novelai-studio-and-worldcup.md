# ADR-0016: TOME Asset Forge — NovelAI 에셋 생성기, 이미지 월드컵 및 확장 로드맵 (Phase 1 → Phase 2)

- **상태**: Accepted
- **날짜**: 2026-12-08

## Context

ADR-0015로 Studio에 Git-native 에셋 갤러리를 도입했지만, RisuAI 캐릭터 카드·군상극 봇 제작자는 여전히 외부 이미지 생성 앱(예: NovelAI 웹, SDStudio)에서 캐릭터 표정/상황별 이미지를 반복 생성하고, 후보를 골라 수동으로 리네이밍·WebP 변환 후 `assets/`에 옮겨야 했다.

특히 MIT 라이선스 오픈소스인 [SDStudio](https://github.com/Dd154663/SDStudio)(원작 [sunho/SDStudio](https://github.com/sunho/SDStudio))는 **씬별 다중 생성 → 이미지 월드컵(1:1 토너먼트 선택) → 프롬프트 조각 조합**이라는 봇 에셋 제작에 최적화된 워크플로우를 보여주지만, Electron + Webpack + Capacitor(Android) + 네이티브 ONNX + 자체 앱 데이터 폴더 구조여서 통째로 합병하면 TOME의 경량 Tauri + Git SSOT 아키텍처가 훼손된다.

## Decision

SDStudio의 핵심 제작 워크플로우를 TOME의 Git-native 구조와 경량 스택에 맞춰 **2단계(Phase 1 → Phase 2)**로 녹여낸다.

### Phase 1 (이번 구현 — `Option A`, NovelAI 우선)

1. **로컬 격리 자격증명 (`packages/studio/src/server/forge/nai-config.ts`)**:
   - NovelAI Persistent API Token(`pst-...`)과 기본 생성 파라미터는 봇 Git 저장소가 아닌 로컬 전용 `~/.tome/image-gen-config.json`(권한 `0600`)에만 저장한다(`NAI_API_TOKEN` 환경변수 폴백 지원).
   - 자동화 테스트 전용 `TOME_NAI_API_BASE`는 루프백 주소(`localhost`/`127.x.x.x`/`::1`)만 허용하여 토큰 유출을 차단한다.

2. **NovelAI V5 / V4.5 / V4 프로토콜 클라이언트 (`packages/studio/src/server/forge/nai-client.ts`)**:
   - `https://image.novelai.net/ai/generate-image` 및 `/user/data`(Anlas/Opus 잔량 확인)를 호출한다.
   - `nai-diffusion-5-full`, `nai-diffusion-5-full-medium`(`fixedSettings`: steps 14 / `k_euler_ancestral` / Heavy UC), `nai-diffusion-5-curated`, `nai-diffusion-4-5-full`, `nai-diffusion-4-5-curated`, `nai-diffusion-4-full`, `nai-diffusion-4-curated-preview`를 지원한다.
   - V5 `transparentBackground`, V4.5 `Variety+`(`skip_cfg_above_sigma`), 모델별 Quality/UC 프리셋 병합, `@ChunkName` 조각 확장, 숫자 경계 가중치 버그 회피(`1.5::0tag::` → `1.5:: 0tag ::`)를 구현한다.
   - NAI 응답 ZIP의 PNG 추출은 추가 의존성 없이 `@tome/core`의 순수 JS `readZipEntries`(`fflate`)를 재사용한다.
   - NovelAI 이용약관(9.1.6)을 존중하여 멀티계정 부스트나 무인 대량 매크로를 넣지 않고, 사람이 직접 트리거하는 소규모 씬 생성(1~4장, 중단 가능)과 약관 안내 배너를 제공한다.

3. **Git-Safe 후보 스테이징 & WebP 승격 (`packages/studio/src/server/forge/forge-store.ts`)**:
   - 생성된 탈락/후보 PNG는 `.tome-forge/drafts/<sceneId>/`에 저장하고, Git 저장소인 경우 `.gitignore`에 `.tome-forge/drafts/`를 자동 추가하며 `chokidar` 감시에서 `.tome-forge`를 제외한다.
   - 사용자가 갤러리 또는 **이미지 월드컵(1:1 토너먼트)**에서 우승작을 확정할 때만 브라우저 `<canvas>.toBlob('image/webp', 0.9)`(네이티브 바이너리 무의존)로 WebP 변환 후 기존 `uploadWorkspaceAsset`을 통해 `assets/`에 승격하고 `bot.yaml`을 자동 갱신한다.

4. **로어북 연동 씬 생성기 & 이미지 월드컵 UI (`AssetForge.tsx`)**:
   - 현재 봇의 카드/로어북 엔트리에서 캐릭터 프리셋을 즉시 불러오고, 클릭 한 번으로 감정 6종(`기본/미소/당황/분노/슬픔/놀람`) 씬을 자동 구성한다.
   - **이미지 월드컵**은 키보드(`1`/`←`, `2`/`→`) 및 클릭 기반 1:1 토너먼트로 우승작을 고른 뒤, 원클릭 WebP 승격 · 대표 아이콘 지정 · 탈락 후보 일괄 정리를 지원한다.

### Phase 2 (후속 확장 — `Option C` 로드맵)
`nai-client.ts`의 `action: 'img2img' | 'infill'`, `imageBase64`, `maskBase64`, `inpaintModelId`, `supportsCharacterReference` 기반 위에 순차 확장한다:
- **Danbooru 태그 자동완성** (경량 로컬 태그 인덱스 + 빈도순 추천)
- **캔버스 인페인팅 & Img2Img** (마스크 브러시, `add_original_image`, V4.5/V5 인페인트 모델)
- **캐릭터/정밀 레퍼런스 (Precise / Character Reference)**
- **브라우저/WASM 배경 제거** (V5 투명 배경 미지원 모델 보완)
- **추가 이미지 백엔드 어댑터** (ComfyUI / Gemini Imagen / OpenAI Image)

## Consequences

- **장점**:
  - TOME 안에서 **로어북 설계 → 캐릭터 감정 에셋 생성 → 월드컵 선정 → WebP 승격 → `.charx` 패키징**까지 하나의 Git-native 루프로 완결된다.
  - Electron/네이티브 ONNX 의존성을 들이지 않아 Tauri 데스크톱 및 Docker 배포의 경량성을 그대로 유지한다.
  - 후보 이미지가 Git 히스토리를 오염시키지 않으면서도 씬/조각 프리셋은 재사용할 수 있다.
- **트레이드오프 / 유의사항**:
  - NovelAI API 사양이나 모델 ID가 변경될 수 있으므로 `nai-client.ts`의 `NAI_MODEL_SPECS`를 단일 출처로 유지한다.
  - WebP 변환을 지원하지 않는 구형 WebView 환경에서는 자동으로 원본 PNG로 폴백 승격한다.
