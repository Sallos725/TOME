import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { IconImage, IconOverview, IconSparkles, IconUpload } from './Icons.js';

interface CardOverviewEditorProps {
  state: StudioWorkspaceState;
  onSaved: (msg: string, isError?: boolean) => void;
  onOpenAssets: () => void;
}

export function CardOverviewEditor({ state, onSaved, onOpenAssets }: CardOverviewEditorProps) {
  const { t, locale } = useI18n();
  const ir = state.ir;

  const [name, setName] = useState(ir?.card.name ?? '');
  const [nickname, setNickname] = useState(ir?.card.nickname ?? '');
  const [version, setVersion] = useState(ir?.card.version ?? '');
  const [creator, setCreator] = useState(ir?.card.creator ?? '');
  const [tagsText, setTagsText] = useState((ir?.card.tags ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [uploadingIcon, setUploadingIcon] = useState(false);
  const [iconBust, setIconBust] = useState(0);
  const iconFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!ir) return;
    setName(ir.card.name);
    setNickname(ir.card.nickname);
    setVersion(ir.card.version);
    setCreator(ir.card.creator);
    setTagsText(ir.card.tags.join(', '));
  }, [
    ir?.card.name,
    ir?.card.nickname,
    ir?.card.version,
    ir?.card.creator,
    ir?.card.tags.join(','),
  ]);

  const parsedTags = tagsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const isDirty = Boolean(
    ir &&
      (name !== ir.card.name ||
        nickname !== ir.card.nickname ||
        version !== ir.card.version ||
        creator !== ir.card.creator ||
        parsedTags.join(',') !== ir.card.tags.join(',')),
  );

  const handleSave = useCallback(async () => {
    if (!isDirty || saving) return;
    setSaving(true);
    try {
      const resp = await fetch('/api/save/card-meta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          nickname,
          version,
          creator,
          tags: parsedTags,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onSaved(data.error ?? 'Save failed', true);
      } else {
        onSaved(`${t('savedToast')} (bot.yaml)`);
      }
    } finally {
      setSaving(false);
    }
  }, [isDirty, saving, name, nickname, version, creator, parsedTags, onSaved, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty) void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, isDirty]);

  if (!ir) return null;

  const iconRelPath =
    (ir.manifest.kind === 'module'
      ? ir.manifest.module?.icon ?? ir.manifest.assets?.icon
      : ir.manifest.assets?.icon) ??
    ir.assets.find((a) => a.kind === 'icon')?.relPath ??
    null;

  const handleUploadIcon = async (file: File) => {
    setUploadingIcon(true);
    try {
      const params = new URLSearchParams({
        filename: file.name,
        subdir: 'icon',
        setAsIcon: '1',
      });
      const bytes = await file.arrayBuffer();
      const resp = await fetch(`/api/assets/upload?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
      });
      const data = (await resp.json()) as { ok?: boolean; relPath?: string; error?: string };
      if (!resp.ok || !data.ok) {
        onSaved(data.error ?? 'Icon upload failed', true);
      } else {
        setIconBust((n) => n + 1);
        onSaved(
          locale === 'ko'
            ? `대표 아이콘을 설정했습니다 (${data.relPath ?? file.name})`
            : `Updated main icon (${data.relPath ?? file.name})`,
        );
      }
    } catch (err) {
      onSaved(err instanceof Error ? err.message : String(err), true);
    } finally {
      setUploadingIcon(false);
      if (iconFileRef.current) iconFileRef.current.value = '';
    }
  };

  return (
    <div>
      <input
        ref={iconFileRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadIcon(f);
        }}
      />
      <div className="card-header">
        <h2 className="card-title">
          <IconOverview size={16} style={{ color: 'var(--accent)' }} />
          <span>{t('overviewTitle')}</span>
          {isDirty && <span className="badge badge-warn">● {t('unsaved')}</span>}
        </h2>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!isDirty || saving}
            onClick={() => {
              setName(ir.card.name);
              setNickname(ir.card.nickname);
              setVersion(ir.card.version);
              setCreator(ir.card.creator);
              setTagsText(ir.card.tags.join(', '));
            }}
          >
            {t('revert')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!isDirty || saving}
            onClick={() => void handleSave()}
          >
            {saving ? t('saving') : t('save')}
          </button>
        </div>
      </div>

      {/* Card Portrait / Icon Hero */}
      <div className="card-box overview-hero">
        <button
          type="button"
          className={`overview-icon-box ${iconRelPath ? 'asset-checkerboard' : ''}`}
          onClick={onOpenAssets}
          title={t('assetsOpenGalleryBtn')}
        >
          {iconRelPath ? (
            <img
              src={`/api/assets/file?path=${encodeURIComponent(iconRelPath)}&v=${state.revision}-${iconBust}`}
              alt={ir.card.name}
              className="overview-icon-img"
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, color: 'var(--text-subtle)' }}>
              <IconImage size={24} />
              <span style={{ fontSize: 10 }}>ICON</span>
            </div>
          )}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 3 }}>
            {ir.card.name || '(Unnamed)'}
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 10 }}>
            {iconRelPath ? iconRelPath : t('assetsNoIconHint')} · {ir.assets.length} {t('statAssets')}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={uploadingIcon}
              onClick={() => iconFileRef.current?.click()}
            >
              <IconUpload size={13} />
              <span>{uploadingIcon ? t('assetsUploading') : t('assetsUploadIconBtn')}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onOpenAssets}
            >
              <IconImage size={13} />
              <span>
                {t('assetsOpenGalleryBtn')} ({ir.assets.length})
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="field-label">{t('statEntries')}</div>
          <div className="stat-num">{ir.lorebook.entries.length}</div>
        </div>
        <div className="stat-card">
          <div className="field-label">{t('statFolders')}</div>
          <div className="stat-num">{ir.lorebook.folders.length}</div>
        </div>
        <div className="stat-card">
          <div className="field-label">{t('statToggles')}</div>
          <div className="stat-num">{ir.toggles.filter((x) => x.key).length}</div>
        </div>
        <div className="stat-card">
          <div className="field-label">{t('statScripts')}</div>
          <div className="stat-num">{ir.regex.length}</div>
        </div>
        <div className="stat-card">
          <div className="field-label">{t('statGreetings')}</div>
          <div className="stat-num">
            {(ir.card.firstMes ? 1 : 0) + ir.card.alternateGreetings.length}
          </div>
        </div>
        <button
          type="button"
          className="stat-card stat-card-btn"
          onClick={onOpenAssets}
          title={t('assetsOpenGalleryBtn')}
        >
          <div className="field-label">{t('statAssets')}</div>
          <div className="stat-num">{ir.assets.length}</div>
        </button>
      </div>

      <div className="card-box">
        <div className="form-grid">
          <div className="field-group">
            <label className="field-label">{t('metaName')}</label>
            <input
              type="text"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label className="field-label">{t('metaNickname')}</label>
            <input
              type="text"
              className="input"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label className="field-label">{t('metaVersion')}</label>
            <input
              type="text"
              className="input"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </div>
          <div className="field-group">
            <label className="field-label">{t('metaCreator')}</label>
            <input
              type="text"
              className="input"
              value={creator}
              onChange={(e) => setCreator(e.target.value)}
            />
          </div>
        </div>

        <div className="field-group" style={{ marginBottom: 10 }}>
          <label className="field-label">{t('metaTags')}</label>
          <input
            type="text"
            className="input"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
          />
        </div>

        {state.outputFilenames && (
          <div className="mono" style={{ color: 'var(--text-muted)' }}>
            {t('metaOutputs')}: {state.outputFilenames.card} · {state.outputFilenames.lorebook} ·{' '}
            {state.outputFilenames.regex}
          </div>
        )}
      </div>

      <div className="card-box">
        <h3 className="card-title" style={{ marginBottom: 10 }}>
          <IconSparkles size={15} style={{ color: 'var(--accent)' }} />
          <span>{t('quickGuideTitle')}</span>
        </h3>
        <ol style={{ margin: 0, paddingLeft: 18, color: 'var(--text-muted)' }}>
          <li style={{ marginBottom: 4 }}>{t('quickGuide1')}</li>
          <li style={{ marginBottom: 4 }}>{t('quickGuide2')}</li>
          <li>{t('quickGuide3')}</li>
        </ol>
      </div>
    </div>
  );
}
