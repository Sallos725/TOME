import { useCallback, useEffect, useState } from 'react';
import type { EntryIR, Provenance, SourceMapSegment, ToggleDef } from '@tome/core';
import { useI18n } from '../i18n.js';
import { IconLock } from './Icons.js';

interface EntryEditorProps {
  entry: EntryIR;
  toggles: ToggleDef[];
  onSaved: (msg: string, isError?: boolean) => void;
  onDeleted: () => void;
}

function isForced(entry: EntryIR, field: keyof EntryIR): boolean {
  const layer = entry.provenance[field]?.layer;
  return layer === 'sourceForce' || layer === 'ruleForce';
}

function formatProvenance(prov: Provenance | undefined): string {
  if (!prov) return 'builtin';
  const parts: string[] = [prov.layer];
  if (prov.sourceId) parts.push(`source=${prov.sourceId}`);
  if (prov.ruleIndex !== undefined) parts.push(`rule=#${prov.ruleIndex}`);
  if (prov.span) {
    const loc =
      prov.span.startLine === prov.span.endLine
        ? `${prov.span.file}:${prov.span.startLine}`
        : `${prov.span.file}:${prov.span.startLine}-${prov.span.endLine}`;
    parts.push(loc);
  }
  return parts.join(' · ');
}

function isGeneratedEmittedLine(
  sourceMap: SourceMapSegment[],
  emittedLine: number,
): { generated: boolean; generatedBy?: string } {
  for (const seg of sourceMap) {
    if (emittedLine >= seg.emittedStart && emittedLine <= seg.emittedEnd) {
      if (seg.bodyStart === null) {
        const refs = (seg.generatedBy ?? [])
          .map((s) => `${s.file}:${s.startLine}`)
          .join(', ');
        return { generated: true, generatedBy: refs || 'transform' };
      }
      return { generated: false };
    }
  }
  return { generated: false };
}

export function EntryEditor({ entry, toggles, onSaved, onDeleted }: EntryEditorProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'edit' | 'compare' | 'provenance'>('edit');
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const [title, setTitle] = useState(entry.title);
  const [keysText, setKeysText] = useState(entry.keys.join(', '));
  const [order, setOrder] = useState(String(entry.order));
  const [alwaysActive, setAlwaysActive] = useState(entry.alwaysActive);
  const [toggle, setToggle] = useState(entry.toggle ?? '');
  const [useRegex, setUseRegex] = useState(entry.useRegex);
  const [caseSensitive, setCaseSensitive] = useState(entry.caseSensitive);
  const [body, setBody] = useState(entry.body);
  const [saving, setSaving] = useState(false);

  // Sync local form whenever user switches entry or server refreshes after save
  useEffect(() => {
    setTitle(entry.title);
    setKeysText(entry.keys.join(', '));
    setOrder(String(entry.order));
    setAlwaysActive(entry.alwaysActive);
    setToggle(entry.toggle ?? '');
    setUseRegex(entry.useRegex);
    setCaseSensitive(entry.caseSensitive);
    setBody(entry.body);
    setConfirmingDelete(false);
  }, [entry.uid, entry.title, entry.order, entry.alwaysActive, entry.toggle, entry.body, entry.keys.join(',')]);

  const parsedKeys = keysText
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const isDirty =
    title !== entry.title ||
    parsedKeys.join(',') !== entry.keys.join(',') ||
    Number(order) !== entry.order ||
    alwaysActive !== entry.alwaysActive ||
    toggle !== (entry.toggle ?? '') ||
    useRegex !== entry.useRegex ||
    caseSensitive !== entry.caseSensitive ||
    body !== entry.body;

  const handleSave = useCallback(async () => {
    if (entry.isSlot || saving) return;
    const orderNum = Number(order.trim());
    if (!Number.isInteger(orderNum)) {
      onSaved('Order must be an integer', true);
      return;
    }
    setSaving(true);
    try {
      const resp = await fetch('/api/save/entry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: entry.uid,
          title,
          keys: parsedKeys,
          order: orderNum,
          alwaysActive,
          toggle,
          useRegex,
          caseSensitive,
          body,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; path?: string; error?: string };
      if (!resp.ok || !data.ok) {
        onSaved(data.error ?? 'Save failed', true);
      } else {
        onSaved(`${t('savedToast')} (${data.path})`);
      }
    } finally {
      setSaving(false);
    }
  }, [
    entry.isSlot,
    entry.uid,
    saving,
    order,
    title,
    parsedKeys,
    alwaysActive,
    toggle,
    useRegex,
    caseSensitive,
    body,
    onSaved,
    t,
  ]);

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty && !entry.isSlot) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, isDirty, entry.isSlot]);

  const handleRevert = () => {
    setTitle(entry.title);
    setKeysText(entry.keys.join(', '));
    setOrder(String(entry.order));
    setAlwaysActive(entry.alwaysActive);
    setToggle(entry.toggle ?? '');
    setUseRegex(entry.useRegex);
    setCaseSensitive(entry.caseSensitive);
    setBody(entry.body);
  };

  const valueToggles = toggles.filter(
    (td) => td.key && (td.type === 'check' || td.type === 'select'),
  );

  const bodyLinesText = entry.body.length > 0 ? entry.body.split('\n') : [];
  const emittedLinesText = entry.emitted.length > 0 ? entry.emitted.split('\n') : [];

  const provenanceRows: Array<{ label: string; value: string; prov?: Provenance }> = [
    { label: 'id', value: entry.id, prov: entry.provenance.id },
    { label: 'title', value: entry.title, prov: entry.provenance.title },
    { label: 'folderId', value: entry.folderId ?? '(ungrouped)', prov: entry.provenance.folderId },
    { label: 'order', value: String(entry.order), prov: entry.provenance.order },
    { label: 'alwaysActive', value: String(entry.alwaysActive), prov: entry.provenance.alwaysActive },
    { label: 'keys', value: entry.keys.join(', ') || '(empty)', prov: entry.provenance.keys },
    { label: 'toggle', value: entry.toggle ?? '(none)', prov: entry.provenance.toggle },
    { label: 'useRegex', value: String(entry.useRegex), prov: entry.provenance.useRegex },
    { label: 'caseSensitive', value: String(entry.caseSensitive), prov: entry.provenance.caseSensitive },
  ];

  return (
    <div>
      {/* Header & Save actions */}
      <div className="card-header">
        <div style={{ minWidth: 0 }}>
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{entry.title}</span>
            {isDirty && <span className="badge badge-warn">● {t('unsaved')}</span>}
          </h2>
          <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 2 }}>
            {entry.origin.file}:{entry.origin.startLine}-{entry.origin.endLine} · id: {entry.id}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!isDirty || saving}
            onClick={handleRevert}
          >
            {t('revert')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={entry.isSlot || !isDirty || saving}
            onClick={() => void handleSave()}
          >
            {saving ? t('saving') : t('save')}
          </button>
          {!entry.isSlot && !confirmingDelete && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ borderColor: 'rgba(239,68,68,0.5)', color: '#fca5a5' }}
              onClick={() => setConfirmingDelete(true)}
            >
              {t('deleteEntry')}
            </button>
          )}
          {confirmingDelete && (
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#fca5a5' }}>{t('confirmDeleteEntry')}</span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ background: '#991b1b', borderColor: '#ef4444', color: '#fff' }}
                onClick={async () => {
                  const resp = await fetch('/api/delete/entry', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ uid: entry.uid }),
                  });
                  const data = (await resp.json()) as { ok: boolean; error?: string };
                  if (!resp.ok || !data.ok) {
                    onSaved(data.error ?? 'Delete failed', true);
                  } else {
                    onSaved(t('deletedToast'));
                    onDeleted();
                  }
                }}
              >
                {t('deleteEntry')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmingDelete(false)}
              >
                {t('cancel')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="subtabs">
        <button
          type="button"
          className={`btn btn-sm ${subTab === 'edit' ? 'btn-primary' : ''}`}
          onClick={() => setSubTab('edit')}
        >
          {t('tabEdit')}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${subTab === 'compare' ? 'btn-primary' : ''}`}
          onClick={() => setSubTab('compare')}
        >
          {t('tabCompare')}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${subTab === 'provenance' ? 'btn-primary' : ''}`}
          onClick={() => setSubTab('provenance')}
        >
          {t('tabProvenance')}
        </button>
      </div>

      {subTab === 'edit' && (
        <>
          {entry.isSlot ? (
            <div className="card-box" style={{ color: 'var(--text-muted)' }}>
              {t('slotReadonlyNotice')}
            </div>
          ) : (
            <div className="card-box">
              <div className="form-grid">
                <div className="field-group">
                  <label className="field-label">
                    <span>{t('fieldTitle')}</span>
                    {isForced(entry, 'title') && (
                      <span className="badge badge-warn">
                        <IconLock size={11} />
                        <span>{t('forcedByRule')}</span>
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    className="input"
                    disabled={isForced(entry, 'title')}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label">
                    <span>{t('fieldOrder')}</span>
                    {isForced(entry, 'order') && (
                      <span className="badge badge-warn">
                        <IconLock size={11} />
                        <span>{t('forcedByRule')}</span>
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    className="input mono"
                    disabled={isForced(entry, 'order')}
                    value={order}
                    onChange={(e) => setOrder(e.target.value)}
                  />
                </div>

                <div className="field-group">
                  <label className="field-label">
                    <span>{t('fieldToggle')}</span>
                    {isForced(entry, 'toggle') && (
                      <span className="badge badge-warn">
                        <IconLock size={11} />
                        <span>{t('forcedByRule')}</span>
                      </span>
                    )}
                  </label>
                  <select
                    className="select mono"
                    disabled={isForced(entry, 'toggle')}
                    value={toggle}
                    onChange={(e) => setToggle(e.target.value)}
                  >
                    <option value="">{t('fieldNoToggle')}</option>
                    {toggle && !valueToggles.some((td) => td.key === toggle) && (
                      <option value={toggle}>{toggle}</option>
                    )}
                    {valueToggles.map((td) => (
                      <option key={td.key} value={td.key}>
                        {td.key} — {td.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 12 }}>
                <label className="field-label">
                  <span>{t('fieldKeys')}</span>
                  {isForced(entry, 'keys') && (
                    <span className="badge badge-warn"><IconLock size={11} /><span>{t('forcedByRule')}</span></span>
                  )}
                </label>
                <input
                  type="text"
                  className="input"
                  disabled={isForced(entry, 'keys')}
                  value={keysText}
                  onChange={(e) => setKeysText(e.target.value)}
                  placeholder="키워드1, 키워드2, ..."
                />
              </div>

              {/* Explicit ON/OFF switches */}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={alwaysActive}
                  disabled={isForced(entry, 'alwaysActive')}
                  title={isForced(entry, 'alwaysActive') ? t('forcedByRule') : undefined}
                  onClick={() => setAlwaysActive((v) => !v)}
                >
                  {t('fieldAlwaysActive')}: {alwaysActive ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={useRegex}
                  disabled={isForced(entry, 'useRegex')}
                  onClick={() => setUseRegex((v) => !v)}
                >
                  {t('fieldUseRegex')}: {useRegex ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={caseSensitive}
                  disabled={isForced(entry, 'caseSensitive')}
                  onClick={() => setCaseSensitive((v) => !v)}
                >
                  {t('fieldCaseSensitive')}: {caseSensitive ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="field-group">
                <label className="field-label">
                  <span>{t('bodyEditorLabel')}</span>
                  <span className="mono">{body.length.toLocaleString()} chars</span>
                </label>
                <textarea
                  className="textarea editor-textarea"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </div>
            </div>
          )}
        </>
      )}

      {subTab === 'compare' && (
        <div className="card-box">
          <div className="code-split">
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                {t('originalBody')} ({entry.origin.file})
              </div>
              <div className="code-box">
                {bodyLinesText.map((line, i) => (
                  <div key={i} className="code-line">
                    <span className="line-num">{entry.bodyLines[i] ?? i + 1}</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="field-label" style={{ marginBottom: 6 }}>
                {t('emittedContent')}
              </div>
              <div className="code-box">
                {emittedLinesText.map((line, i) => {
                  const info = isGeneratedEmittedLine(entry.sourceMap, i + 1);
                  return (
                    <div
                      key={i}
                      className={`code-line ${info.generated ? 'generated' : ''}`}
                      title={info.generated ? `Generated by: ${info.generatedBy}` : undefined}
                    >
                      <span className="line-num">{i + 1}</span>
                      <span>{line}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'provenance' && (
        <div className="card-box">
          <div className="inner-scroll" style={{ maxHeight: 420 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('provenanceField')}</th>
                  <th>{t('provenanceValue')}</th>
                  <th>{t('provenanceSource')}</th>
                </tr>
              </thead>
              <tbody>
                {provenanceRows.map((row) => (
                  <tr key={row.label}>
                    <td className="mono">{row.label}</td>
                    <td className="mono">{row.value}</td>
                    <td className="mono" style={{ color: 'var(--text-muted)' }}>
                      {formatProvenance(row.prov)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
