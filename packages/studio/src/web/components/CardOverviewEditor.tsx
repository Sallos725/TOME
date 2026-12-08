import { useCallback, useEffect, useState } from 'react';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { IconOverview, IconSparkles } from './Icons.js';

interface CardOverviewEditorProps {
  state: StudioWorkspaceState;
  onSaved: (msg: string, isError?: boolean) => void;
}

export function CardOverviewEditor({ state, onSaved }: CardOverviewEditorProps) {
  const { t } = useI18n();
  const ir = state.ir;

  const [name, setName] = useState(ir?.card.name ?? '');
  const [nickname, setNickname] = useState(ir?.card.nickname ?? '');
  const [version, setVersion] = useState(ir?.card.version ?? '');
  const [creator, setCreator] = useState(ir?.card.creator ?? '');
  const [tagsText, setTagsText] = useState((ir?.card.tags ?? []).join(', '));
  const [saving, setSaving] = useState(false);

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

  return (
    <div>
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
