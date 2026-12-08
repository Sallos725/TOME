import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { RegexSimMode } from '@tome/core';
import type {
  StudioPreviewResponse,
  StudioProbeResponse,
  StudioWorkspaceState,
} from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';

interface LiveLabTabProps {
  state: StudioWorkspaceState;
  outerScrollRef: RefObject<HTMLElement | null>;
}

const REGEX_MODES: RegexSimMode[] = [
  'editdisplay',
  'editoutput',
  'editinput',
  'editprocess',
  'edittrans',
];

export function LiveLabTab({ state, outerScrollRef }: LiveLabTabProps) {
  const ir = state.ir;
  const valueToggles = useMemo(
    () =>
      (ir?.toggles ?? []).filter(
        (t) =>
          t.key &&
          (t.type === 'check' ||
            t.type === 'select' ||
            t.type === 'text' ||
            t.type === 'textarea'),
      ),
    [ir?.toggles],
  );

  const [sampleText, setSampleText] = useState(
    'Sample message for keyword probe & HUD regex preview...',
  );
  const [seed, setSeed] = useState(7);
  const [regexMode, setRegexMode] = useState<RegexSimMode>('editdisplay');
  const [autoRun, setAutoRun] = useState(true);
  const [previewView, setPreviewView] = useState<'sandbox' | 'source'>('sandbox');
  const [toggleValues, setToggleValues] = useState<Record<string, string>>({});
  const [varsList, setVarsList] = useState<Array<{ id: number; key: string; value: string }>>([]);
  const nextVarId = useRef(1);

  const [probeRes, setProbeRes] = useState<StudioProbeResponse | null>(null);
  const [previewRes, setPreviewRes] = useState<StudioPreviewResponse | null>(null);
  const [running, setRunning] = useState(false);

  const probeScrollRef = useRef<HTMLDivElement>(null);

  const variablesObj = useMemo(() => {
    const out: Record<string, string> = {};
    for (const row of varsList) {
      if (row.key.trim().length > 0) out[row.key.trim()] = row.value;
    }
    return out;
  }, [varsList]);

  const effectiveToggles = useMemo(() => {
    const out: Record<string, string> = {};
    for (const t of valueToggles) {
      out[t.key] =
        toggleValues[t.key] ?? (t.type === 'text' || t.type === 'textarea' ? '' : '0');
    }
    return out;
  }, [valueToggles, toggleValues]);

  const runSimulation = useCallback(async () => {
    if (!ir) return;
    setRunning(true);
    try {
      const [pResp, hResp] = await Promise.all([
        fetch('/api/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: sampleText }],
            toggles: effectiveToggles,
            variables: variablesObj,
            seed,
          }),
        }),
        fetch('/api/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: sampleText,
            mode: regexMode,
            toggles: effectiveToggles,
            variables: variablesObj,
            seed,
          }),
        }),
      ]);
      if (pResp.ok) setProbeRes((await pResp.json()) as StudioProbeResponse);
      if (hResp.ok) setPreviewRes((await hResp.json()) as StudioPreviewResponse);
    } finally {
      setRunning(false);
    }
  }, [ir, sampleText, effectiveToggles, variablesObj, seed, regexMode]);

  useEffect(() => {
    if (!autoRun || !ir) return;
    const timer = setTimeout(() => {
      void runSimulation();
    }, 140);
    return () => clearTimeout(timer);
  }, [autoRun, ir, runSimulation, state.revision]);

  useScrollPreservation(
    [outerScrollRef, probeScrollRef],
    [state.revision, probeRes?.probe.matched.length, previewView],
    'livelab',
  );

  if (!ir) {
    return (
      <div className="section-card" style={{ color: 'var(--text-muted)' }}>
        No valid IR available for Live Lab simulation.
      </div>
    );
  }

  const checkToggles = valueToggles.filter((t) => t.type === 'check');
  const allChecksOn =
    checkToggles.length > 0 && checkToggles.every((t) => effectiveToggles[t.key] === '1');

  const toggleAllChecks = () => {
    const nextVal = allChecksOn ? '0' : '1';
    setToggleValues((prev) => {
      const next = { ...prev };
      for (const t of checkToggles) next[t.key] = nextVal;
      return next;
    });
  };

  return (
    <div className="split-layout" style={{ gridTemplateColumns: '380px 1fr' }}>
      {/* Left: Simulation Inputs */}
      <div>
        <div className="section-card">
          <h3 className="section-title">
            <span>Test Input</span>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="toggle-btn"
                aria-pressed={autoRun}
                onClick={() => setAutoRun((v) => !v)}
              >
                Auto-run: {autoRun ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={running}
                onClick={() => void runSimulation()}
              >
                {running ? 'Running...' : 'Run'}
              </button>
            </div>
          </h3>

          <textarea
            className="textarea"
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            placeholder="Enter sample chat message or HUD tag..."
            aria-label="Live Lab sample message"
          />

          <div className="filter-bar" style={{ marginTop: 10, marginBottom: 0 }}>
            <label className="checkbox-label">
              Seed
              <input
                type="number"
                className="input mono"
                style={{ width: 84 }}
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value) || 0)}
              />
            </label>
            <label className="checkbox-label">
              Regex Mode
              <select
                className="select mono"
                value={regexMode}
                onChange={(e) => setRegexMode(e.target.value as RegexSimMode)}
              >
                {REGEX_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Toggles */}
        <div className="section-card">
          <h3 className="section-title">
            <span>Toggles ({valueToggles.length})</span>
            <div style={{ display: 'flex', gap: 6 }}>
              {checkToggles.length > 0 && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={allChecksOn}
                    onChange={toggleAllChecks}
                  />
                  Select All Checks
                </label>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setToggleValues({})}
              >
                Reset
              </button>
            </div>
          </h3>

          {valueToggles.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              No toggles declared in card.toggles.
            </div>
          ) : (
            <div className="inner-scroll" style={{ maxHeight: 260, padding: 8 }}>
              <div style={{ display: 'grid', gap: 8 }}>
                {valueToggles.map((t) => {
                  const val = effectiveToggles[t.key] ?? '0';
                  return (
                    <div
                      key={t.key}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        borderBottom: '1px solid var(--border)',
                        paddingBottom: 6,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>{t.label || t.key}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {t.key}
                          {t.group ? ` · ${t.group}` : ''}
                        </div>
                      </div>
                      {t.type === 'check' ? (
                        <button
                          type="button"
                          className="toggle-btn"
                          aria-pressed={val === '1'}
                          onClick={() =>
                            setToggleValues((prev) => ({
                              ...prev,
                              [t.key]: val === '1' ? '0' : '1',
                            }))
                          }
                        >
                          {val === '1' ? 'ON' : 'OFF'}
                        </button>
                      ) : t.type === 'select' ? (
                        <select
                          className="select"
                          value={val}
                          onChange={(e) =>
                            setToggleValues((prev) => ({ ...prev, [t.key]: e.target.value }))
                          }
                        >
                          {(t.options ?? []).map((opt, idx) => (
                            <option key={idx} value={String(idx)}>
                              [{idx}] {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="input"
                          style={{ width: 130 }}
                          value={val}
                          onChange={(e) =>
                            setToggleValues((prev) => ({ ...prev, [t.key]: e.target.value }))
                          }
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Variables */}
        <div className="section-card">
          <h3 className="section-title">
            <span>Chat Variables</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setVarsList((prev) => [...prev, { id: nextVarId.current++, key: '', value: '' }])
              }
            >
              + Add Variable
            </button>
          </h3>
          {varsList.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>No custom variables set.</div>
          ) : (
            <div style={{ display: 'grid', gap: 6 }}>
              {varsList.map((row) => (
                <div key={row.id} style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    className="input mono"
                    placeholder="var_name"
                    style={{ flex: 1 }}
                    value={row.key}
                    onChange={(e) =>
                      setVarsList((prev) =>
                        prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)),
                      )
                    }
                  />
                  <input
                    type="text"
                    className="input mono"
                    placeholder="value"
                    style={{ flex: 1 }}
                    value={row.value}
                    onChange={(e) =>
                      setVarsList((prev) =>
                        prev.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setVarsList((prev) => prev.filter((r) => r.id !== row.id))}
                    aria-label="Remove variable"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: Probe Results + HUD/CSS Sandbox */}
      <div style={{ minWidth: 0 }}>
        {/* Keyword Probe */}
        <div className="section-card">
          <h3 className="section-title">
            <span>
              Keyword Probe Results ({probeRes?.probe.matched.length ?? 0} matched)
            </span>
            {probeRes && (
              <span className="badge badge-info badge-mono">
                ~{probeRes.probe.totalTokens} tokens (approx · {probeRes.probe.tokenizerName})
              </span>
            )}
          </h3>

          <div ref={probeScrollRef} className="inner-scroll" style={{ maxHeight: 280 }}>
            {!probeRes || probeRes.probe.matched.length === 0 ? (
              <div style={{ padding: 14, color: 'var(--text-muted)' }}>
                No lorebook entries activated for this input.
              </div>
            ) : (
              <table className="diag-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Entry</th>
                    <th>Reasons</th>
                    <th>Tokens (approx)</th>
                    <th>Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {probeRes.probe.matched.map((m) => (
                    <tr key={m.uid}>
                      <td className="mono">{m.order}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{m.title}</div>
                        <div className="mono" style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                          {m.id}
                        </div>
                      </td>
                      <td className="mono">{m.reasons.join(', ')}</td>
                      <td className="mono">~{m.estimatedTokens}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {m.emptyEvaluatedBody && (
                            <span className="badge badge-warn">EMPTY BODY</span>
                          )}
                          {m.unevaluated.length > 0 && (
                            <span
                              className="badge badge-warn"
                              title={m.unevaluated.join(', ')}
                            >
                              UNEVALUATED ({m.unevaluated.length})
                            </span>
                          )}
                          {m.unsimulated.length > 0 && (
                            <span className="badge badge-info">
                              UNSIM: {m.unsimulated.join(', ')}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* HUD & Regex Preview */}
        <div className="section-card">
          <h3 className="section-title">
            <span>Regex &amp; HUD CSS Sandbox Preview ({regexMode})</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`btn btn-sm ${previewView === 'sandbox' ? 'btn-primary' : ''}`}
                onClick={() => setPreviewView('sandbox')}
              >
                Sandbox Render
              </button>
              <button
                type="button"
                className={`btn btn-sm ${previewView === 'source' ? 'btn-primary' : ''}`}
                onClick={() => setPreviewView('source')}
              >
                HTML &amp; Scoped CSS
              </button>
            </div>
          </h3>

          {previewRes && previewRes.html.warnings.length > 0 && (
            <div
              style={{
                padding: 8,
                marginBottom: 10,
                borderRadius: 6,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                color: '#fde68a',
                fontSize: 12,
              }}
            >
              {previewRes.html.warnings.map((w, idx) => (
                <div key={idx}>⚠ {w}</div>
              ))}
            </div>
          )}

          {previewRes && previewView === 'sandbox' && (
            <iframe
              title="RisuAI Live Lab Sandbox Preview"
              className="preview-iframe"
              sandbox=""
              srcDoc={previewRes.html.srcDoc}
            />
          )}

          {previewRes && previewView === 'source' && (
            <div className="code-split">
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>
                  Sanitized HTML (x-risu- prefixed)
                </div>
                <pre className="code-box" style={{ margin: 0, padding: 10 }}>
                  {previewRes.html.sanitizedHtml}
                </pre>
              </div>
              <div>
                <div className="stat-label" style={{ marginBottom: 4 }}>
                  Scoped CSS (.chattext + x-risu-)
                </div>
                <pre className="code-box" style={{ margin: 0, padding: 10 }}>
                  {previewRes.html.scopedCss || '(no styles)'}
                </pre>
              </div>
            </div>
          )}

          {/* Script execution trace */}
          {previewRes && previewRes.regex.traces.length > 0 && (
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                Regex script trace ({previewRes.regex.traces.filter((t) => t.matched).length} /{' '}
                {previewRes.regex.traces.length} matched)
              </summary>
              <ul className="mono" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {previewRes.regex.traces.map((tr) => (
                  <li key={`${tr.index}-${tr.comment}`}>
                    [{tr.matched ? 'MATCH' : 'SKIP'}] {tr.comment || `#${tr.index}`} (order={tr.order}, flags=/{tr.flags}/)
                    {tr.unsimulated.length > 0 ? ` [unsimulated: ${tr.unsimulated.join(', ')}]` : ''}
                    {tr.error ? ` [ERROR: ${tr.error}]` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
