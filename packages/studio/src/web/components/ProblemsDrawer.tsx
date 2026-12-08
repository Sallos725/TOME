import { useMemo, useRef, useState } from 'react';
import type { DiagnosticSeverity } from '@tome/core';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';
import { useI18n } from '../i18n.js';

interface ProblemsDrawerProps {
  state: StudioWorkspaceState;
  onClose: () => void;
}

const ALL_SEVS: DiagnosticSeverity[] = ['error', 'warn', 'info'];

export function ProblemsDrawer({ state, onClose }: ProblemsDrawerProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'diag' | 'budget' | 'build'>('diag');
  const [search, setSearch] = useState('');
  const [selectedSevs, setSelectedSevs] = useState<Set<DiagnosticSeverity>>(
    () => new Set(ALL_SEVS),
  );
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  const allSelected = selectedSevs.size === ALL_SEVS.length;
  const toggleAll = () => setSelectedSevs(allSelected ? new Set() : new Set(ALL_SEVS));
  const toggleSev = (s: DiagnosticSeverity) => {
    setSelectedSevs((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.diagnostics.filter((d) => {
      if (!selectedSevs.has(d.severity)) return false;
      if (!q) return true;
      return (
        d.code.toLowerCase().includes(q) ||
        d.file.toLowerCase().includes(q) ||
        d.message.toLowerCase().includes(q)
      );
    });
  }, [state.diagnostics, selectedSevs, search]);

  useScrollPreservation(
    [bodyScrollRef],
    [state.revision, filtered.length, selectedSevs],
    `problems-${tab}`,
  );

  return (
    <section className="problems-drawer" aria-label="Problems and Token Budget">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 14px',
          background: 'var(--surface-2)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'diag' ? 'btn-primary' : ''}`}
            onClick={() => setTab('diag')}
          >
            {t('problemsTabDiag')} ({state.diagnostics.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'budget' ? 'btn-primary' : ''}`}
            onClick={() => setTab('budget')}
          >
            {t('problemsTabBudget')}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'build' ? 'btn-primary' : ''}`}
            onClick={() => setTab('build')}
          >
            {t('problemsTabBuild')}
          </button>
        </div>
        <button type="button" className="btn btn-sm" onClick={onClose}>
          ✕
        </button>
      </div>

      <div ref={bodyScrollRef} className="problems-body">
        {tab === 'diag' && (
          <>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
              <input
                type="text"
                className="input"
                style={{ width: 240, padding: '4px 8px' }}
                placeholder={t('filterDiagPlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <label className="checkbox-label">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                {t('selectAll')}
              </label>
              {ALL_SEVS.map((sev) => (
                <label key={sev} className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={selectedSevs.has(sev)}
                    onChange={() => toggleSev(sev)}
                  />
                  {sev.toUpperCase()}
                </label>
              ))}
            </div>

            {filtered.length === 0 ? (
              <div style={{ color: 'var(--text-muted)' }}>
                {state.diagnostics.length === 0 ? t('noDiagnostics') : t('noMatchingDiagnostics')}
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Code</th>
                    <th>Location</th>
                    <th>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d, idx) => (
                    <tr key={`${d.file}:${d.line}:${d.code}:${idx}`}>
                      <td>
                        <span
                          className={`badge ${
                            d.severity === 'error'
                              ? 'badge-err'
                              : d.severity === 'warn'
                                ? 'badge-warn'
                                : 'badge-info'
                          }`}
                        >
                          {d.severity.toUpperCase()}
                        </span>
                      </td>
                      <td className="mono">{d.code}</td>
                      <td className="mono">
                        {d.file}:{d.line}
                      </td>
                      <td>{d.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        {tab === 'budget' && (
          <div style={{ display: 'grid', gap: 8 }}>
            {state.budget.map((scen) => (
              <div
                key={scen.name}
                style={{
                  padding: 8,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>
                    {t('budgetScenario')}: {scen.name}
                  </strong>
                  <span className={`badge ${scen.exceeded ? 'badge-err' : 'badge-ok'}`}>
                    ~{scen.totalTokens} {t('approxTokens')} ({scen.tokenizerName})
                    {scen.limit !== null ? ` / ${scen.limit}` : ''}
                  </span>
                </div>
                <details style={{ marginTop: 4 }}>
                  <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                    {t('entryBreakdown')} ({scen.entries.length})
                  </summary>
                  <ul className="mono" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                    {scen.entries.map((e) => (
                      <li key={e.id}>
                        {e.title}: ~{e.tokens}t
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            ))}
          </div>
        )}

        {tab === 'build' && (
          <div>
            {!state.lastBuild ? (
              <div style={{ color: 'var(--text-muted)' }}>{t('noBuildYet')}</div>
            ) : (
              <div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                  <span className={`badge ${state.lastBuild.ok ? 'badge-ok' : 'badge-err'}`}>
                    {state.lastBuild.ok ? t('buildOk') : t('buildFailed')}
                  </span>
                  <span className="mono" style={{ color: 'var(--text-muted)' }}>
                    rev #{state.lastBuild.revision} · {state.lastBuild.builtAt}
                  </span>
                </div>
                {state.lastBuild.error && (
                  <div style={{ color: '#fca5a5' }}>{state.lastBuild.error}</div>
                )}
                {state.lastBuild.written && (
                  <ul className="mono" style={{ margin: 0, paddingLeft: 18 }}>
                    {state.lastBuild.written.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
