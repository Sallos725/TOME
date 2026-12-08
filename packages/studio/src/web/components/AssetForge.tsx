import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ForgeCharacterPreset,
  ForgeDraftItem,
  ForgeProject,
  ForgeScene,
  NaiAccountStatus,
  NaiModelSpec,
  NaiModelVersion,
  NaiNoiseSchedule,
  NaiPublicConfig,
  NaiQualityPreset,
  NaiSampler,
  NaiUcPreset,
  SdStudioImportSummary,
  StudioWorkspaceState,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';
import {
  IconCheck,
  IconImage,
  IconInfo,
  IconKey,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSparkles,
  IconStar,
  IconTrash,
  IconTrophy,
  IconUpload,
  IconWand,
} from './Icons.js';

interface AssetForgeProps {
  state: StudioWorkspaceState;
  onToast: (msg: string, isError?: boolean) => void;
  onOpenAssets: () => void;
}

type ForgeTab = 'scenes' | 'worldcup' | 'setup';

interface WorldcupState {
  sceneId: string;
  roundQueue: ForgeDraftItem[];
  nextRound: ForgeDraftItem[];
  pairIndex: number;
  roundTotal: number;
  winner: ForgeDraftItem | null;
  allPool: ForgeDraftItem[];
}

const RESOLUTION_PRESETS = [
  { labelKo: '세로 832×1216 (Opus 무료)', labelEn: 'Portrait 832×1216 (Opus Free)', w: 832, h: 1216 },
  { labelKo: '가로 1216×832 (Opus 무료)', labelEn: 'Landscape 1216×832 (Opus Free)', w: 1216, h: 832 },
  { labelKo: '정사각 1024×1024 (Opus 무료)', labelEn: 'Square 1024×1024 (Opus Free)', w: 1024, h: 1024 },
  { labelKo: '대형 세로 1024×1536', labelEn: 'Large Portrait 1024×1536', w: 1024, h: 1536 },
] as const;

const EMOTION_TEMPLATES = [
  { key: 'default', labelKo: '기본', labelEn: 'Default', tags: 'neutral expression, gentle smile, looking at viewer' },
  { key: 'smile', labelKo: '미소', labelEn: 'Smile', tags: 'happy, bright smile, cheerful expression, sparkling eyes' },
  { key: 'blush', labelKo: '당황/수줍', labelEn: 'Blush', tags: 'blush, embarrassed, shy, slightly averted gaze' },
  { key: 'angry', labelKo: '분노', labelEn: 'Angry', tags: 'angry, furrowed brows, glaring, tense expression' },
  { key: 'sad', labelKo: '슬픔', labelEn: 'Sad', tags: 'sad, downcast eyes, melancholic expression, tears' },
  { key: 'surprised', labelKo: '놀람', labelEn: 'Surprised', tags: 'surprised, wide eyes, open mouth, startled' },
] as const;

function draftImageUrl(sceneId: string, filename: string): string {
  return `/api/forge/draft?sceneId=${encodeURIComponent(sceneId)}&file=${encodeURIComponent(filename)}`;
}

function expandChunksPreview(
  text: string,
  chunks: Array<{ name: string; content: string }>,
): string {
  const map = new Map(chunks.map((c) => [c.name.trim(), c.content]));
  let cur = text;
  for (let i = 0; i < 5; i++) {
    let changed = false;
    cur = cur.replace(/<([^<>]+)>/g, (m, rawKey: string) => {
      const val = map.get(rawKey.trim());
      if (val === undefined) return m;
      changed = true;
      return val;
    });
    cur = cur.replace(/@([A-Za-z0-9_.\-\uAC00-\uD7A3]+)/g, (m, name: string) => {
      const val = map.get(name);
      if (val === undefined) return m;
      changed = true;
      return val;
    });
    if (!changed) break;
  }
  return cur
    .replace(/^\s*(?:,\s*)+/, '')
    .replace(/,\s*(?:,\s*)+/g, ', ')
    .replace(/(?:,\s*)+\s*$/, '')
    .trim();
}

function joinPromptParts(parts: Array<string | undefined>): string {
  return parts
    .map((p) => (p ?? '').trim().replace(/^,+|,+$/g, '').trim())
    .filter(Boolean)
    .join(', ');
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function slugifyAssetName(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\uAC00-\uD7A3_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'asset'
  );
}

/**
 * Converts a draft PNG URL to WebP binary in the browser via Canvas (zero native deps).
 */
async function convertUrlToWebpBytes(url: string, quality = 0.9): Promise<Uint8Array | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', quality),
    );
    if (!blob || blob.type !== 'image/webp') return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

export function AssetForge({ state, onToast, onOpenAssets }: AssetForgeProps) {
  const { t, locale } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<ForgeTab>('scenes');
  const [config, setConfig] = useState<NaiPublicConfig | null>(null);
  const [models, setModels] = useState<NaiModelSpec[]>([]);
  const [account, setAccount] = useState<NaiAccountStatus | null>(null);
  const [project, setProject] = useState<ForgeProject | null>(null);
  const [activeSceneId, setActiveSceneId] = useState<string>('');
  const [showGlobalPanel, setShowGlobalPanel] = useState(true);

  // Generation controls
  const [genCount, setGenCount] = useState<1 | 2 | 4>(2);
  const [seedInput, setSeedInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [promoteWebp, setPromoteWebp] = useState(true);
  const [useRandomVariants, setUseRandomVariants] = useState(true);
  const [sceneSearch, setSceneSearch] = useState('');
  const [importingSd, setImportingSd] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [selectedDraftFiles, setSelectedDraftFiles] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const sdImportInputRef = useRef<HTMLInputElement>(null);

  // Setup form drafts
  const [tokenInput, setTokenInput] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingToken, setTestingToken] = useState(false);

  // Chunk add inputs
  const [newChunkName, setNewChunkName] = useState('');
  const [newChunkContent, setNewChunkContent] = useState('');

  // Lorebook import dropdown
  const [loreImportUid, setLoreImportUid] = useState('');

  // Worldcup tournament state
  const [worldcup, setWorldcup] = useState<WorldcupState | null>(null);

  const preserveOuterScroll = useCallback((fn: () => void) => {
    const scroller = rootRef.current?.closest('.center-scroll') as HTMLElement | null;
    const savedTop = scroller?.scrollTop ?? 0;
    fn();
    if (scroller) {
      scroller.scrollTop = savedTop;
      requestAnimationFrame(() => {
        scroller.scrollTop = savedTop;
      });
    }
  }, []);

  const loadAll = useCallback(async () => {
    const [cfgResp, projResp] = await Promise.all([
      fetch('/api/forge/config', { cache: 'no-store' }),
      fetch('/api/forge/project', { cache: 'no-store' }),
    ]);
    if (cfgResp.ok) {
      const cfgData = (await cfgResp.json()) as {
        config: NaiPublicConfig;
        models: NaiModelSpec[];
      };
      setConfig(cfgData.config);
      setModels(cfgData.models);
    }
    if (projResp.ok) {
      const proj = (await projResp.json()) as ForgeProject;
      setProject(proj);
      setActiveSceneId((prev) =>
        proj.scenes.some((s) => s.id === prev) ? prev : (proj.scenes[0]?.id ?? ''),
      );
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, state.targetDir]);

  const persistProject = useCallback(
    async (next: ForgeProject, silent = true) => {
      setProject(next);
      try {
        const resp = await fetch('/api/forge/project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next),
        });
        if (!resp.ok && !silent) {
          onToast('Failed to save Forge project', true);
        }
      } catch (err) {
        if (!silent) onToast(err instanceof Error ? err.message : String(err), true);
      }
    },
    [onToast],
  );

  const activeScene = useMemo(() => {
    if (!project) return null;
    return project.scenes.find((s) => s.id === activeSceneId) ?? project.scenes[0] ?? null;
  }, [project, activeSceneId]);

  const activeChar = useMemo(() => {
    if (!project || !activeScene?.characterId) return null;
    return project.characters.find((c) => c.id === activeScene.characterId) ?? null;
  }, [project, activeScene?.characterId]);

  const activeModelSpec = useMemo(() => {
    if (!config) return null;
    return models.find((m) => m.version === config.modelVersion) ?? models[0] ?? null;
  }, [config, models]);

  const composedPositive = useMemo(() => {
    if (!project || !activeScene) return '';
    const joined = joinPromptParts([
      project.globalPositive,
      activeChar?.prompt,
      activeScene.prompt,
      project.globalSuffix,
    ]);
    return expandChunksPreview(joined, project.chunks);
  }, [project, activeChar, activeScene]);

  const filteredScenes = useMemo(() => {
    if (!project) return [];
    const q = sceneSearch.trim().toLowerCase();
    if (!q) return project.scenes;
    return project.scenes.filter(
      (sc) =>
        sc.name.toLowerCase().includes(q) ||
        sc.assetName.toLowerCase().includes(q) ||
        sc.prompt.toLowerCase().includes(q),
    );
  }, [project, sceneSearch]);

  const handleImportSdStudioFile = async (file: File) => {
    setImportingSd(true);
    try {
      const rawJson = await file.text();
      const hasManyExisting = (project?.scenes.length ?? 0) > 1;
      const mode: 'replace' | 'merge' =
        hasManyExisting &&
        !window.confirm(
          locale === 'ko'
            ? `현재 씬(${project?.scenes.length}개)을 SDStudio 프리셋으로 교체할까요?\n[확인] = 교체 / [취소] = 기존 씬 뒤에 병합`
            : `Replace current ${project?.scenes.length} scenes with SDStudio preset?\n[OK] = Replace / [Cancel] = Merge`,
        )
          ? 'merge'
          : 'replace';

      const resp = await fetch('/api/forge/import-sdstudio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawJson, mode, importGlobalPrompts: true }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        summary?: SdStudioImportSummary;
        project?: ForgeProject;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.project) {
        onToast(data.error ?? 'SDStudio import failed', true);
      } else {
        setProject(data.project);
        setActiveSceneId(data.project.scenes[0]?.id ?? '');
        setSelectedDraftFiles(new Set());
        setTab('scenes');
        const s = data.summary;
        onToast(
          locale === 'ko'
            ? `SDStudio 프리셋 "${s?.presetName ?? file.name}" 불러옴 — 씬 ${s?.importedScenes ?? 0}개 · 조각 ${s?.importedChunks ?? 0}개`
            : `Imported SDStudio "${s?.presetName ?? file.name}" — ${s?.importedScenes ?? 0} scenes, ${s?.importedChunks ?? 0} chunks`,
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setImportingSd(false);
      if (sdImportInputRef.current) sdImportInputRef.current.value = '';
    }
  };

  const composedNegative = useMemo(() => {
    if (!project || !activeScene) return '';
    const joined = joinPromptParts([
      project.globalNegative,
      activeChar?.negative,
      activeScene.negative,
    ]);
    return expandChunksPreview(joined, project.chunks);
  }, [project, activeChar, activeScene]);

  const totalDraftCount = useMemo(
    () => (project?.scenes ?? []).reduce((sum, s) => sum + s.drafts.length, 0),
    [project],
  );

  const updateProjectField = (updater: (prev: ForgeProject) => ForgeProject) => {
    if (!project) return;
    const next = updater(project);
    void persistProject(next, true);
  };

  const updateActiveScene = (patch: Partial<ForgeScene>) => {
    if (!project || !activeScene) return;
    const next: ForgeProject = {
      ...project,
      scenes: project.scenes.map((s) => (s.id === activeScene.id ? { ...s, ...patch } : s)),
    };
    void persistProject(next, true);
  };

  const handleSaveConfigPatch = async (patch: Record<string, unknown>, showSavedToast = true) => {
    setSavingConfig(true);
    try {
      const resp = await fetch('/api/forge/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await resp.json()) as { ok?: boolean; config?: NaiPublicConfig; error?: string };
      if (!resp.ok || !data.ok || !data.config) {
        onToast(data.error ?? 'Failed to save NAI config', true);
      } else {
        setConfig(data.config);
        if (showSavedToast) {
          onToast(locale === 'ko' ? 'NAI 설정을 저장했습니다 (~/.tome/)' : 'Saved NAI config (~/.tome/)');
        }
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestToken = async () => {
    setTestingToken(true);
    try {
      const resp = await fetch('/api/forge/test-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tokenInput.trim() ? { naiToken: tokenInput.trim() } : {}),
      });
      const data = (await resp.json()) as NaiAccountStatus;
      setAccount(data);
      if (data.ok) {
        onToast(
          locale === 'ko'
            ? `NAI 연결 성공! Anlas ${data.anlas.toLocaleString()}${data.opusActive ? ' · Opus 활성' : ''}`
            : `NAI connected! Anlas ${data.anlas.toLocaleString()}${data.opusActive ? ' · Opus Active' : ''}`,
        );
      } else {
        onToast(data.error ?? 'NAI connection failed', true);
      }
    } finally {
      setTestingToken(false);
    }
  };

  const handleGenerate = async () => {
    if (!project || !activeScene || !config || generating) return;
    if (!config.hasToken) {
      setTab('setup');
      onToast(t('forgeTokenMissing'), true);
      return;
    }
    if (!composedPositive.trim()) {
      onToast(
        locale === 'ko' ? '프롬프트를 먼저 입력하세요' : 'Enter a prompt before generating',
        true,
      );
      return;
    }

    // Ensure latest project state is saved before generation
    await persistProject(project, true);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setGenerating(true);
    try {
      const parsedSeed = seedInput.trim() ? Number(seedInput.trim()) : undefined;
      const composedVariants =
        useRandomVariants && activeScene.slotVariants && activeScene.slotVariants.length > 1
          ? activeScene.slotVariants.map((variant) =>
              expandChunksPreview(
                joinPromptParts([
                  project.globalPositive,
                  activeChar?.prompt,
                  variant,
                  project.globalSuffix,
                ]),
                project.chunks,
              ),
            )
          : undefined;
      const resp = await fetch('/api/forge/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          sceneId: activeScene.id,
          prompt: composedPositive,
          promptVariants: composedVariants,
          negativePrompt: composedNegative,
          width: activeScene.width,
          height: activeScene.height,
          count: genCount,
          seed: Number.isInteger(parsedSeed) && (parsedSeed ?? 0) > 0 ? parsedSeed : undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        drafts?: ForgeDraftItem[];
        project?: ForgeProject;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Generation failed', true);
      } else {
        if (data.project) {
          preserveOuterScroll(() => setProject(data.project!));
        }
        onToast(
          locale === 'ko'
            ? `후보 이미지 ${data.drafts?.length ?? 0}장을 생성했습니다`
            : `Generated ${data.drafts?.length ?? 0} draft image(s)`,
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        onToast(locale === 'ko' ? '생성을 중단했습니다' : 'Generation cancelled');
      } else {
        onToast(err instanceof Error ? err.message : String(err), true);
      }
    } finally {
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const handlePromoteDraft = async (
    draft: ForgeDraftItem,
    scene: ForgeScene,
    opts?: { setAsIcon?: boolean },
  ) => {
    setPromotingId(draft.id);
    try {
      const url = draftImageUrl(draft.sceneId, draft.filename);
      let bodyBytes: Uint8Array | null = null;
      let ext = 'png';
      if (promoteWebp) {
        bodyBytes = await convertUrlToWebpBytes(url, 0.9);
        if (bodyBytes && bodyBytes.byteLength > 0) {
          ext = 'webp';
        }
      }
      const baseName = slugifyAssetName(scene.assetName || scene.name);
      const targetFilename = `${baseName}.${ext}`;
      const params = new URLSearchParams({
        sceneId: draft.sceneId,
        draftFilename: draft.filename,
        targetFilename,
      });
      if (scene.subdir.trim()) params.set('subdir', scene.subdir.trim());
      if (opts?.setAsIcon) params.set('setAsIcon', '1');

      const resp = await fetch(`/api/forge/promote?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bodyBytes ? new Uint8Array(bodyBytes) : new Uint8Array(0),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        relPath?: string;
        project?: ForgeProject;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Promote failed', true);
      } else {
        if (data.project) preserveOuterScroll(() => setProject(data.project!));
        onToast(
          locale === 'ko'
            ? `에셋으로 승격했습니다 → ${data.relPath}${opts?.setAsIcon ? ' (대표 아이콘)' : ''}`
            : `Promoted to ${data.relPath}${opts?.setAsIcon ? ' (Main Icon)' : ''}`,
        );
      }
    } finally {
      setPromotingId(null);
    }
  };

  const handleDeleteDrafts = async (items: Array<{ sceneId: string; filename: string }>) => {
    if (items.length === 0) return;
    const resp = await fetch('/api/forge/draft/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      deleted?: number;
      project?: ForgeProject;
      error?: string;
    };
    if (!resp.ok || !data.ok) {
      onToast(data.error ?? 'Delete failed', true);
    } else {
      if (data.project) preserveOuterScroll(() => setProject(data.project!));
      setSelectedDraftFiles(new Set());
      onToast(
        locale === 'ko'
          ? `후보 이미지 ${data.deleted ?? items.length}장을 삭제했습니다`
          : `Deleted ${data.deleted ?? items.length} draft(s)`,
      );
    }
  };

  // --- Worldcup Tournament Logic ---
  const startWorldcupForScene = (scene: ForgeScene) => {
    if (scene.drafts.length < 2) {
      onToast(
        locale === 'ko'
          ? '월드컵을 시작하려면 후보 이미지가 2장 이상 필요합니다'
          : 'Need at least 2 draft images to start Worldcup',
        true,
      );
      return;
    }
    const shuffled = [...scene.drafts].sort(() => Math.random() - 0.5);
    setWorldcup({
      sceneId: scene.id,
      roundQueue: shuffled,
      nextRound: [],
      pairIndex: 0,
      roundTotal: Math.floor(shuffled.length / 2),
      winner: null,
      allPool: [...scene.drafts],
    });
    setTab('worldcup');
  };

  const pickWorldcupWinner = useCallback((chosen: ForgeDraftItem) => {
    setWorldcup((prev) => {
      if (!prev || prev.winner) return prev;
      const nextRound = [...prev.nextRound, chosen];
      const nextPairIndex = prev.pairIndex + 1;
      const consumed = nextPairIndex * 2;

      // More pairs left in current round
      if (consumed + 1 < prev.roundQueue.length) {
        return { ...prev, nextRound, pairIndex: nextPairIndex };
      }

      // Carry over odd bye contestant if any
      const finalists = [...nextRound];
      if (consumed < prev.roundQueue.length) {
        finalists.push(prev.roundQueue[consumed]!);
      }

      if (finalists.length === 1) {
        return { ...prev, nextRound: finalists, winner: finalists[0]! };
      }

      return {
        ...prev,
        roundQueue: finalists,
        nextRound: [],
        pairIndex: 0,
        roundTotal: Math.floor(finalists.length / 2),
        winner: null,
      };
    });
  }, []);

  const currentMatch = useMemo(() => {
    if (!worldcup || worldcup.winner) return null;
    const left = worldcup.roundQueue[worldcup.pairIndex * 2];
    const right = worldcup.roundQueue[worldcup.pairIndex * 2 + 1];
    if (!left || !right) return null;
    return { left, right };
  }, [worldcup]);

  useEffect(() => {
    if (tab !== 'worldcup' || !currentMatch) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === '1' || e.key === 'ArrowLeft') {
        e.preventDefault();
        pickWorldcupWinner(currentMatch.left);
      } else if (e.key === '2' || e.key === 'ArrowRight') {
        e.preventDefault();
        pickWorldcupWinner(currentMatch.right);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, currentMatch, pickWorldcupWinner]);

  // --- Character & Emotion Scene Helpers ---
  const handleAddCharacterFromLore = () => {
    if (!project) return;
    const entry = state.ir?.lorebook.entries.find((e) => e.uid === loreImportUid);
    const name = entry?.title ?? state.ir?.card.name ?? 'New Character';
    const id = makeId('char');
    const nextChar: ForgeCharacterPreset = {
      id,
      name,
      loreUid: entry?.uid,
      prompt: '',
      negative: '',
      defaultSubdir: 'portraits',
    };
    updateProjectField((p) => ({
      ...p,
      characters: [...p.characters, nextChar],
    }));
    setLoreImportUid('');
    onToast(
      locale === 'ko'
        ? `캐릭터 프리셋 "${name}"을 추가했습니다`
        : `Added character preset "${name}"`,
    );
  };

  const handleGenerateEmotionScenes = (charPreset: ForgeCharacterPreset) => {
    if (!project) return;
    const slug = slugifyAssetName(charPreset.name);
    const newScenes: ForgeScene[] = EMOTION_TEMPLATES.map((em) => ({
      id: makeId('scene'),
      name: `${charPreset.name} — ${locale === 'ko' ? em.labelKo : em.labelEn}`,
      characterId: charPreset.id,
      prompt: `@Style, @Portrait, ${em.tags}`,
      negative: '',
      assetName: `${slug}_${em.key}`,
      subdir: charPreset.defaultSubdir || 'portraits',
      width: config?.width ?? 832,
      height: config?.height ?? 1216,
      drafts: [],
    }));
    const next: ForgeProject = {
      ...project,
      scenes: [...project.scenes, ...newScenes],
    };
    void persistProject(next, true);
    setActiveSceneId(newScenes[0]!.id);
    onToast(
      locale === 'ko'
        ? `"${charPreset.name}" 감정 6종 씬을 생성했습니다`
        : `Created 6 emotion scenes for "${charPreset.name}"`,
    );
  };

  const activeDrafts = activeScene?.drafts ?? [];
  const allDraftsSelected =
    activeDrafts.length > 0 && activeDrafts.every((d) => selectedDraftFiles.has(d.filename));

  const toggleAllDrafts = () => {
    preserveOuterScroll(() => {
      if (allDraftsSelected) {
        setSelectedDraftFiles(new Set());
      } else {
        setSelectedDraftFiles(new Set(activeDrafts.map((d) => d.filename)));
      }
    });
  };

  const toggleOneDraft = (filename: string) => {
    preserveOuterScroll(() => {
      setSelectedDraftFiles((prev) => {
        const next = new Set(prev);
        if (next.has(filename)) next.delete(filename);
        else next.add(filename);
        return next;
      });
    });
  };

  const worldcupScene = useMemo(
    () => project?.scenes.find((s) => s.id === worldcup?.sceneId) ?? null,
    [project, worldcup?.sceneId],
  );

  return (
    <div ref={rootRef}>
      <input
        ref={sdImportInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportSdStudioFile(f);
        }}
      />
      {/* Header */}
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <IconWand size={16} style={{ color: 'var(--accent)' }} />
            <span>{t('forgeTitle')}</span>
            {config?.hasToken ? (
              <span className="badge badge-ok">{t('forgeTokenConnected')}</span>
            ) : (
              <span className="badge badge-warn">NAI Token OFF</span>
            )}
            {account?.ok && (
              <span className="badge badge-info">
                Anlas {account.anlas.toLocaleString()}
                {account.opusActive ? ' · Opus' : ''}
              </span>
            )}
          </h2>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={importingSd}
            onClick={() => sdImportInputRef.current?.click()}
            title={
              locale === 'ko'
                ? 'SDStudio 씬·프롬프트 프리셋 JSON 파일(예: 80종공유용.json)을 그대로 불러옵니다'
                : 'Import an SDStudio preset JSON file (scenes, front/back prompts, library pieces)'
            }
          >
            <IconUpload size={13} style={{ color: 'var(--accent)' }} />
            <span>
              {importingSd
                ? locale === 'ko'
                  ? '불러오는 중...'
                  : 'Importing...'
                : locale === 'ko'
                  ? 'SDStudio JSON 불러오기'
                  : 'Import SDStudio JSON'}
            </span>
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenAssets}>
            <IconImage size={13} />
            <span>
              {t('itemAssets')} ({state.ir?.assets.length ?? 0})
            </span>
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="forge-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'scenes'}
          className={`btn btn-sm ${tab === 'scenes' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setTab('scenes')}
        >
          <IconSparkles size={13} />
          <span>
            {t('forgeTabScenes')} ({project?.scenes.length ?? 0})
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'worldcup'}
          className={`btn btn-sm ${tab === 'worldcup' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setTab('worldcup')}
        >
          <IconTrophy size={13} />
          <span>
            {t('forgeTabWorldcup')} ({totalDraftCount})
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'setup'}
          className={`btn btn-sm ${tab === 'setup' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setTab('setup')}
        >
          <IconSettings size={13} />
          <span>{t('forgeTabSetup')}</span>
        </button>
      </div>

      {/* NovelAI ToS Notice */}
      <div className="forge-tos-banner">
        <IconInfo size={14} style={{ flexShrink: 0, color: 'var(--info)' }} />
        <span>{t('forgeTosNotice')}</span>
      </div>

      {/* ==================== TAB 1: SCENES ==================== */}
      {tab === 'scenes' && project && config && (
        <div>
          {!config.hasToken && (
            <div className="card-box" style={{ borderColor: 'var(--warn)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12.5 }}>{t('forgeTokenMissing')}</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('setup')}>
                <IconKey size={13} />
                <span>{t('forgeTabSetup')}</span>
              </button>
            </div>
          )}

          {/* Global Prompt, Chunks & Characters Collapsible Card */}
          <div className="card-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: showGlobalPanel ? 12 : 0 }}>
              <h3 className="card-title" style={{ fontSize: 13.5 }}>
                <IconSparkles size={14} style={{ color: 'var(--accent)' }} />
                <span>
                  {locale === 'ko'
                    ? '공통 프롬프트 · @조각(Chunks) · 캐릭터 프리셋'
                    : 'Global Prompts · @Chunks · Character Presets'}
                </span>
              </h3>
              <button
                type="button"
                className="toggle-btn"
                aria-pressed={showGlobalPanel}
                onClick={() => setShowGlobalPanel((v) => !v)}
              >
                <span>{showGlobalPanel ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            {showGlobalPanel && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="form-grid">
                  <div className="field-group">
                    <label className="field-label">
                      {locale === 'ko' ? '전역 앞부분 프롬프트 (Front · 화풍/작가태그)' : 'Global Front Prompt'}
                    </label>
                    <textarea
                      className="textarea mono"
                      rows={2}
                      value={project.globalPositive}
                      onChange={(e) =>
                        updateProjectField((p) => ({ ...p, globalPositive: e.target.value }))
                      }
                      placeholder="1girl, solo, soft lighting..."
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label">
                      {locale === 'ko' ? '전역 뒷부분 프롬프트 (Back · 퀄리티/마무리)' : 'Global Back Prompt'}
                    </label>
                    <textarea
                      className="textarea mono"
                      rows={2}
                      value={project.globalSuffix ?? ''}
                      onChange={(e) =>
                        updateProjectField((p) => ({ ...p, globalSuffix: e.target.value }))
                      }
                      placeholder="colorized, anime, {best quality, very aesthetic}..."
                    />
                  </div>
                </div>
                <div className="field-group">
                  <label className="field-label">
                    {locale === 'ko' ? '전역 부정 프롬프트 (UC 추가)' : 'Global Negative Prompt (Extra UC)'}
                  </label>
                  <textarea
                    className="textarea mono"
                    rows={2}
                    value={project.globalNegative}
                    onChange={(e) =>
                      updateProjectField((p) => ({ ...p, globalNegative: e.target.value }))
                    }
                    placeholder="extra fingers, text, watermark..."
                  />
                </div>

                {/* Chunks (supports both @Chunk and SDStudio <Lib.piece> with inline editing) */}
                <div>
                  <div className="field-label" style={{ marginBottom: 6 }}>
                    {locale === 'ko'
                      ? '프롬프트 조각 (@Name · SDStudio <라이브러리.조각> 직접 편집 및 클릭 삽입)'
                      : 'Prompt Chunks (@Name & SDStudio <Lib.piece> — click to insert or edit inline)'}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
                    {project.chunks.map((ch) => {
                      const isSdSyntax = ch.name.includes('.');
                      const tokenText = isSdSyntax ? `<${ch.name}>` : `@${ch.name}`;
                      return (
                        <div key={ch.id} className="forge-char-row">
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ minWidth: 160, justifyContent: 'flex-start' }}
                            title={locale === 'ko' ? '클릭하여 현재 씬 프롬프트에 삽입' : 'Click to insert into scene'}
                            onClick={() => {
                              if (!activeScene) return;
                              const nextPrompt = activeScene.prompt.trim()
                                ? `${activeScene.prompt.trim()}, ${tokenText}`
                                : tokenText;
                              updateActiveScene({ prompt: nextPrompt });
                            }}
                          >
                            <span className="mono" style={{ fontSize: 11.5 }}>{tokenText}</span>
                          </button>
                          <input
                            type="text"
                            className="input mono"
                            style={{ flex: 1, minWidth: 200 }}
                            value={ch.content}
                            placeholder={
                              locale === 'ko'
                                ? '조각 내용 입력 (비우면 전송 시 자동 생략)'
                                : 'Piece content (blank = omitted cleanly)'
                            }
                            onChange={(e) =>
                              updateProjectField((p) => ({
                                ...p,
                                chunks: p.chunks.map((c) =>
                                  c.id === ch.id ? { ...c, content: e.target.value } : c,
                                ),
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ color: 'var(--text-subtle)' }}
                            aria-label={`Delete ${tokenText}`}
                            onClick={() =>
                              updateProjectField((p) => ({
                                ...p,
                                chunks: p.chunks.filter((c) => c.id !== ch.id),
                              }))
                            }
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      className="input"
                      style={{ width: 140 }}
                      value={newChunkName}
                      onChange={(e) => setNewChunkName(e.target.value)}
                      placeholder={locale === 'ko' ? '조각 이름 (예: Lighting)' : 'Chunk name'}
                    />
                    <input
                      type="text"
                      className="input"
                      style={{ flex: 1, minWidth: 200 }}
                      value={newChunkContent}
                      onChange={(e) => setNewChunkContent(e.target.value)}
                      placeholder={locale === 'ko' ? '태그 내용 (예: golden hour, rim light)' : 'Tags content'}
                    />
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!newChunkName.trim() || !newChunkContent.trim()}
                      onClick={() => {
                        const cleanName = newChunkName.trim().replace(/^@+/, '').replace(/\s+/g, '_');
                        updateProjectField((p) => ({
                          ...p,
                          chunks: [
                            ...p.chunks,
                            { id: makeId('chunk'), name: cleanName, content: newChunkContent.trim() },
                          ],
                        }));
                        setNewChunkName('');
                        setNewChunkContent('');
                      }}
                    >
                      <IconPlus size={12} />
                      <span>{locale === 'ko' ? '조각 추가' : 'Add Chunk'}</span>
                    </button>
                  </div>
                </div>

                {/* Character Presets synced with Lorebook */}
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <span className="field-label" style={{ margin: 0 }}>
                      {locale === 'ko' ? '캐릭터 외형 프리셋 (로어북 연동)' : 'Character Presets (Lorebook Linked)'}
                    </span>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <select
                        className="input"
                        style={{ width: 200 }}
                        value={loreImportUid}
                        onChange={(e) => setLoreImportUid(e.target.value)}
                      >
                        <option value="">
                          {locale === 'ko'
                            ? `현재 카드 (${state.ir?.card.name ?? 'Main'})`
                            : `Current Card (${state.ir?.card.name ?? 'Main'})`}
                        </option>
                        {(state.ir?.lorebook.entries ?? []).map((e) => (
                          <option key={e.uid} value={e.uid}>
                            {e.title}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="btn btn-sm" onClick={handleAddCharacterFromLore}>
                        <IconPlus size={12} />
                        <span>{locale === 'ko' ? '캐릭터 추가' : 'Add Character'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="forge-char-list">
                    {project.characters.map((ch) => (
                      <div key={ch.id} className="forge-char-row">
                        <input
                          type="text"
                          className="input"
                          style={{ width: 130 }}
                          value={ch.name}
                          onChange={(e) =>
                            updateProjectField((p) => ({
                              ...p,
                              characters: p.characters.map((c) =>
                                c.id === ch.id ? { ...c, name: e.target.value } : c,
                              ),
                            }))
                          }
                        />
                        <input
                          type="text"
                          className="input mono"
                          style={{ flex: 1, minWidth: 200 }}
                          value={ch.prompt}
                          placeholder={
                            locale === 'ko'
                              ? '캐릭터 고정 외형 태그 (예: long silver hair, amber eyes, black coat)'
                              : 'Fixed appearance tags (e.g. long silver hair, amber eyes)'
                          }
                          onChange={(e) =>
                            updateProjectField((p) => ({
                              ...p,
                              characters: p.characters.map((c) =>
                                c.id === ch.id ? { ...c, prompt: e.target.value } : c,
                              ),
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleGenerateEmotionScenes(ch)}
                          title={
                            locale === 'ko'
                              ? '기본/미소/당황/분노/슬픔/놀람 6개 씬을 자동 추가합니다'
                              : 'Auto-create 6 emotion scenes'
                          }
                        >
                          <IconSparkles size={12} />
                          <span>{locale === 'ko' ? '감정 6종 씬' : '6 Emotions'}</span>
                        </button>
                        {project.characters.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            style={{ color: 'var(--err)' }}
                            onClick={() =>
                              updateProjectField((p) => ({
                                ...p,
                                characters: p.characters.filter((c) => c.id !== ch.id),
                              }))
                            }
                            aria-label={`Delete ${ch.name}`}
                          >
                            <IconTrash size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2-Column Scene Workspace */}
          <div className="forge-layout">
            {/* Left Scene Sidebar */}
            <div className="forge-scene-list card-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span className="field-label" style={{ margin: 0 }}>
                  {locale === 'ko' ? '씬 목록' : 'Scenes'} ({project.scenes.length})
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const id = makeId('scene');
                    const firstChar = project.characters[0];
                    const nextScene: ForgeScene = {
                      id,
                      name: locale === 'ko' ? `새 씬 ${project.scenes.length + 1}` : `Scene ${project.scenes.length + 1}`,
                      characterId: firstChar?.id,
                      prompt: '@Style, @Portrait',
                      negative: '',
                      assetName: `scene_${project.scenes.length + 1}`,
                      subdir: firstChar?.defaultSubdir || 'portraits',
                      width: config.width,
                      height: config.height,
                      drafts: [],
                    };
                    updateProjectField((p) => ({ ...p, scenes: [...p.scenes, nextScene] }));
                    setActiveSceneId(id);
                    setSelectedDraftFiles(new Set());
                  }}
                >
                  <IconPlus size={12} />
                  <span>{locale === 'ko' ? '추가' : 'Add'}</span>
                </button>
              </div>

              <div className="explorer-search-wrap" style={{ marginBottom: 8 }}>
                <IconSearch size={13} className="explorer-search-icon" />
                <input
                  type="text"
                  className="input explorer-search-input"
                  value={sceneSearch}
                  onChange={(e) => setSceneSearch(e.target.value)}
                  placeholder={locale === 'ko' ? '씬 검색...' : 'Filter scenes...'}
                  aria-label="Filter scenes"
                />
              </div>

              <div className="forge-scene-scroll">
                {filteredScenes.map((sc) => {
                  const promotedCount = sc.drafts.filter((d) => d.promotedTo).length;
                  const active = activeScene?.id === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      className={`forge-scene-item ${active ? 'active' : ''}`}
                      onClick={() => {
                        setActiveSceneId(sc.id);
                        setSelectedDraftFiles(new Set());
                      }}
                    >
                      <div style={{ minWidth: 0, textAlign: 'left' }}>
                        <div className="forge-scene-item-title">{sc.name}</div>
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-subtle)' }}>
                          {sc.assetName}
                          {sc.slotVariants && sc.slotVariants.length > 1
                            ? ` · ${sc.slotVariants.length}v`
                            : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
                        {promotedCount > 0 && <span className="badge badge-ok">✓</span>}
                        <span className="badge">{sc.drafts.length}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Active Scene Editor & Drafts */}
            {activeScene && (
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="card-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <h3 className="card-title" style={{ fontSize: 14 }}>
                      <span>{activeScene.name}</span>
                      <span className="badge">{activeModelSpec?.label ?? config.modelVersion}</span>
                    </h3>
                    {project.scenes.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        style={{ color: 'var(--err)' }}
                        onClick={() => {
                          const remaining = project.scenes.filter((s) => s.id !== activeScene.id);
                          updateProjectField((p) => ({ ...p, scenes: remaining }));
                          setActiveSceneId(remaining[0]?.id ?? '');
                        }}
                      >
                        <IconTrash size={12} />
                        <span>{locale === 'ko' ? '씬 삭제' : 'Delete Scene'}</span>
                      </button>
                    )}
                  </div>

                  <div className="form-grid">
                    <div className="field-group">
                      <label className="field-label">{locale === 'ko' ? '씬 이름' : 'Scene Name'}</label>
                      <input
                        type="text"
                        className="input"
                        value={activeScene.name}
                        onChange={(e) => updateActiveScene({ name: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label">{locale === 'ko' ? '연결 캐릭터 프리셋' : 'Character Preset'}</label>
                      <select
                        className="input"
                        value={activeScene.characterId ?? ''}
                        onChange={(e) => updateActiveScene({ characterId: e.target.value || undefined })}
                      >
                        <option value="">{locale === 'ko' ? '(없음)' : '(None)'}</option>
                        {project.characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field-group">
                      <label className="field-label">
                        {locale === 'ko' ? '승격 시 에셋 이름 ({{img::이름}})' : 'Target Asset Name'}
                      </label>
                      <input
                        type="text"
                        className="input mono"
                        value={activeScene.assetName}
                        onChange={(e) => updateActiveScene({ assetName: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label">{locale === 'ko' ? '하위 폴더 (assets/...)' : 'Subfolder (assets/...)'}</label>
                      <input
                        type="text"
                        className="input mono"
                        value={activeScene.subdir}
                        onChange={(e) => updateActiveScene({ subdir: e.target.value })}
                        placeholder="portraits"
                      />
                    </div>
                  </div>

                  {/* Resolution & Model Quick Bar */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                    {RESOLUTION_PRESETS.map((rp) => {
                      const activeRes = activeScene.width === rp.w && activeScene.height === rp.h;
                      return (
                        <button
                          key={`${rp.w}x${rp.h}`}
                          type="button"
                          className={`btn btn-sm ${activeRes ? 'btn-primary' : 'btn-ghost'}`}
                          onClick={() => updateActiveScene({ width: rp.w, height: rp.h })}
                        >
                          {locale === 'ko' ? rp.labelKo : rp.labelEn}
                        </button>
                      );
                    })}
                    {activeModelSpec?.supportsTransparentBackground && (
                      <button
                        type="button"
                        className="toggle-btn"
                        aria-pressed={config.transparentBackground}
                        onClick={() =>
                          void handleSaveConfigPatch(
                            { transparentBackground: !config.transparentBackground },
                            false,
                          )
                        }
                      >
                        <span>
                          {locale === 'ko' ? 'V5 투명 배경' : 'V5 Transparent BG'}:{' '}
                          {config.transparentBackground ? 'ON' : 'OFF'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* SDStudio Multi-Slot Variations Bar */}
                  {activeScene.slotVariants && activeScene.slotVariants.length > 1 && (
                    <div className="forge-variants-bar">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                        <span className="field-label" style={{ margin: 0 }}>
                          {locale === 'ko'
                            ? `SDStudio 변형 슬롯 (${activeScene.slotVariants.length}개)`
                            : `SDStudio Slot Variants (${activeScene.slotVariants.length})`}
                        </span>
                        <button
                          type="button"
                          className="toggle-btn"
                          aria-pressed={useRandomVariants}
                          onClick={() => setUseRandomVariants((v) => !v)}
                        >
                          <span>
                            {locale === 'ko' ? '생성 시 랜덤 변형' : 'Random Variant on Gen'}:{' '}
                            {useRandomVariants ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {activeScene.slotVariants.map((variant, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`btn btn-sm ${activeScene.prompt === variant ? 'btn-primary' : 'btn-ghost'}`}
                            title={variant}
                            onClick={() => updateActiveScene({ prompt: variant })}
                          >
                            #{idx + 1}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Scene Prompts */}
                  <div className="field-group" style={{ marginBottom: 8 }}>
                    <label className="field-label">
                      {locale === 'ko' ? '씬 프롬프트 (감정 · 포즈 · 배경 · @조각)' : 'Scene Prompt (emotion, pose, bg, @Chunk)'}
                    </label>
                    <textarea
                      className="textarea mono"
                      rows={3}
                      value={activeScene.prompt}
                      onChange={(e) => updateActiveScene({ prompt: e.target.value })}
                      placeholder="@Style, @Portrait, happy smile, classroom background..."
                    />
                  </div>
                  <div className="field-group" style={{ marginBottom: 10 }}>
                    <label className="field-label">{locale === 'ko' ? '씬 부정 프롬프트 (선택)' : 'Scene Negative Prompt (optional)'}</label>
                    <input
                      type="text"
                      className="input mono"
                      value={activeScene.negative}
                      onChange={(e) => updateActiveScene({ negative: e.target.value })}
                    />
                  </div>

                  {/* Composed Prompt Live Preview */}
                  <div className="forge-prompt-preview">
                    <div className="field-label" style={{ marginBottom: 3 }}>
                      {locale === 'ko' ? '최종 전송 프롬프트 미리보기 (전역 + 캐릭터 + 씬 + @조각 확장)' : 'Final Composed Prompt Preview'}
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', wordBreak: 'break-word' }}>
                      {composedPositive || '(empty)'}
                    </div>
                  </div>

                  {/* Generate Bar */}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {([1, 2, 4] as const).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`btn btn-sm ${genCount === n ? 'btn-primary' : ''}`}
                          onClick={() => setGenCount(n)}
                        >
                          {n}{locale === 'ko' ? '장' : 'x'}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      className="input mono"
                      style={{ width: 140 }}
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder={locale === 'ko' ? '시드 (비우면 랜덤)' : 'Seed (random)'}
                    />
                    {generating ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => abortRef.current?.abort()}
                      >
                        {t('forgeCancelBtn')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleGenerate()}
                      >
                        <IconWand size={13} />
                        <span>
                          {t('forgeGenerateBtn')} ({genCount}{locale === 'ko' ? '장' : 'x'})
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="toggle-btn"
                      style={{ marginLeft: 'auto' }}
                      aria-pressed={promoteWebp}
                      onClick={() => setPromoteWebp((v) => !v)}
                    >
                      <span>
                        {locale === 'ko' ? '승격 시 WebP 변환' : 'Convert to WebP'}:{' '}
                        {promoteWebp ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Candidate Drafts Grid */}
                <div className="card-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <h3 className="card-title" style={{ fontSize: 13.5 }}>
                        <span>
                          {locale === 'ko' ? '생성 후보 (임시 보관 · Git 미추적)' : 'Candidate Drafts (Git-ignored)'}
                        </span>
                        <span className="badge">{activeDrafts.length}</span>
                      </h3>
                      <label className="asset-select-all">
                        <input
                          type="checkbox"
                          checked={allDraftsSelected}
                          disabled={activeDrafts.length === 0}
                          onChange={toggleAllDrafts}
                        />
                        <span>{t('selectAll')}</span>
                      </label>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {selectedDraftFiles.size > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() =>
                            void handleDeleteDrafts(
                              Array.from(selectedDraftFiles).map((filename) => ({
                                sceneId: activeScene.id,
                                filename,
                              })),
                            )
                          }
                        >
                          <IconTrash size={12} />
                          <span>
                            {t('assetsDeleteSelected')} ({selectedDraftFiles.size})
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={activeDrafts.length < 2}
                        onClick={() => startWorldcupForScene(activeScene)}
                      >
                        <IconTrophy size={13} />
                        <span>
                          {t('forgeStartWorldcup')} ({activeDrafts.length})
                        </span>
                      </button>
                    </div>
                  </div>

                  {activeDrafts.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)', fontSize: 12.5, padding: '20px 8px', textAlign: 'center' }}>
                      {locale === 'ko'
                        ? '아직 이 씬의 후보 이미지가 없습니다. 위에서 [이미지 생성]을 눌러 후보를 뽑고 월드컵으로 베스트 컷을 골라보세요.'
                        : 'No drafts for this scene yet. Click [Generate] above to create candidates.'}
                    </div>
                  ) : (
                    <div className="asset-grid">
                      {activeDrafts.map((d) => {
                        const checked = selectedDraftFiles.has(d.filename);
                        const busy = promotingId === d.id;
                        return (
                          <div key={d.id} className={`asset-card ${checked ? 'selected' : ''}`}>
                            <div className="asset-card-top">
                              <label className="asset-checkbox-wrap">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleOneDraft(d.filename)}
                                  aria-label={d.filename}
                                />
                              </label>
                              {d.promotedTo ? (
                                <span className="badge badge-ok" title={d.promotedTo}>
                                  <IconCheck size={10} /> {locale === 'ko' ? '승격됨' : 'Promoted'}
                                </span>
                              ) : (
                                <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-subtle)' }}>
                                  #{d.seed}
                                </span>
                              )}
                            </div>

                            <div className="asset-thumb-wrap asset-checkerboard" style={{ cursor: 'default' }}>
                              <img
                                src={draftImageUrl(d.sceneId, d.filename)}
                                alt={`seed ${d.seed}`}
                                loading="lazy"
                                className="asset-thumb"
                              />
                            </div>

                            <div className="asset-meta">
                              <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                {d.width}×{d.height} · seed {d.seed}
                              </div>
                              {d.promotedTo && (
                                <div className="asset-sub mono">{d.promotedTo}</div>
                              )}
                            </div>

                            <div className="asset-actions">
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={busy}
                                onClick={() => void handlePromoteDraft(d, activeScene)}
                              >
                                <IconCheck size={12} />
                                <span>{promoteWebp ? t('forgePromoteWebp') : 'PNG'}</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busy}
                                onClick={() => void handlePromoteDraft(d, activeScene, { setAsIcon: true })}
                                title={t('forgePromoteIcon')}
                              >
                                <IconStar size={12} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                style={{ color: 'var(--err)', marginLeft: 'auto' }}
                                onClick={() =>
                                  void handleDeleteDrafts([{ sceneId: d.sceneId, filename: d.filename }])
                                }
                                title={t('assetsDeleteBtn')}
                              >
                                <IconTrash size={12} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: IMAGE WORLDCUP ==================== */}
      {tab === 'worldcup' && project && (
        <div className="card-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
            <h3 className="card-title">
              <IconTrophy size={16} style={{ color: 'var(--warn)' }} />
              <span>{locale === 'ko' ? '이미지 월드컵 (1:1 토너먼트 선택)' : 'Image Worldcup (1v1 Tournament)'}</span>
            </h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <select
                className="input"
                style={{ width: 220 }}
                value={worldcup?.sceneId ?? activeScene?.id ?? ''}
                onChange={(e) => {
                  const sc = project.scenes.find((s) => s.id === e.target.value);
                  if (sc) startWorldcupForScene(sc);
                }}
              >
                {project.scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name} ({sc.drafts.length})
                  </option>
                ))}
              </select>
              {activeScene && activeScene.drafts.length >= 2 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => startWorldcupForScene(worldcupScene ?? activeScene)}
                >
                  <IconRefresh size={12} />
                  <span>{locale === 'ko' ? '새 토너먼트' : 'Restart'}</span>
                </button>
              )}
            </div>
          </div>

          {!worldcup ? (
            <div style={{ textAlign: 'center', padding: 36, color: 'var(--text-muted)' }}>
              <IconTrophy size={32} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div style={{ marginBottom: 12 }}>
                {locale === 'ko'
                  ? '씬에서 후보 이미지를 2장 이상 생성한 뒤 월드컵을 시작하세요.'
                  : 'Generate at least 2 candidates in a scene, then start the Worldcup.'}
              </div>
              {activeScene && activeScene.drafts.length >= 2 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => startWorldcupForScene(activeScene)}
                >
                  <IconTrophy size={13} />
                  <span>
                    {activeScene.name} — {t('forgeStartWorldcup')} ({activeScene.drafts.length})
                  </span>
                </button>
              )}
            </div>
          ) : worldcup.winner && worldcupScene ? (
            <div className="forge-worldcup-winner">
              <div className="badge badge-ok" style={{ fontSize: 12.5, padding: '4px 10px' }}>
                <IconTrophy size={13} /> {locale === 'ko' ? '최종 우승 컷!' : 'Tournament Winner!'}
              </div>
              <div className="forge-winner-stage asset-checkerboard">
                <img
                  src={draftImageUrl(worldcup.winner.sceneId, worldcup.winner.filename)}
                  alt="Winner"
                  className="asset-lightbox-img"
                />
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {worldcupScene.name} → assets/{worldcupScene.subdir ? `${worldcupScene.subdir}/` : ''}
                {slugifyAssetName(worldcupScene.assetName)}.{promoteWebp ? 'webp' : 'png'} · seed{' '}
                {worldcup.winner.seed}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={promotingId === worldcup.winner.id}
                  onClick={() => void handlePromoteDraft(worldcup.winner!, worldcupScene)}
                >
                  <IconCheck size={14} />
                  <span>
                    {locale === 'ko'
                      ? `assets/로 승격 (${promoteWebp ? 'WebP' : 'PNG'})`
                      : `Promote to assets/ (${promoteWebp ? 'WebP' : 'PNG'})`}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={promotingId === worldcup.winner.id}
                  onClick={() =>
                    void handlePromoteDraft(worldcup.winner!, worldcupScene, { setAsIcon: true })
                  }
                >
                  <IconStar size={14} />
                  <span>{t('forgePromoteIcon')}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    const losers = worldcupScene.drafts
                      .filter((d) => d.filename !== worldcup.winner!.filename)
                      .map((d) => ({ sceneId: d.sceneId, filename: d.filename }));
                    if (losers.length > 0) void handleDeleteDrafts(losers);
                  }}
                >
                  <IconTrash size={14} />
                  <span>
                    {locale === 'ko' ? '탈락 후보 모두 정리' : 'Delete All Losers'}
                  </span>
                </button>
              </div>
            </div>
          ) : currentMatch ? (
            <div>
              <div style={{ textAlign: 'center', marginBottom: 12 }}>
                <span className="badge badge-info" style={{ fontSize: 12 }}>
                  {worldcup.roundQueue.length <= 2
                    ? locale === 'ko'
                      ? '결승전'
                      : 'Finals'
                    : `${worldcup.roundQueue.length}${locale === 'ko' ? '강' : '-Round'}`}{' '}
                  · {worldcup.pairIndex + 1} / {Math.max(1, worldcup.roundTotal)}
                </span>
                <span style={{ marginLeft: 10, fontSize: 12, color: 'var(--text-subtle)' }}>
                  {locale === 'ko' ? '클릭 또는 키보드 [1 / ←] · [2 / →]로 선택' : 'Click or press [1 / ←] · [2 / →]'}
                </span>
              </div>

              <div className="forge-worldcup-arena">
                {[
                  { side: '1', item: currentMatch.left },
                  { side: '2', item: currentMatch.right },
                ].map(({ side, item }) => (
                  <button
                    key={item.id}
                    type="button"
                    className="forge-worldcup-card"
                    onClick={() => pickWorldcupWinner(item)}
                  >
                    <div className="forge-worldcup-img-wrap asset-checkerboard">
                      <img
                        src={draftImageUrl(item.sceneId, item.filename)}
                        alt={`Candidate ${side}`}
                        className="forge-worldcup-img"
                      />
                    </div>
                    <div className="forge-worldcup-footer">
                      <span className="badge badge-info">#{side}</span>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        seed {item.seed} · {item.width}×{item.height}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* ==================== TAB 3: NAI SETUP ==================== */}
      {tab === 'setup' && config && (
        <div className="card-box">
          <h3 className="card-title" style={{ marginBottom: 6 }}>
            <IconKey size={15} style={{ color: 'var(--accent)' }} />
            <span>
              {locale === 'ko'
                ? 'NovelAI Persistent API Token (로컬 격리 저장)'
                : 'NovelAI Persistent API Token (Local-Only Storage)'}
            </span>
          </h3>
          <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-muted)' }}>
            {locale === 'ko'
              ? `토큰은 봇 Git 저장소가 아닌 로컬 전용 경로(${config.configPath})에 권한 0600으로만 저장됩니다. NovelAI 웹 → Account Settings → Get Persistent API Token에서 발급받을 수 있습니다.`
              : `Token is stored strictly in local machine config (${config.configPath}, mode 0600) — never inside your bot Git repo.`}
          </p>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
            <input
              type="password"
              className="input mono"
              style={{ flex: 1, minWidth: 260 }}
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder={
                config.hasToken
                  ? `${locale === 'ko' ? '저장됨' : 'Saved'}: ${config.tokenPreview} (${config.tokenSource})`
                  : 'pst-xxxxxxxxxxxxxxxx...'
              }
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={savingConfig || !tokenInput.trim()}
              onClick={async () => {
                await handleSaveConfigPatch({ naiToken: tokenInput.trim() });
                setTokenInput('');
              }}
            >
              {locale === 'ko' ? '토큰 저장' : 'Save Token'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={testingToken || (!config.hasToken && !tokenInput.trim())}
              onClick={() => void handleTestToken()}
            >
              {testingToken ? t('aiTesting') : locale === 'ko' ? '연결 · 잔량 확인' : 'Test & Check Anlas'}
            </button>
            {config.hasToken && config.tokenSource === 'config' && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => void handleSaveConfigPatch({ clearToken: true })}
              >
                {locale === 'ko' ? '토큰 삭제' : 'Clear Token'}
              </button>
            )}
          </div>

          {account && (
            <div
              className="card-box"
              style={{
                borderColor: account.ok ? 'var(--ok)' : 'var(--err)',
                marginBottom: 14,
                fontSize: 12.5,
              }}
            >
              {account.ok ? (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>
                    <strong>Anlas:</strong> {account.anlas.toLocaleString()} (Fixed:{' '}
                    {account.fixedAnlas.toLocaleString()} + Paid: {account.purchasedAnlas.toLocaleString()})
                  </span>
                  <span>
                    <strong>Opus:</strong> {account.opusActive ? 'ACTIVE' : 'No'}
                    {account.opusUsagePercent !== null ? ` (${account.opusUsagePercent}%)` : ''}
                  </span>
                </div>
              ) : (
                <span style={{ color: 'var(--err)' }}>{account.error}</span>
              )}
            </div>
          )}

          {/* Generation Defaults */}
          <h4 className="field-label" style={{ marginBottom: 8 }}>
            {locale === 'ko' ? '기본 생성 파라미터 (V5 / V4.5 / V4)' : 'Default Generation Parameters'}
          </h4>
          <div className="form-grid">
            <div className="field-group">
              <label className="field-label">{locale === 'ko' ? '모델 버전' : 'Model Version'}</label>
              <select
                className="input"
                value={config.modelVersion}
                onChange={(e) =>
                  void handleSaveConfigPatch({ modelVersion: e.target.value as NaiModelVersion })
                }
              >
                {models.map((m) => (
                  <option key={m.version} value={m.version}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Sampler</label>
              <select
                className="input"
                value={config.sampler}
                disabled={Boolean(activeModelSpec?.fixedSettings)}
                onChange={(e) =>
                  void handleSaveConfigPatch({ sampler: e.target.value as NaiSampler })
                }
              >
                {(activeModelSpec?.supportedSamplers ?? ['k_euler_ancestral']).map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">
                Steps ({activeModelSpec?.fixedSettings ? `Fixed: ${activeModelSpec.fixedSettings.steps}` : config.steps})
              </label>
              <input
                type="number"
                className="input"
                min={1}
                max={50}
                disabled={Boolean(activeModelSpec?.fixedSettings)}
                value={activeModelSpec?.fixedSettings ? activeModelSpec.fixedSettings.steps : config.steps}
                onChange={(e) =>
                  void handleSaveConfigPatch({ steps: Number(e.target.value) }, false)
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">Prompt Guidance (Scale)</label>
              <input
                type="number"
                className="input"
                min={1}
                max={activeModelSpec?.maxScale ?? 10}
                step={0.5}
                value={config.scale}
                onChange={(e) =>
                  void handleSaveConfigPatch({ scale: Number(e.target.value) }, false)
                }
              />
            </div>

            <div className="field-group">
              <label className="field-label">Quality Preset</label>
              <select
                className="input"
                value={config.qualityPreset}
                onChange={(e) =>
                  void handleSaveConfigPatch({ qualityPreset: e.target.value as NaiQualityPreset })
                }
              >
                <option value="standard">Standard</option>
                <option value="light">Light</option>
                <option value="none">None</option>
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Undesired Content (UC) Preset</label>
              <select
                className="input"
                disabled={Boolean(activeModelSpec?.fixedSettings)}
                value={activeModelSpec?.fixedSettings ? 'heavy' : config.ucPreset}
                onChange={(e) =>
                  void handleSaveConfigPatch({ ucPreset: e.target.value as NaiUcPreset })
                }
              >
                <option value="heavy">Heavy</option>
                <option value="light">Light</option>
                <option value="humanFocus">Human Focus</option>
                <option value="furryFocus">Furry Focus</option>
                <option value="none">None</option>
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">Noise Schedule</label>
              <select
                className="input"
                disabled={Boolean(activeModelSpec?.forcedNoiseSchedule)}
                value={activeModelSpec?.forcedNoiseSchedule ?? config.noiseSchedule}
                onChange={(e) =>
                  void handleSaveConfigPatch({ noiseSchedule: e.target.value as NaiNoiseSchedule })
                }
              >
                <option value="karras">karras</option>
                <option value="exponential">exponential</option>
                <option value="polyexponential">polyexponential</option>
                <option value="native">native</option>
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">CFG Rescale (0 ~ 1)</label>
              <input
                type="number"
                className="input"
                min={0}
                max={1}
                step={0.05}
                disabled={activeModelSpec?.supportsCfgRescale === false}
                value={config.cfgRescale}
                onChange={(e) =>
                  void handleSaveConfigPatch({ cfgRescale: Number(e.target.value) }, false)
                }
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
            {activeModelSpec?.supportsVarietyPlus && (
              <button
                type="button"
                className="toggle-btn"
                aria-pressed={config.varietyPlus}
                onClick={() =>
                  void handleSaveConfigPatch({ varietyPlus: !config.varietyPlus })
                }
              >
                <span>Variety+: {config.varietyPlus ? 'ON' : 'OFF'}</span>
              </button>
            )}
            {activeModelSpec?.supportsTransparentBackground && (
              <button
                type="button"
                className="toggle-btn"
                aria-pressed={config.transparentBackground}
                onClick={() =>
                  void handleSaveConfigPatch({
                    transparentBackground: !config.transparentBackground,
                  })
                }
              >
                <span>
                  {locale === 'ko' ? 'V5 투명 배경' : 'V5 Transparent BG'}:{' '}
                  {config.transparentBackground ? 'ON' : 'OFF'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
