import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssetMediaType,
  StudioAssetItem,
  StudioAssetsListResponse,
  StudioWorkspaceState,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';
import {
  IconCopy,
  IconEdit,
  IconFileText,
  IconFilm,
  IconImage,
  IconMusic,
  IconRefresh,
  IconSearch,
  IconStar,
  IconTrash,
  IconUpload,
  IconWand,
  IconX,
} from './Icons.js';

interface AssetsManagerProps {
  state: StudioWorkspaceState;
  onToast: (msg: string, isError?: boolean) => void;
  onOpenForge?: () => void;
}

type FilterType = 'all' | 'image' | 'audio' | 'video' | 'other';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function assetUrl(relPath: string, rev: number, bust: number): string {
  return `/api/assets/file?path=${encodeURIComponent(relPath)}&v=${rev}-${bust}`;
}

export function AssetsManager({ state, onToast, onOpenForge }: AssetsManagerProps) {
  const { t, locale } = useI18n();

  const [assets, setAssets] = useState<StudioAssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(0);

  const [search, setSearch] = useState('');
  const [mediaFilter, setMediaFilter] = useState<FilterType>('all');
  const [subdir, setSubdir] = useState('');
  const [setFirstAsIcon, setSetFirstAsIcon] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [lightboxPath, setLightboxPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const rootRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);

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

  const fetchAssets = useCallback(async () => {
    try {
      const resp = await fetch('/api/assets', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as StudioAssetsListResponse;
      preserveOuterScroll(() => {
        setAssets(data.assets);
        setSelectedPaths((prev) => {
          const valid = new Set(data.assets.map((a) => a.relPath));
          const next = new Set<string>();
          for (const p of prev) {
            if (valid.has(p)) next.add(p);
          }
          return next;
        });
      });
    } finally {
      setLoading(false);
    }
  }, [preserveOuterScroll]);

  useEffect(() => {
    void fetchAssets();
  }, [fetchAssets, state.revision, state.targetDir]);

  const counts = useMemo(() => {
    const c = { all: assets.length, image: 0, audio: 0, video: 0, other: 0 };
    for (const a of assets) {
      if (a.mediaType === 'image') c.image++;
      else if (a.mediaType === 'audio') c.audio++;
      else if (a.mediaType === 'video') c.video++;
      else c.other++;
    }
    return c;
  }, [assets]);

  const totalBytes = useMemo(
    () => assets.reduce((sum, a) => sum + a.sizeBytes, 0),
    [assets],
  );

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (mediaFilter !== 'all') {
        if (mediaFilter === 'other') {
          if (a.mediaType === 'image' || a.mediaType === 'audio' || a.mediaType === 'video') {
            return false;
          }
        } else if (a.mediaType !== mediaFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.relPath.toLowerCase().includes(q) ||
        a.ext.toLowerCase().includes(q)
      );
    });
  }, [assets, search, mediaFilter]);

  const lightboxIndex = useMemo(() => {
    if (!lightboxPath) return -1;
    return filteredAssets.findIndex((a) => a.relPath === lightboxPath);
  }, [filteredAssets, lightboxPath]);

  const lightboxItem = useMemo(() => {
    if (!lightboxPath) return null;
    return assets.find((a) => a.relPath === lightboxPath) ?? null;
  }, [assets, lightboxPath]);

  useEffect(() => {
    if (lightboxItem) {
      setRenameDraft(lightboxItem.relPath.split('/').pop() ?? lightboxItem.relPath);
    }
  }, [lightboxItem?.relPath]);

  useEffect(() => {
    if (!lightboxPath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxPath(null);
      } else if (
        e.key === 'ArrowRight' &&
        !(e.target instanceof HTMLInputElement) &&
        lightboxIndex >= 0 &&
        lightboxIndex < filteredAssets.length - 1
      ) {
        setLightboxPath(filteredAssets[lightboxIndex + 1]!.relPath);
      } else if (
        e.key === 'ArrowLeft' &&
        !(e.target instanceof HTMLInputElement) &&
        lightboxIndex > 0
      ) {
        setLightboxPath(filteredAssets[lightboxIndex - 1]!.relPath);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxPath, lightboxIndex, filteredAssets]);

  const allFilteredSelected =
    filteredAssets.length > 0 && filteredAssets.every((a) => selectedPaths.has(a.relPath));

  const toggleSelectAll = () => {
    preserveOuterScroll(() => {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (allFilteredSelected) {
          for (const a of filteredAssets) next.delete(a.relPath);
        } else {
          for (const a of filteredAssets) next.add(a.relPath);
        }
        return next;
      });
    });
  };

  const toggleSelectOne = (relPath: string) => {
    preserveOuterScroll(() => {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.has(relPath)) next.delete(relPath);
        else next.add(relPath);
        return next;
      });
    });
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || uploading) return;
    setUploading(true);
    let uploadedCount = 0;
    let iconAssigned = false;
    let lastError: string | null = null;
    try {
      for (const file of files) {
        const isImage =
          file.type.startsWith('image/') ||
          /\.(png|webp|jpe?g|gif|avif|bmp|svg|ico)$/i.test(file.name);
        const makeIcon = setFirstAsIcon && !iconAssigned && isImage;
        const params = new URLSearchParams({ filename: file.name });
        if (subdir.trim()) params.set('subdir', subdir.trim());
        if (makeIcon) params.set('setAsIcon', '1');
        const bytes = await file.arrayBuffer();
        const resp = await fetch(`/api/assets/upload?${params.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: bytes,
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          relPath?: string;
          assets?: StudioAssetsListResponse;
          error?: string;
        };
        if (!resp.ok || !data.ok) {
          lastError = data.error ?? 'Upload failed';
        } else {
          uploadedCount++;
          if (makeIcon) iconAssigned = true;
          if (data.assets) {
            preserveOuterScroll(() => setAssets(data.assets!.assets));
          }
        }
      }
      setCacheBust((n) => n + 1);
      if (uploadedCount > 0) {
        onToast(
          locale === 'ko'
            ? `에셋 ${uploadedCount}개를 추가했습니다`
            : `Uploaded ${uploadedCount} asset(s)`,
        );
      }
      if (lastError) {
        onToast(lastError, true);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
    }
  };

  const handleReplaceFile = async (relPath: string, file: File) => {
    setBusyPath(relPath);
    try {
      const params = new URLSearchParams({
        filename: file.name,
        replacePath: relPath,
      });
      const bytes = await file.arrayBuffer();
      const resp = await fetch(`/api/assets/upload?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        assets?: StudioAssetsListResponse;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Replace failed', true);
      } else {
        if (data.assets) preserveOuterScroll(() => setAssets(data.assets!.assets));
        setCacheBust((n) => n + 1);
        onToast(
          locale === 'ko'
            ? `파일을 교체했습니다 (${relPath})`
            : `Replaced file (${relPath})`,
        );
      }
    } finally {
      setBusyPath(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  const handleSetIcon = async (relPath: string) => {
    setBusyPath(relPath);
    try {
      const resp = await fetch('/api/assets/set-icon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: relPath }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        assets?: StudioAssetsListResponse;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Failed to set icon', true);
      } else {
        if (data.assets) preserveOuterScroll(() => setAssets(data.assets!.assets));
        setCacheBust((n) => n + 1);
        onToast(
          locale === 'ko'
            ? `대표 아이콘을 변경했습니다 (${relPath})`
            : `Updated main icon (${relPath})`,
        );
      }
    } finally {
      setBusyPath(null);
    }
  };

  const handleRename = async (fromPath: string, newFilename: string) => {
    const trimmed = newFilename.trim();
    if (!trimmed) return;
    setBusyPath(fromPath);
    try {
      const resp = await fetch('/api/assets/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromPath, newFilename: trimmed }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        toPath?: string;
        assets?: StudioAssetsListResponse;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Rename failed', true);
      } else {
        if (data.assets) preserveOuterScroll(() => setAssets(data.assets!.assets));
        if (lightboxPath === fromPath && data.toPath) {
          setLightboxPath(data.toPath);
        }
        setCacheBust((n) => n + 1);
        onToast(
          locale === 'ko'
            ? `이름을 변경했습니다 → ${data.toPath ?? trimmed}`
            : `Renamed → ${data.toPath ?? trimmed}`,
        );
      }
    } finally {
      setBusyPath(null);
    }
  };

  const handleDeletePaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    const ok = window.confirm(`${t('assetsConfirmDelete')}\n\n${paths.slice(0, 6).join('\n')}${paths.length > 6 ? `\n... (+${paths.length - 6})` : ''}`);
    if (!ok) return;
    setBusyPath(paths[0] ?? null);
    try {
      const resp = await fetch('/api/assets/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        deleted?: string[];
        assets?: StudioAssetsListResponse;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Delete failed', true);
      } else {
        if (data.assets) preserveOuterScroll(() => setAssets(data.assets!.assets));
        if (lightboxPath && paths.includes(lightboxPath)) {
          setLightboxPath(null);
        }
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          for (const p of paths) next.delete(p);
          return next;
        });
        setCacheBust((n) => n + 1);
        onToast(
          locale === 'ko'
            ? `에셋 ${data.deleted?.length ?? paths.length}개를 삭제했습니다`
            : `Deleted ${data.deleted?.length ?? paths.length} asset(s)`,
        );
      }
    } finally {
      setBusyPath(null);
    }
  };

  const copyTag = async (tag: string) => {
    try {
      await navigator.clipboard.writeText(tag);
      onToast(`${t('assetsCopiedTag')}: ${tag}`);
    } catch {
      onToast(tag);
    }
  };

  const triggerReplaceFor = (relPath: string) => {
    replaceTargetRef.current = relPath;
    replaceInputRef.current?.click();
  };

  const renderMediaIcon = (mediaType: AssetMediaType, size = 34) => {
    if (mediaType === 'audio') return <IconMusic size={size} style={{ color: 'var(--info)' }} />;
    if (mediaType === 'video') return <IconFilm size={size} style={{ color: 'var(--accent)' }} />;
    return <IconFileText size={size} style={{ color: 'var(--text-muted)' }} />;
  };

  return (
    <div ref={rootRef}>
      {/* Hidden native inputs for upload & in-place replace */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept="image/*,audio/*,video/*,.woff,.woff2,.ttf,.otf"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFiles(e.target.files);
          }
        }}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/*,audio/*,video/*,.woff,.woff2,.ttf,.otf"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          const target = replaceTargetRef.current;
          if (file && target) {
            void handleReplaceFile(target, file);
          }
        }}
      />

      {/* Header */}
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <IconImage size={16} style={{ color: 'var(--accent)' }} />
            <span>{t('assetsTitle')}</span>
            <span className="badge">
              {assets.length} · {formatBytes(totalBytes)}
            </span>
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
            {t('assetsSubtitle')}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {onOpenForge && (
            <button type="button" className="btn btn-sm" onClick={onOpenForge}>
              <IconWand size={13} style={{ color: 'var(--accent)' }} />
              <span>{t('forgeOpenBtn')}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setCacheBust((n) => n + 1);
              void fetchAssets();
            }}
            title={t('refresh')}
          >
            <IconRefresh size={13} />
            <span>{t('refresh')}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={uploading}
            onClick={() => uploadInputRef.current?.click()}
          >
            <IconUpload size={13} />
            <span>{uploading ? t('assetsUploading') : t('assetsUploadBtn')}</span>
          </button>
        </div>
      </div>

      {/* Drag & Drop Upload Box */}
      <div className="card-box">
        <div
          className={`dropzone ${dragOver ? 'dragover' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => uploadInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              uploadInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
          style={{ padding: '18px 16px' }}
        >
          <IconUpload size={20} style={{ color: 'var(--accent)' }} />
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {uploading ? t('assetsUploading') : t('assetsDropHint')}
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-subtle)' }}>
            PNG · WebP · JPG · GIF · AVIF · MP3 · OGG · MP4 · WebM · WOFF2 → assets/
            {subdir.trim() ? `${subdir.trim().replace(/^\/+|\/+$/g, '')}/` : ''}
          </div>
        </div>

        <div className="asset-upload-options">
          <input
            type="text"
            className="input"
            style={{ maxWidth: 260 }}
            value={subdir}
            onChange={(e) => setSubdir(e.target.value)}
            placeholder={t('assetsSubdirPlaceholder')}
            aria-label={t('assetsSubdirPlaceholder')}
          />
          <button
            type="button"
            className="toggle-btn"
            aria-pressed={setFirstAsIcon}
            onClick={() => setSetFirstAsIcon((v) => !v)}
          >
            <IconStar size={12} />
            <span>
              {t('assetsSetFirstAsIcon')}: {setFirstAsIcon ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* Persistent Filter & Multi-Select Toolbar (Input never recreated) */}
      <div className="asset-toolbar">
        <div className="asset-search-wrap">
          <IconSearch size={13} className="explorer-search-icon" />
          <input
            type="text"
            className="input explorer-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('assetsSearchPlaceholder')}
            aria-label={t('assetsSearchPlaceholder')}
          />
        </div>

        <div className="asset-filter-pills" role="tablist" aria-label="Asset media filter">
          {(
            [
              ['all', t('assetsFilterAll'), counts.all],
              ['image', t('assetsFilterImage'), counts.image],
              ['audio', t('assetsFilterAudio'), counts.audio],
              ['video', t('assetsFilterVideo'), counts.video],
              ['other', t('assetsFilterOther'), counts.other],
            ] as const
          ).map(([key, label, cnt]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mediaFilter === key}
              className={`btn btn-sm ${mediaFilter === key ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => preserveOuterScroll(() => setMediaFilter(key))}
            >
              {label} ({cnt})
            </button>
          ))}
        </div>

        <div className="asset-bulk-bar">
          <label className="asset-select-all">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              disabled={filteredAssets.length === 0}
              onChange={toggleSelectAll}
            />
            <span>{t('selectAll')}</span>
          </label>
          {selectedPaths.size > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => void handleDeletePaths(Array.from(selectedPaths))}
            >
              <IconTrash size={13} />
              <span>
                {t('assetsDeleteSelected')} ({selectedPaths.size})
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Asset Grid */}
      {loading ? (
        <div className="card-box" style={{ color: 'var(--text-muted)' }}>
          {t('loadingWorkspace')}
        </div>
      ) : assets.length === 0 ? (
        <div className="card-box" style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 32 }}>
          <IconImage size={28} style={{ opacity: 0.4, marginBottom: 8 }} />
          <div>{t('assetsEmpty')}</div>
        </div>
      ) : filteredAssets.length === 0 ? (
        <div className="card-box" style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 24 }}>
          {t('assetsNoMatch')}
        </div>
      ) : (
        <div className="asset-grid">
          {filteredAssets.map((item) => {
            const isSelected = selectedPaths.has(item.relPath);
            const isBusy = busyPath === item.relPath;
            const url = assetUrl(item.relPath, state.revision, cacheBust);
            const primaryTag =
              item.mediaType === 'image' ? `{{img::${item.name}}}` : `{{raw::${item.name}}}`;

            return (
              <div
                key={item.relPath}
                className={`asset-card ${isSelected ? 'selected' : ''} ${item.isIcon ? 'is-icon' : ''}`}
              >
                <div className="asset-card-top">
                  <label className="asset-checkbox-wrap" title={item.relPath}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectOne(item.relPath)}
                      aria-label={item.relPath}
                    />
                  </label>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {item.isIcon && (
                      <span className="badge badge-info">
                        <IconStar size={10} /> {t('assetsIconBadge')}
                      </span>
                    )}
                    {!item.trackedByManifest && !item.isIcon && (
                      <span className="badge badge-warn">{t('assetsUntrackedBadge')}</span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  className={`asset-thumb-wrap ${item.mediaType === 'image' ? 'asset-checkerboard' : ''}`}
                  onClick={() => setLightboxPath(item.relPath)}
                  title={locale === 'ko' ? '클릭하여 크게 보기 · 편집' : 'Click to inspect & edit'}
                >
                  {item.mediaType === 'image' ? (
                    <img
                      src={url}
                      alt={item.name}
                      loading="lazy"
                      className="asset-thumb"
                    />
                  ) : (
                    <div className="asset-non-image">
                      {renderMediaIcon(item.mediaType, 32)}
                      <span className="mono" style={{ fontSize: 11, textTransform: 'uppercase' }}>
                        .{item.ext || 'bin'}
                      </span>
                    </div>
                  )}
                </button>

                <div className="asset-meta">
                  <div className="asset-name" title={item.name}>
                    {item.name}
                  </div>
                  <div className="asset-sub mono" title={item.relPath}>
                    {item.relPath}
                  </div>
                  <div className="asset-stats">
                    <span className="mono">{formatBytes(item.sizeBytes)}</span>
                    <span>·</span>
                    <span className={item.refCount > 0 ? 'asset-ref-ok' : 'asset-ref-zero'}>
                      {item.refCount > 0
                        ? `${t('assetsRefLabel')} ${item.refCount}`
                        : t('assetsUnusedLabel')}
                    </span>
                  </div>
                </div>

                <div className="asset-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void copyTag(primaryTag)}
                    title={primaryTag}
                  >
                    <IconCopy size={12} />
                    <span>{item.mediaType === 'image' ? 'img' : 'raw'}</span>
                  </button>
                  {item.mediaType === 'image' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={item.isIcon || isBusy}
                      onClick={() => void handleSetIcon(item.relPath)}
                      title={t('assetsSetIconBtn')}
                    >
                      <IconStar size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusy}
                    onClick={() => triggerReplaceFor(item.relPath)}
                    title={t('assetsReplaceBtn')}
                  >
                    <IconUpload size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusy}
                    onClick={() => setLightboxPath(item.relPath)}
                    title={t('assetsRenameBtn')}
                  >
                    <IconEdit size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={isBusy}
                    onClick={() => void handleDeletePaths([item.relPath])}
                    title={t('assetsDeleteBtn')}
                    style={{ color: 'var(--err)' }}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-size Lightbox & Detail Editor Modal */}
      {lightboxItem && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxItem.name}
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxPath(null);
          }}
        >
          <div className="modal-card asset-lightbox">
            <div className="card-header" style={{ marginBottom: 12 }}>
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title" style={{ fontSize: 15 }}>
                  <IconImage size={15} style={{ color: 'var(--accent)' }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {lightboxItem.name}
                  </span>
                  {lightboxItem.isIcon && (
                    <span className="badge badge-info">{t('assetsIconBadge')}</span>
                  )}
                </h3>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-subtle)', marginTop: 2 }}>
                  {lightboxItem.relPath} · {formatBytes(lightboxItem.sizeBytes)} · .
                  {lightboxItem.ext || 'bin'}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-icon"
                onClick={() => setLightboxPath(null)}
                aria-label="Close"
              >
                <IconX size={15} />
              </button>
            </div>

            <div
              className={`asset-lightbox-stage ${
                lightboxItem.mediaType === 'image' ? 'asset-checkerboard' : ''
              }`}
            >
              {lightboxItem.mediaType === 'image' ? (
                <img
                  src={assetUrl(lightboxItem.relPath, state.revision, cacheBust)}
                  alt={lightboxItem.name}
                  className="asset-lightbox-img"
                />
              ) : lightboxItem.mediaType === 'video' ? (
                <video
                  src={assetUrl(lightboxItem.relPath, state.revision, cacheBust)}
                  controls
                  className="asset-lightbox-img"
                />
              ) : lightboxItem.mediaType === 'audio' ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 24 }}>
                  <IconMusic size={40} style={{ color: 'var(--info)' }} />
                  <audio
                    src={assetUrl(lightboxItem.relPath, state.revision, cacheBust)}
                    controls
                    style={{ width: '100%', maxWidth: 420 }}
                  />
                </div>
              ) : (
                <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
                  {renderMediaIcon(lightboxItem.mediaType, 40)}
                  <div className="mono" style={{ marginTop: 8 }}>
                    {lightboxItem.relPath}
                  </div>
                </div>
              )}
            </div>

            {/* CBS Copy Row */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyTag(`{{img::${lightboxItem.name}}}`)}
              >
                <IconCopy size={13} />
                <span>{t('assetsCopyImgBtn')}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyTag(`{{raw::${lightboxItem.name}}}`)}
              >
                <IconCopy size={13} />
                <span>{t('assetsCopyRawBtn')}</span>
              </button>
              {lightboxItem.mediaType === 'image' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={lightboxItem.isIcon || busyPath === lightboxItem.relPath}
                  onClick={() => void handleSetIcon(lightboxItem.relPath)}
                >
                  <IconStar size={13} />
                  <span>{t('assetsSetIconBtn')}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyPath === lightboxItem.relPath}
                onClick={() => triggerReplaceFor(lightboxItem.relPath)}
              >
                <IconUpload size={13} />
                <span>{t('assetsReplaceBtn')}</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ marginLeft: 'auto' }}
                disabled={busyPath === lightboxItem.relPath}
                onClick={() => void handleDeletePaths([lightboxItem.relPath])}
              >
                <IconTrash size={13} />
                <span>{t('assetsDeleteBtn')}</span>
              </button>
            </div>

            {/* Inline Rename Form */}
            <form
              style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}
              onSubmit={(e) => {
                e.preventDefault();
                void handleRename(lightboxItem.relPath, renameDraft);
              }}
            >
              <input
                type="text"
                className="input"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                aria-label={t('assetsRenameBtn')}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={
                  busyPath === lightboxItem.relPath ||
                  !renameDraft.trim() ||
                  renameDraft.trim() === (lightboxItem.relPath.split('/').pop() ?? '')
                }
              >
                <IconEdit size={13} />
                <span>{t('assetsRenameBtn')}</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
