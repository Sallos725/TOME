import { useCallback, useEffect, useState } from 'react';
import { parse, stringify } from 'yaml';
import { useI18n } from '../i18n.js';
import { IconZap } from './Icons.js';

interface EditableScript {
  comment: string;
  type: string;
  in: string;
  out: string;
  flag: string;
  ableFlag: boolean;
}

const SCRIPT_TYPES = [
  'editdisplay',
  'editoutput',
  'editinput',
  'editprocess',
  'edittrans',
  'disabled',
];

interface RegexFileEditorProps {
  filePath: string;
  revision: number;
  onSaved: (msg: string, isError?: boolean) => void;
}

export function RegexFileEditor({ filePath, revision, onSaved }: RegexFileEditorProps) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'form' | 'yaml'>('form');
  const [originalRaw, setOriginalRaw] = useState('');
  const [rawYaml, setRawYaml] = useState('');
  const [scripts, setScripts] = useState<EditableScript[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadScriptsFromYaml = (text: string) => {
    try {
      const parsed = parse(text);
      if (Array.isArray(parsed)) {
        setScripts(
          parsed.map((item) => {
            const rec = (item ?? {}) as Record<string, unknown>;
            return {
              comment: typeof rec.comment === 'string' ? rec.comment : '',
              type: typeof rec.type === 'string' ? rec.type : 'editdisplay',
              in: typeof rec.in === 'string' ? rec.in : '',
              out: typeof rec.out === 'string' ? rec.out : '',
              flag: typeof rec.flag === 'string' ? rec.flag : 'gm',
              ableFlag: typeof rec.ableFlag === 'boolean' ? rec.ableFlag : true,
            };
          }),
        );
        setParseError(null);
      } else {
        setParseError('YAML root must be an array');
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void (async () => {
      const resp = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, {
        cache: 'no-store',
      });
      if (resp.ok) {
        const data = (await resp.json()) as { content: string };
        setOriginalRaw(data.content);
        setRawYaml(data.content);
        loadScriptsFromYaml(data.content);
      }
    })();
  }, [filePath, revision]);

  const currentSerialized =
    mode === 'yaml'
      ? rawYaml
      : stringify(
          scripts.map((s) => ({
            comment: s.comment,
            type: s.type,
            in: s.in,
            out: s.out,
            flag: s.flag,
            ableFlag: s.ableFlag,
          })),
          { lineWidth: 0 },
        );

  const isDirty = currentSerialized !== originalRaw;

  const handleSave = useCallback(async () => {
    if (!isDirty || saving) return;
    setSaving(true);
    try {
      const resp = await fetch('/api/save/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath, content: currentSerialized }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onSaved(data.error ?? 'Save failed', true);
      } else {
        setOriginalRaw(currentSerialized);
        setRawYaml(currentSerialized);
        onSaved(`${t('savedToast')} (${filePath})`);
      }
    } finally {
      setSaving(false);
    }
  }, [isDirty, saving, filePath, currentSerialized, onSaved, t]);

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

  const switchMode = (next: 'form' | 'yaml') => {
    if (next === mode) return;
    if (next === 'yaml') {
      setRawYaml(currentSerialized);
    } else {
      loadScriptsFromYaml(rawYaml);
    }
    setMode(next);
  };

  const updateScript = (idx: number, patch: Partial<EditableScript>) => {
    setScripts((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const moveScript = (idx: number, delta: number) => {
    setScripts((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item!);
      return copy;
    });
  };

  return (
    <div>
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <IconZap size={16} style={{ color: 'var(--accent)' }} />
            <span>{t('itemRegex')}</span>
            {isDirty && <span className="badge badge-warn">● {t('unsaved')}</span>}
          </h2>
          <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 2 }}>
            {t('filePathLabel')}: {filePath}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'form' ? 'btn-primary' : ''}`}
            onClick={() => switchMode('form')}
          >
            {t('regexModeForm')}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'yaml' ? 'btn-primary' : ''}`}
            onClick={() => switchMode('yaml')}
          >
            {t('regexModeYaml')}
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

      {mode === 'yaml' || parseError ? (
        <div className="card-box">
          {parseError && (
            <div style={{ color: '#fca5a5', marginBottom: 8 }}>YAML parse error: {parseError}</div>
          )}
          <textarea
            className="textarea editor-textarea"
            style={{ minHeight: 440 }}
            value={rawYaml}
            onChange={(e) => setRawYaml(e.target.value)}
          />
        </div>
      ) : (
        <div>
          <div style={{ marginBottom: 10 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setScripts((prev) => [
                  ...prev,
                  {
                    comment: `새 정규식 #${prev.length + 1}`,
                    type: 'editdisplay',
                    in: '',
                    out: '',
                    flag: 'gm',
                    ableFlag: true,
                  },
                ])
              }
            >
              {t('addRegexScript')}
            </button>
          </div>

          {scripts.map((sc, idx) => (
            <div key={idx} className="card-box">
              <div className="card-header" style={{ marginBottom: 8 }}>
                <strong>#{idx + 1} {sc.comment || '(이름 없음)'}</strong>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={idx === 0}
                    onClick={() => moveScript(idx, -1)}
                  >
                    ↑ {t('moveUp')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={idx === scripts.length - 1}
                    onClick={() => moveScript(idx, 1)}
                  >
                    ↓ {t('moveDown')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ borderColor: 'rgba(239,68,68,0.5)', color: '#fca5a5' }}
                    onClick={() => setScripts((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    {t('deleteEntry')}
                  </button>
                </div>
              </div>

              <div className="form-grid">
                <div className="field-group">
                  <label className="field-label">Comment</label>
                  <input
                    type="text"
                    className="input"
                    value={sc.comment}
                    onChange={(e) => updateScript(idx, { comment: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">Type</label>
                  <select
                    className="select mono"
                    value={sc.type}
                    onChange={(e) => updateScript(idx, { type: e.target.value })}
                  >
                    {SCRIPT_TYPES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label">Flag</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      type="text"
                      className="input mono"
                      style={{ flex: 1 }}
                      value={sc.flag}
                      onChange={(e) => updateScript(idx, { flag: e.target.value })}
                    />
                    <button
                      type="button"
                      className="toggle-btn"
                      aria-pressed={sc.ableFlag}
                      onClick={() => updateScript(idx, { ableFlag: !sc.ableFlag })}
                    >
                      ableFlag: {sc.ableFlag ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="field-group" style={{ marginBottom: 8 }}>
                <label className="field-label">IN (JS RegExp)</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 58 }}
                  value={sc.in}
                  onChange={(e) => updateScript(idx, { in: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">OUT (HTML · CBS)</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 74 }}
                  value={sc.out}
                  onChange={(e) => updateScript(idx, { out: e.target.value })}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
