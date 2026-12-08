# ADR-0010: `.charx` / `.module.charx` 패키징 및 `kind: module` 아키텍처

- **상태**: Accepted
- **날짜**: 2026-12-08
- **관련 문서**: [ADR-0001](./0001-pure-core-and-snapshot-io-boundary.md), [ADR-0002](./0002-deterministic-serialization-and-atomic-publication.md), [ARCHITECTURE.md](../ARCHITECTURE.md)

## Context

초기 M1.5 로드맵에서는 단독 `.risum` 인코더를 모듈의 주 출력 포맷으로 상정했으나, RisuAI 최신 구현(`kwaroran/RisuAI @ 7be08696`) 및 실물 모듈 샘플(`*.module.charx`, `*.charx`)을 대조 검증한 결과 다음 사실이 확정되었다(기존 미확인 E1·E2 모두 해소):

1. **모듈의 공식 주 포맷은 `.module.charx`로 전환됨**:
   - `src/ts/process/modules.ts`에서 기존 단독 `.risum` 내보내기는 `exportModuleLegacy`로 강등되었고, 기본 `exportModule`은 `convertModuleToCharacter(module)` → `exportCharacterCard(char, 'charx', { spec: 'v3' })`를 통해 `<name>.module.charx` ZIP 컨테이너를 출력한다.
   - `.module.charx`의 `card.json`은 CCv3 스키마를 따르며 `extensions.risuai.moduleNamespace`, `hideChatIcon`, `lowLevelAccess`, `toggles`, `backgroundHTML`, `extensions.moduleNoneImage`(아이콘 미지정 시 `true`), `data.character_book`, `data.assets`(`embeded://assets/...`)를 담는다.
2. **`.charx`와 `.module.charx` 모두 ZIP 루트에 `module.risum`을 내장함**:
   - `src/ts/characterCards.ts`의 `exportCharacterCard(..., 'charx')`는 `extensions.risuai.customScripts`와 `extensions.risuai.triggerscript`를 `card.json`에서 제거하고, `module.risum`(에셋 배열이 비어 있는 RisuModule 페이로드)에 `regex`, `trigger`, `lorebook`을 담아 기록한다.
   - `rpack_map.bin`(512바이트 바이트 치환표)은 RisuAI 저장소의 듀얼 라이선스(`src/ts/rpack/LICENSE`: RisuAI 내부 MIT / 외부 앱 **AGPL-3.0**)를 따르므로, 외부 앱인 TOME은 전체 저장소를 **AGPL-3.0**으로 배포하고 `LICENSE` 및 `THIRD_PARTY_NOTICES.md`에 출처를 명시한다(실물 `.module.charx` 및 `.charx`의 내부 `module.risum` 디코딩 100% 일치 확인).
3. **ZIP 압축 방식과 결정성**:
   - RisuAI의 `CharXWriter`(`src/ts/process/processzip.ts`)는 기본적으로 `level: 0`(STORE)을 사용하며 `fflate`로 해제한다.

## Decision

1. **주 패키징 포맷을 `.charx`(캐릭터) 및 `.module.charx`(모듈)로 통일하고, 단독 `.risum`은 호환 옵션으로 제공한다**:
   - `kind: card`: 기본 M1 산출물(`.json`, `lorebook_export.json`, `regex_export.json`) 하위 호환을 유지하면서, `outputs.charx` 설정 또는 CLI `--charx` / Studio 원클릭 내보내기로 `.charx` 패키지를 출력한다.
   - `kind: module`: `bot.yaml`에 `module:` 섹션을 도입하고, 기본 산출물로 `<id>.module.charx`를 출력한다. 필요 시 `outputs.risum` 또는 `--risum`으로 레거시 단독 `.risum`도 출력한다.
2. **순수 `@tome/core` 내부에 무의존성 결정적 바이너리 코덱을 구현한다 (ADR-0001 준수)**:
   - `packages/core/src/rpack.ts`: AGPL-3.0 라이선스 고정 치환표(`kwaroran/RisuAI @ 7be08696`) 기반 `encodeRPack` / `decodeRPack`.
   - `packages/core/src/risum.ts`: `.risum` 프레이밍(`0x6F | 0x00 | u32le | rpack(json) | (0x01 | u32le | rpack(asset))* | 0x00`) 인코더/디코더 + 순수 TS SHA-1 기반 결정적 UUID v5.
   - `packages/core/src/zip.ts`: 순수 TS 결정적 ZIP 아카이버/리더(STORE method 0, IEEE CRC-32, UTF-8 플래그 `0x0800`, `build.timestamp` 기반 고정 DOS 타임스탬프). 외부 패키지나 `node:*` 모듈에 의존하지 않는다.
   - `packages/core/src/charx.ts`: CCv3 `card.json` + 내장 `module.risum` + `assets/<kind>/<itype>/<uniqueName>.<ext>` + `x_meta/<uniqueName>.json`을 조합하는 `.charx` / `.module.charx` 에미터 및 검증용 `inspectCharx`.
3. **`WorkspaceSnapshot` 및 `ArtifactFile`의 바이너리 확장**:
   - `WorkspaceSnapshot.binaryFiles?: Record<string, Uint8Array>`로 에셋 바이너리를 불변 스냅샷에 담아 코어로 전달한다.
   - `ArtifactFile.content`는 `string | Uint8Array`를 지원하며, CLI 원자적 발행(`publishArtifactsAtomically`)과 Studio 빌드/다운로드 API(`/api/export`)가 텍스트와 바이너리를 일관되게 처리한다.

## Consequences

### 긍정적 영향
- **RisuAI 최신 생태계 정합성**: `.charx`와 `.module.charx`가 동일한 CCv3 ZIP + 내장 `module.risum` 파이프라인을 공유해 코드 중복이 최소화된다.
- **100% 결정적 바이너리 빌드**: 동일 커밋·동일 `build.timestamp`에서 `.charx`, `.module.charx`, `.risum`이 OS/환경과 무관하게 바이트 단위로 동일한 해시를 생성한다.
- **코어 순수성 및 라이선스 준수**: `rpack`은 RisuAI 듀얼 라이선스 조건에 따라 AGPL-3.0으로 고지·준수하며, `@tome/core`는 `node:*` 및 외부 ZIP 의존성 없이 순수 TS를 유지한다.

### 트레이드오프 및 유의사항
- ZIP STORE(무압축) 방식은 이미 압축된 이미지(`.webp`, `.png`, `.jpg`, `.mp4`, `.woff2`)에는 최적이지만, 매우 큰 텍스트-only 카드에서는 Deflate 대비 수 KB~수십 KB 커질 수 있다. 필요 시 추후 선택적 결정적 Deflate 계층을 추가할 수 있다.
- 레거시 `.risum`은 `icon` 필드의 바이너리 임베드를 지원하지 않으므로(RisuAI 스펙 제약), 아이콘이 있는 모듈은 `.module.charx` 사용을 기본으로 권장한다.
