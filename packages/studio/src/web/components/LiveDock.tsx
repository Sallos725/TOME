import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RegexSimMode } from '@tome/core';
import type {
  AiPublicConfig,
  StudioChangeRecord,
  StudioPreviewResponse,
  StudioProbeResponse,
  StudioWorkspaceState,
} from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';
import { useI18n } from '../i18n.js';
import { AiChatPanel } from './AiChatPanel.js';
import { DiffHighlightView } from './DiffHighlightView.js';
import { IconActivity, IconBot, IconDiff, IconEye } from './Icons.js';

interface LiveDockProps {
  state: StudioWorkspaceState;
  aiConfig: AiPublicConfig | null;
  activeFilePath?: string;
  onSelectEntry: (uid: string) => void;
  onOpenAiSettings: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const REGEX_MODES: RegexSimMode[] = [
  'editdisplay',
  'editoutput',
  'editinput',
  'editprocess',
  'edittrans',
];

export function LiveDock({
  state,
  aiConfig,
  activeFilePath,
  onSelectEntry,
  onOpenAiSettings,
  onToast,
}: LiveDockProps) {
  const { t, locale } = useI18n();
  const ir = state.ir;

  const [dockTab, setDockTab] = useState<'ai' | 'changes' | 'hud' | 'probe'>('ai');
  const [changes, setChanges] = useState<StudioChangeRecord[]>([]);
  const [sampleText, setSampleText] = useState(
    '여의도 현장에서 오세진과 마주쳤다.\n[OVERLAP_HUD | 2026-12-08 14:30 | 여의도 | 120,000원 | 사원증 | 양호 | 손해사정 미팅]',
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

  const dockScrollRef = useRef<HTMLDivElement>(null);

  const valueToggles = useMemo(
    () =>
      (ir?.toggles ?? []).filter(
        (td) =>
          td.key &&
          (td.type === 'check' ||
            td.type === 'select' ||
            td.type === 'text' ||
            td.type === 'textarea'),
      ),
    [ir?.toggles],
  );

  const effectiveToggles = useMemo(() => {
    const out: Record<string, string> = {};
    for (const td of valueToggles) {
      out[td.key] =
        toggleValues[td.key] ?? (td.type === 'text' || td.type === 'textarea' ? '' : '0');
    }
    return out;
  }, [valueToggles, toggleValues]);

  const variablesObj = useMemo(() => {
    const out: Record<string, string> = {};
    for (const row of varsList) {
      if (row.key.trim().length > 0) out[row.key.trim()] = row.value;
    }
    return out;
  }, [varsList]);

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

  const fetchChanges = useCallback(async () => {
    const resp = await fetch('/api/changes', { cache: 'no-store' });
    if (resp.ok) {
      const data = (await resp.json()) as { changes: StudioChangeRecord[] };
      setChanges(data.changes ?? []);
    }
  }, []);

  useEffect(() => {
    void fetchChanges();
  }, [fetchChanges, state.revision]);

  useEffect(() => {
    if (!autoRun || !ir) return;
    const timer = setTimeout(() => void runSimulation(), 150);
    return () => clearTimeout(timer);
  }, [autoRun, ir, runSimulation, state.revision]);

  useScrollPreservation(
    [dockScrollRef],
    [state.revision, probeRes?.probe.matched.length, previewView, changes.length],
    `dock-${dockTab}`,
  );

  const checkToggles = valueToggles.filter((td) => td.type === 'check');
  const allChecksOn =
    checkToggles.length > 0 && checkToggles.every((td) => effectiveToggles[td.key] === '1');

  return (
    <aside className="live-dock" aria-label="Live Preview Dock">
      <div className="dock-tabs">
        <button
          type="button"
          className={`dock-tab ${dockTab === 'ai' ? 'active' : ''}`}
          onClick={() => setDockTab('ai')}
          title={t('dockTabAiChat')}
        >
          <IconBot size={13} />
          <span className="dock-tab-label">{locale === 'ko' ? 'AI' : 'AI'}</span>
        </button>
        <button
          type="button"
          className={`dock-tab ${dockTab === 'changes' ? 'active' : ''}`}
          onClick={() => setDockTab('changes')}
          title={t('dockTabChanges')}
        >
          <IconDiff size={13} />
          <span className="dock-tab-label">{locale === 'ko' ? '변경점' : 'Diff'}</span>
          {changes.length > 0 && <span className="dock-tab-count">{changes.length}</span>}
        </button>
        <button
          type="button"
          className={`dock-tab ${dockTab === 'hud' ? 'active' : ''}`}
          onClick={() => setDockTab('hud')}
          title={t('liveTabHud')}
        >
          <IconEye size={13} />
          <span className="dock-tab-label">HUD</span>
        </button>
        <button
          type="button"
          className={`dock-tab ${dockTab === 'probe' ? 'active' : ''}`}
          onClick={() => setDockTab('probe')}
          title={t('liveTabProbe')}
        >
          <IconActivity size={13} />
          <span className="dock-tab-label">{locale === 'ko' ? '프로브' : 'Probe'}</span>
          {probeRes && (
            <span className="dock-tab-count">{probeRes.probe.matched.length}</span>
          )}
        </button>
      </div>

      <div ref={dockScrollRef} className="dock-scroll">
        {dockTab === 'ai' ? (
          <AiChatPanel
            aiConfig={aiConfig}
            activeFilePath={activeFilePath}
            onOpenSettings={onOpenAiSettings}
            onToast={onToast}
            onApplied={() => {
              void fetchChanges();
              setDockTab('changes');
            }}
          />
        ) : dockTab === 'changes' ? (
          <div>
            {changes.length === 0 ? (
              <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12.5 }}>
                {t('changesEmpty')}
              </div>
            ) : (
              changes.map((rec) => (
                <div key={rec.id} style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                      marginBottom: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        className={`badge ${rec.source === 'ai' ? 'badge-info' : 'badge-ok'}`}
                      >
                        {rec.source === 'ai' ? t('changeSourceAi') : t('changeSourceStudio')}
                      </span>
                      <strong style={{ fontSize: 12 }}>{rec.summary}</strong>
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {rec.timestamp.slice(11, 19)}
                    </span>
                  </div>
                  <DiffHighlightView diffs={rec.files} />
                </div>
              ))
            )}
          </div>
        ) : (
          <>
        {/* Shared sample text + controls */}
        <div style={{ marginBottom: 10 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
              marginBottom: 6,
              flexWrap: 'wrap',
            }}
          >
            <button
              type="button"
              className="toggle-btn"
              aria-pressed={autoRun}
              onClick={() => setAutoRun((v) => !v)}
            >
              {t('autoRun')}: {autoRun ? 'ON' : 'OFF'}
            </button>
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setSampleText((prev) =>
                    `${prev.trim()}\n[OVERLAP_HUD | 2026-12-08 18:00 | 성수 | 85/100 | 32% | 없음 | 95,000원 | 안정기 | 현장 조사]`.trim(),
                  )
                }
              >
                {t('insertSampleHud')}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={running || !ir}
                onClick={() => void runSimulation()}
              >
                {t('runNow')}
              </button>
            </div>
          </div>

          <textarea
            className="textarea"
            style={{ minHeight: 82 }}
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            placeholder={t('sampleInputPlaceholder')}
          />
        </div>

        {dockTab === 'hud' ? (
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 6,
                marginBottom: 8,
                flexWrap: 'wrap',
              }}
            >
              <label className="checkbox-label">
                {t('regexModeLabel')}
                <select
                  className="select mono"
                  style={{ padding: '4px 6px' }}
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

              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${previewView === 'sandbox' ? 'btn-primary' : ''}`}
                  onClick={() => setPreviewView('sandbox')}
                >
                  {t('sandboxRender')}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${previewView === 'source' ? 'btn-primary' : ''}`}
                  onClick={() => setPreviewView('source')}
                >
                  {t('rawCode')}
                </button>
              </div>
            </div>

            {previewRes && previewRes.html.warnings.length > 0 && (
              <div
                style={{
                  padding: 7,
                  marginBottom: 8,
                  borderRadius: 6,
                  background: 'rgba(245,158,11,0.14)',
                  border: '1px solid rgba(245,158,11,0.4)',
                  color: '#fde68a',
                  fontSize: 11.5,
                }}
              >
                {previewRes.html.warnings.map((w, i) => (
                  <div key={i}>⚠ {w}</div>
                ))}
              </div>
            )}

            {previewRes && previewView === 'sandbox' && (
              <iframe
                title="RisuAI Live Sandbox"
                className="preview-iframe"
                sandbox=""
                srcDoc={previewRes.html.srcDoc}
              />
            )}

            {previewRes && previewView === 'source' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <pre className="code-box" style={{ margin: 0, padding: 8, maxHeight: 180 }}>
                  {previewRes.html.sanitizedHtml}
                </pre>
                <pre className="code-box" style={{ margin: 0, padding: 8, maxHeight: 160 }}>
                  {previewRes.html.scopedCss || '(CSS 없음)'}
                </pre>
              </div>
            )}

            {previewRes && previewRes.regex.traces.length > 0 && (
              <details style={{ marginTop: 10 }}>
                <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                  {t('scriptTrace')} ({previewRes.regex.traces.filter((x) => x.matched).length}/
                  {previewRes.regex.traces.length})
                </summary>
                <ul className="mono" style={{ margin: '6px 0 0', paddingLeft: 16, fontSize: 11.5 }}>
                  {previewRes.regex.traces.map((tr) => (
                    <li key={`${tr.index}-${tr.comment}`}>
                      [{tr.matched ? 'MATCH' : 'SKIP'}] {tr.comment || `#${tr.index}`}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <div>
            {/* Probe summary */}
            {probeRes && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <strong style={{ fontSize: 12.5 }}>
                  {t('probeMatchedHeader')} ({probeRes.probe.matched.length})
                </strong>
                <span className="badge badge-info badge-mono">
                  ~{probeRes.probe.totalTokens} {t('approxTokens')}
                </span>
              </div>
            )}

            <div className="inner-scroll" style={{ maxHeight: 240, marginBottom: 12 }}>
              {!probeRes || probeRes.probe.matched.length === 0 ? (
                <div style={{ padding: 12, color: 'var(--text-muted)', fontSize: 12 }}>
                  {t('probeEmptyResult')}
                </div>
              ) : (
                probeRes.probe.matched.map((m) => (
                  <button
                    key={m.uid}
                    type="button"
                    className="nav-item"
                    style={{
                      borderBottom: '1px solid var(--border)',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      gap: 3,
                    }}
                    onClick={() => onSelectEntry(m.uid)}
                  >
                    <div
                      style={{
                        width: '100%',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 6,
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>{m.title}</span>
                      <span className="badge badge-mono">
                        ord {m.order} · ~{m.estimatedTokens}t
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {m.reasons.join(', ')}
                    </div>
                    {(m.emptyEvaluatedBody || m.unevaluated.length > 0) && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {m.emptyEvaluatedBody && (
                          <span className="badge badge-warn">{t('emptyBodyBadge')}</span>
                        )}
                        {m.unevaluated.length > 0 && (
                          <span className="badge badge-warn">
                            CBS 미평가 ({m.unevaluated.length})
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                ))
              )}
            </div>

            {/* Toggles simulation */}
            <div style={{ marginBottom: 10 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 6,
                }}
              >
                <span className="field-label">
                  {t('togglesControlTitle')} ({valueToggles.length})
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {checkToggles.length > 0 && (
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={allChecksOn}
                        onChange={() => {
                          const nv = allChecksOn ? '0' : '1';
                          setToggleValues((prev) => {
                            const next = { ...prev };
                            for (const td of checkToggles) next[td.key] = nv;
                            return next;
                          });
                        }}
                      />
                      {t('selectAllChecks')}
                    </label>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setToggleValues({})}
                  >
                    {t('reset')}
                  </button>
                </div>
              </div>

              <div className="inner-scroll" style={{ maxHeight: 200, padding: 8 }}>
                <div style={{ display: 'grid', gap: 7 }}>
                  {valueToggles.map((td) => {
                    const val = effectiveToggles[td.key] ?? '0';
                    return (
                      <div
                        key={td.key}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 12,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={`${td.label} (${td.key})`}
                        >
                          {td.label || td.key}
                        </span>
                        {td.type === 'check' ? (
                          <button
                            type="button"
                            className="toggle-btn"
                            aria-pressed={val === '1'}
                            onClick={() =>
                              setToggleValues((p) => ({
                                ...p,
                                [td.key]: val === '1' ? '0' : '1',
                              }))
                            }
                          >
                            {val === '1' ? 'ON' : 'OFF'}
                          </button>
                        ) : td.type === 'select' ? (
                          <select
                            className="select"
                            style={{ padding: '3px 6px', fontSize: 11.5, maxWidth: 160 }}
                            value={val}
                            onChange={(e) =>
                              setToggleValues((p) => ({ ...p, [td.key]: e.target.value }))
                            }
                          >
                            {(td.options ?? []).map((opt, idx) => (
                              <option key={idx} value={String(idx)}>
                                [{idx}] {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            className="input"
                            style={{ width: 110, padding: '3px 6px' }}
                            value={val}
                            onChange={(e) =>
                              setToggleValues((p) => ({ ...p, [td.key]: e.target.value }))
                            }
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Seed & Variables */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label className="checkbox-label">
                {t('seedLabel')}
                <input
                  type="number"
                  className="input mono"
                  style={{ width: 70, padding: '3px 6px' }}
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value) || 0)}
                />
              </label>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setVarsList((prev) => [...prev, { id: nextVarId.current++, key: '', value: '' }])
                }
              >
                {t('addVar')}
              </button>
            </div>
            {varsList.map((row) => (
              <div key={row.id} style={{ display: 'flex', gap: 5, marginBottom: 5 }}>
                <input
                  type="text"
                  className="input mono"
                  style={{ flex: 1, padding: '4px 6px' }}
                  placeholder="key"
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
                  style={{ flex: 1, padding: '4px 6px' }}
                  placeholder="value"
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
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
          </>
        )}
      </div>
    </aside>
  );
}
