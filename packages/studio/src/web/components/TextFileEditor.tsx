import { useCallback, useEffect, useState } from 'react';
import type { BotIR } from '@tome/core';
import { useI18n, type MessageKey } from '../i18n.js';

interface TextFileEditorProps {
  filePath: string;
  labelKey: MessageKey;
  titleOverride?: string;
  ir: BotIR | null;
  revision: number;
  onSaved: (msg: string, isError?: boolean) => void;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarkdownPreviewHtml(md: string): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inCode = false;
  let inList = false;

  const inlineFormat = (text: string) =>
    escapeHtml(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      if (!inCode) {
        inCode = true;
        out.push('<pre><code>');
      } else {
        inCode = false;
        out.push('</code></pre>');
      }
      continue;
    }
    if (inCode) {
      out.push(`${escapeHtml(line)}\n`);
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (hMatch) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const lvl = hMatch[1]!.length;
      out.push(`<h${lvl}>${inlineFormat(hMatch[2]!)}</h${lvl}>`);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) {
        inList = true;
        out.push('<ul>');
      }
      out.push(`<li>${inlineFormat(line.replace(/^\s*[-*]\s+/, ''))}</li>`);
      continue;
    }
    if (inList && line.trim().length === 0) {
      out.push('</ul>');
      inList = false;
      continue;
    }
    if (/^>\s?/.test(line)) {
      out.push(`<blockquote>${inlineFormat(line.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      out.push('<hr/>');
      continue;
    }
    if (line.trim().length > 0) {
      out.push(`<p>${inlineFormat(line)}</p>`);
    }
  }
  if (inList) out.push('</ul>');
  if (inCode) out.push('</code></pre>');

  return `<!doctype html><html><head><meta charset="utf-8"/><style>body{margin:0;padding:14px;background:#11151f;color:#e6ebf5;font-family:-apple-system,BlinkMacSystemFont,"Pretendard","Noto Sans KR",sans-serif;font-size:13.5px;line-height:1.65}h1,h2,h3,h4{color:#c7d7ff;margin:1em 0 0.4em;border-bottom:1px solid #242d40;padding-bottom:4px}h1:first-child,h2:first-child{margin-top:0}code{background:#1f2738;padding:1px 5px;border-radius:4px;font-family:ui-monospace,monospace;font-size:12px}pre{background:#0b0e14;padding:10px;border-radius:6px;overflow:auto;border:1px solid #242d40}pre code{background:transparent;padding:0}blockquote{margin:8px 0;padding:4px 12px;border-left:3px solid #638cff;color:#b8c5df}ul{padding-left:20px}hr{border:none;border-top:1px solid #242d40;margin:12px 0}</style></head><body>${out.join('\n')}</body></html>`;
}

export function TextFileEditor({
  filePath,
  labelKey,
  titleOverride,
  ir,
  revision,
  onSaved,
}: TextFileEditorProps) {
  const { t } = useI18n();
  const isMarkdownDoc = filePath.toLowerCase().endsWith('.md');
  const [mdView, setMdView] = useState<'edit' | 'split' | 'preview'>(
    labelKey === 'itemAgentsGuide' ||
      labelKey === 'itemSkillDoc' ||
      labelKey === 'itemAdr' ||
      labelKey === 'itemWorldDoc'
      ? 'split'
      : 'edit',
  );
  const [originalContent, setOriginalContent] = useState('');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadFile = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, {
        cache: 'no-store',
      });
      if (resp.ok) {
        const data = (await resp.json()) as { path: string; content: string };
        setOriginalContent(data.content);
        setContent(data.content);
      }
    } finally {
      setLoading(false);
    }
  }, [filePath]);

  useEffect(() => {
    void loadFile();
  }, [loadFile, revision]);

  const isDirty = content !== originalContent;

  const handleSave = useCallback(async () => {
    if (saving || !isDirty) return;
    setSaving(true);
    try {
      const resp = await fetch('/api/save/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath, content }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onSaved(data.error ?? 'Save failed', true);
      } else {
        setOriginalContent(content);
        onSaved(`${t('savedToast')} (${filePath})`);
      }
    } finally {
      setSaving(false);
    }
  }, [saving, isDirty, filePath, content, onSaved, t]);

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

  const headerTitle = titleOverride ? `${t(labelKey)} — ${titleOverride}` : t(labelKey);

  return (
    <div>
      <div className="card-header">
        <div>
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{headerTitle}</span>
            {isDirty && <span className="badge badge-warn">● {t('unsaved')}</span>}
          </h2>
          <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 2 }}>
            {t('filePathLabel')}: {filePath}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {isMarkdownDoc && (
            <>
              <button
                type="button"
                className={`btn btn-sm ${mdView === 'edit' ? 'btn-primary' : ''}`}
                onClick={() => setMdView('edit')}
              >
                {t('mdModeEdit')}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${mdView === 'split' ? 'btn-primary' : ''}`}
                onClick={() => setMdView('split')}
              >
                {t('mdModeSplit')}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${mdView === 'preview' ? 'btn-primary' : ''}`}
                onClick={() => setMdView('preview')}
              >
                {t('mdModePreview')}
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={!isDirty || saving}
            onClick={() => setContent(originalContent)}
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

      <div className="card-box">
        {loading ? (
          <div style={{ color: 'var(--text-muted)' }}>...</div>
        ) : isMarkdownDoc && mdView !== 'edit' ? (
          <div className={mdView === 'split' ? 'code-split' : ''}>
            {mdView === 'split' && (
              <textarea
                className="textarea editor-textarea"
                style={{ minHeight: 460 }}
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            )}
            <iframe
              title="Markdown Document Preview"
              className="preview-iframe"
              style={{ minHeight: 460 }}
              sandbox=""
              srcDoc={renderMarkdownPreviewHtml(content)}
            />
          </div>
        ) : (
          <textarea
            className="textarea editor-textarea"
            style={{ minHeight: 420 }}
            value={content}
            onChange={(e) => setContent(e.target.value)}
          />
        )}
      </div>

      {/* Contextual live helper below the editor */}
      {labelKey === 'itemCreatorNotes' && (
        <div className="card-box">
          <div className="field-label" style={{ marginBottom: 8 }}>
            {t('htmlPreview')}
          </div>
          <iframe
            title="Creator Notes Preview"
            className="preview-iframe"
            sandbox=""
            srcDoc={`<!doctype html><html><head><meta charset="utf-8"/><style>body{margin:0;padding:12px;background:#14171f;color:#e6ebf5;font-family:-apple-system,BlinkMacSystemFont,"Noto Sans KR",sans-serif;font-size:13.5px;line-height:1.6}h3,h4{margin-top:0.5em}code{background:#1f2634;padding:1px 5px;border-radius:4px}</style></head><body>${content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')}</body></html>`}
          />
        </div>
      )}

      {labelKey === 'itemToggles' && ir && (
        <div className="card-box">
          <div className="field-label" style={{ marginBottom: 8 }}>
            {t('parsedToggles')} ({ir.toggles.filter((x) => x.key).length})
          </div>
          <div className="inner-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Label</th>
                  <th>Type</th>
                  <th>Group / Options</th>
                </tr>
              </thead>
              <tbody>
                {ir.toggles
                  .filter((x) => x.key)
                  .map((td) => (
                    <tr key={`${td.key}-${td.line}`}>
                      <td className="mono">{td.key}</td>
                      <td>{td.label}</td>
                      <td>
                        <span className="badge badge-mono">{td.type}</span>
                      </td>
                      <td className="mono" style={{ color: 'var(--text-muted)' }}>
                        {td.group ? `[${td.group}] ` : ''}
                        {td.options ? td.options.join(', ') : ''}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {labelKey === 'itemRegex' && ir && (
        <div className="card-box">
          <div className="field-label" style={{ marginBottom: 8 }}>
            {t('parsedScripts')} ({ir.regex.length})
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {ir.regex.map((sc, idx) => (
              <div
                key={`${sc.comment}-${idx}`}
                style={{
                  padding: 10,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong>{sc.comment || `#${idx + 1}`}</strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <span className="badge badge-info badge-mono">{sc.type}</span>
                    <span className="badge badge-mono">
                      flag: {sc.ableFlag ? sc.flag || 'g' : 'g (default)'}
                    </span>
                  </div>
                </div>
                <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 4 }}>
                  IN: {sc.in.slice(0, 120)}
                  {sc.in.length > 120 ? '…' : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
