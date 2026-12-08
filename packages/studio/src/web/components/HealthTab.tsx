import { useMemo, useRef, useState, type RefObject } from 'react';
import type { DiagnosticSeverity } from '@tome/core';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';

interface HealthTabProps {
  state: StudioWorkspaceState;
  outerScrollRef: RefObject<HTMLElement | null>;
  building: boolean;
  onBuild: () => void;
}

const ALL_SEVERITIES: DiagnosticSeverity[] = ['error', 'warn', 'info'];

export function HealthTab({
  state,
  outerScrollRef,
  building,
  onBuild,
}: HealthTabProps) {
  const [search, setSearch] = useState('');
  const [selectedSeverities, setSelectedSeverities] = useState<Set<DiagnosticSeverity>>(
    () => new Set(ALL_SEVERITIES),
  );
  const diagScrollRef = useRef<HTMLDivElement>(null);

  const allSelected = selectedSeverities.size === ALL_SEVERITIES.length;

  const toggleSeverity = (sev: DiagnosticSeverity) => {
    setSelectedSeverities((prev) => {
      const next = new Set(prev);
      if (next.has(sev)) next.delete(sev);
      else next.add(sev);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedSeverities(allSelected ? new Set() : new Set(ALL_SEVERITIES));
  };

  const filteredDiags = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.diagnostics.filter((d) => {
      if (!selectedSeverities.has(d.severity)) return false;
      if (!q) return true;
      return (
        d.code.toLowerCase().includes(q) ||
        d.file.toLowerCase().includes(q) ||
        d.message.toLowerCase().includes(q)
      );
    });
  }, [state.diagnostics, selectedSeverities, search]);

  useScrollPreservation(
    [outerScrollRef, diagScrollRef],
    [state.revision, filteredDiags.length, selectedSeverities],
    'health',
  );

  return (
    <div>
      {/* Summary KPI cards */}
      <div className="grid-cards">
        <div className="stat-card">
          <div className="stat-label">Validation</div>
          <div className="stat-value" style={{ color: state.status === 'valid' ? 'var(--ok)' : 'var(--err)' }}>
            {state.status === 'valid' ? 'PASS' : 'ERRORS'}
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Lorebook Entries</div>
          <div className="stat-value">{state.ir?.lorebook.entries.length ?? 0}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Folders</div>
          <div className="stat-value">{state.ir?.lorebook.folders.length ?? 0}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Regex Scripts</div>
          <div className="stat-value">{state.ir?.regex.length ?? 0}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Diagnostics</div>
          <div className="stat-value">
            {state.summary.error}E / {state.summary.warn}W / {state.summary.info}I
          </div>
        </div>
      </div>

      {state.operationalError && (
        <div className="section-card" style={{ borderColor: 'var(--err)' }}>
          <h3 className="section-title" style={{ color: '#fca5a5' }}>
            Operational Error
          </h3>
          <div className="mono">{state.operationalError}</div>
        </div>
      )}

      {/* Diagnostics viewer */}
      <div className="section-card">
        <h3 className="section-title">
          <span>Diagnostics ({filteredDiags.length} / {state.diagnostics.length})</span>
        </h3>

        <div className="filter-bar">
          <input
            type="text"
            className="input"
            placeholder="Filter by code, file, or message..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ minWidth: 260 }}
            aria-label="Filter diagnostics"
          />
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleSelectAll}
            />
            Select All
          </label>
          {ALL_SEVERITIES.map((sev) => (
            <label key={sev} className="checkbox-label">
              <input
                type="checkbox"
                checked={selectedSeverities.has(sev)}
                onChange={() => toggleSeverity(sev)}
              />
              {sev.toUpperCase()}
            </label>
          ))}
        </div>

        <div ref={diagScrollRef} className="inner-scroll">
          {filteredDiags.length === 0 ? (
            <div style={{ padding: 18, color: 'var(--text-muted)' }}>
              {state.diagnostics.length === 0
                ? 'No diagnostics reported — workspace is clean.'
                : 'No diagnostics match the active filter.'}
            </div>
          ) : (
            <table className="diag-table">
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Code</th>
                  <th>Location</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {filteredDiags.map((d, idx) => (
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
                      {d.column !== undefined ? `:${d.column}` : ''}
                    </td>
                    <td>
                      <div>{d.message}</div>
                      {d.related && d.related.length > 0 && (
                        <div className="mono" style={{ color: 'var(--text-muted)', marginTop: 2 }}>
                          related: {d.related.map((r) => `${r.file}:${r.startLine}`).join(', ')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Token Budget Scenarios */}
      <div className="section-card">
        <h3 className="section-title">
          <span>Always-Active Token Budget (post-CBS, approximate)</span>
          {state.budget[0] && (
            <span className="badge badge-mono">{state.budget[0].tokenizerName}</span>
          )}
        </h3>
        {state.budget.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>No IR available.</div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {state.budget.map((scen) => {
              const pct =
                scen.limit && scen.limit > 0
                  ? Math.min(100, Math.round((scen.totalTokens / scen.limit) * 100))
                  : 0;
              return (
                <div
                  key={scen.name}
                  style={{
                    padding: 10,
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    background: 'var(--bg)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>Scenario: {scen.name}</strong>
                    <span className={`badge ${scen.exceeded ? 'badge-err' : 'badge-ok'}`}>
                      ~{scen.totalTokens} tokens (approx)
                      {scen.limit !== null ? ` / ${scen.limit}` : ''}
                    </span>
                  </div>
                  {scen.limit !== null && (
                    <div className="budget-bar-track">
                      <div
                        className={`budget-bar-fill ${scen.exceeded ? 'exceeded' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                  <details style={{ marginTop: 6 }}>
                    <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                      Entry breakdown ({scen.entries.length} always-active entries)
                    </summary>
                    <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
                      {scen.entries.map((e) => (
                        <li key={e.id} className="mono">
                          {e.id} ({e.title}): ~{e.tokens} tokens
                          {e.emptyEvaluatedBody ? ' [empty-evaluated-body]' : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Build & Artifacts */}
      <div className="section-card">
        <h3 className="section-title">
          <span>Build &amp; Artifacts</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!state.buildEnabled || building}
            onClick={onBuild}
            title={
              state.buildEnabled
                ? 'Revalidate workspace and emit V3 card, lorebook, and regex JSON'
                : 'Build is disabled while validation errors exist'
            }
          >
            {building ? 'Building...' : 'Build Artifacts'}
          </button>
        </h3>

        {state.outputFilenames && (
          <div className="mono" style={{ color: 'var(--text-muted)', marginBottom: 8 }}>
            Outputs: {state.outputFilenames.card} · {state.outputFilenames.lorebook} ·{' '}
            {state.outputFilenames.regex}
          </div>
        )}

        {state.lastBuild ? (
          <div
            style={{
              padding: 10,
              borderRadius: 6,
              border: `1px solid ${state.lastBuild.ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
              background: 'var(--bg)',
            }}
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
              <span className={`badge ${state.lastBuild.ok ? 'badge-ok' : 'badge-err'}`}>
                {state.lastBuild.ok ? 'BUILD OK' : 'BUILD FAILED'}
              </span>
              <span className="mono" style={{ color: 'var(--text-muted)' }}>
                rev #{state.lastBuild.revision} · {state.lastBuild.builtAt}
              </span>
            </div>
            {state.lastBuild.error && (
              <div style={{ color: '#fca5a5' }}>{state.lastBuild.error}</div>
            )}
            {state.lastBuild.written && (
              <ul className="mono" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {state.lastBuild.written.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
            No manual build triggered in this session yet.
          </div>
        )}
      </div>
    </div>
  );
}
