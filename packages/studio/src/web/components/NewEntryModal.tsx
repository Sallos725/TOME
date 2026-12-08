import { useMemo, useState } from 'react';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useI18n } from '../i18n.js';

interface NewEntryModalProps {
  state: StudioWorkspaceState;
  onClose: () => void;
  onCreated: (msg: string, isError?: boolean) => void;
}

export function NewEntryModal({ state, onClose, onCreated }: NewEntryModalProps) {
  const { t } = useI18n();
  const editableSources = useMemo(
    () =>
      state.workspaceFiles.sources.filter(
        (s) => s.format === 'frontmatter' || s.format === 'heading-blocks',
      ),
    [state.workspaceFiles.sources],
  );

  const [sourceId, setSourceId] = useState(editableSources[0]?.id ?? '');
  const activeSource = editableSources.find((s) => s.id === sourceId);

  const defaultTarget = useMemo(() => {
    if (!activeSource) return 'lore/new-entry.md';
    if (activeSource.format === 'heading-blocks' && activeSource.files[0]) {
      return activeSource.files[0];
    }
    const sample = activeSource.files[0] ?? 'lore/entry.md';
    const dir = sample.includes('/') ? sample.slice(0, sample.lastIndexOf('/')) : '.';
    return `${dir}/new-entry.md`;
  }, [activeSource]);

  const [targetFile, setTargetFile] = useState(defaultTarget);
  const [entryId, setEntryId] = useState('');
  const [title, setTitle] = useState('');
  const [keysText, setKeysText] = useState('');
  const [order, setOrder] = useState('500');
  const [alwaysActive, setAlwaysActive] = useState(false);
  const [toggle, setToggle] = useState('');
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSourceChange = (nextId: string) => {
    setSourceId(nextId);
    const nextSrc = editableSources.find((s) => s.id === nextId);
    if (!nextSrc) return;
    if (nextSrc.format === 'heading-blocks' && nextSrc.files[0]) {
      setTargetFile(nextSrc.files[0]);
    } else {
      const sample = nextSrc.files[0] ?? 'lore/entry.md';
      const dir = sample.includes('/') ? sample.slice(0, sample.lastIndexOf('/')) : '.';
      setTargetFile(`${dir}/new-entry.md`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !targetFile.trim() || submitting) return;
    setSubmitting(true);
    try {
      const resp = await fetch('/api/create/entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId,
          targetFile: targetFile.trim(),
          id: entryId.trim() || undefined,
          title: title.trim(),
          keys: keysText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          order: Number(order) || 500,
          alwaysActive,
          toggle: toggle.trim() || undefined,
          body,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; path?: string; error?: string };
      if (!resp.ok || !data.ok) {
        onCreated(data.error ?? 'Failed to create entry', true);
      } else {
        onCreated(`${t('savedToast')} (${data.path})`);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const valueToggles = (state.ir?.toggles ?? []).filter(
    (td) => td.key && (td.type === 'check' || td.type === 'select'),
  );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="card-header">
          <h3 className="card-title">{t('newEntryModalTitle')}</h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="form-grid">
            <div className="field-group">
              <label className="field-label">{t('sourceLabel')}</label>
              <select
                className="select"
                value={sourceId}
                onChange={(e) => handleSourceChange(e.target.value)}
              >
                {editableSources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} ({s.format})
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label">{t('fieldOrder')}</label>
              <input
                type="number"
                className="input mono"
                value={order}
                onChange={(e) => setOrder(e.target.value)}
              />
            </div>
          </div>

          <div className="field-group" style={{ marginBottom: 10 }}>
            <label className="field-label">{t('targetFileLabel')}</label>
            <input
              type="text"
              className="input mono"
              value={targetFile}
              onChange={(e) => setTargetFile(e.target.value)}
              required
            />
          </div>

          <div className="form-grid">
            <div className="field-group">
              <label className="field-label">{t('fieldTitle')}</label>
              <input
                type="text"
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>

            {activeSource?.format === 'frontmatter' && (
              <div className="field-group">
                <label className="field-label">{t('entryIdLabel')}</label>
                <input
                  type="text"
                  className="input mono"
                  value={entryId}
                  onChange={(e) => setEntryId(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="form-grid">
            <div className="field-group">
              <label className="field-label">{t('fieldKeys')}</label>
              <input
                type="text"
                className="input"
                value={keysText}
                onChange={(e) => setKeysText(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label className="field-label">{t('fieldToggle')}</label>
              <select
                className="select mono"
                value={toggle}
                onChange={(e) => setToggle(e.target.value)}
              >
                <option value="">{t('fieldNoToggle')}</option>
                {valueToggles.map((td) => (
                  <option key={td.key} value={td.key}>
                    {td.key} — {td.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <button
              type="button"
              className="toggle-btn"
              aria-pressed={alwaysActive}
              onClick={() => setAlwaysActive((v) => !v)}
            >
              {t('fieldAlwaysActive')}: {alwaysActive ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="field-group" style={{ marginBottom: 14 }}>
            <label className="field-label">{t('bodyEditorLabel')}</label>
            <textarea
              className="textarea"
              style={{ minHeight: 150 }}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              {t('cancel')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? t('creating') : t('create')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
