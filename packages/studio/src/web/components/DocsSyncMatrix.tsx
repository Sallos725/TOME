import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocsSyncReport } from '@tome/core';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { IconAlert, IconGlobe, IconTable } from './Icons.js';

interface DocsSyncMatrixProps {
  state: StudioWorkspaceState;
  onSelectEntry: (uid: string) => void;
  onOpenWorldDoc: (path: string) => void;
}

export function DocsSyncMatrix({
  state,
  onSelectEntry,
  onOpenWorldDoc,
}: DocsSyncMatrixProps) {
  const { t } = useI18n();
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const [report, setReport] = useState<DocsSyncReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState('ALL');
  const [healthFilter, setHealthFilter] = useState<'all' | 'warn' | 'unmentioned'>('all');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const resp = await fetch('/api/docs-sync', { cache: 'no-store' });
        if (resp.ok && !cancelled) {
          const data = (await resp.json()) as DocsSyncReport;
          setReport(data);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state.revision, state.targetDir]);

  const folders = useMemo(() => {
    if (!report) return [];
    return Array.from(new Set(report.rows.map((r) => r.folderName))).sort();
  }, [report]);

  const filteredRows = useMemo(() => {
    if (!report) return [];
    const q = search.trim().toLowerCase();
    return report.rows.filter((row) => {
      if (folderFilter !== 'ALL' && row.folderName !== folderFilter) return false;
      if (healthFilter === 'warn' && row.health !== 'warn') return false;
      if (healthFilter === 'unmentioned' && row.worldMentions.length > 0) return false;
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        row.id.toLowerCase().includes(q) ||
        row.folderName.toLowerCase().includes(q) ||
        row.originFile.toLowerCase().includes(q)
      );
    });
  }, [report, search, folderFilter, healthFilter]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <IconTable size={16} style={{ color: 'var(--accent)' }} />
              <span>{t('docsSyncTitle')}</span>
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              {t('docsSyncSubtitle')}
            </div>
          </div>
          {report && (
            <span className="badge badge-info badge-mono">
              {report.tokenizerName} {report.approximateTokens ? '(approx)' : '(exact BPE)'}
            </span>
          )}
        </div>

        {loading && !report ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 12.5 }}>{t('loadingWorkspace')}</div>
        ) : report ? (
          <>
            {/* Summary KPI Cards */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 8,
                marginBottom: 12,
              }}
            >
              <div className="stat-box">
                <div className="stat-label">{t('docsSyncTotalEntries')}</div>
                <div className="stat-val">{report.totalEntries}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">{t('docsSyncTotalTokens')}</div>
                <div className="stat-val">
                  {report.approximateTokens ? '~' : ''}
                  {report.totalTokens.toLocaleString()}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">world/ SSOT</div>
                <div className="stat-val">{report.worldDocCount}</div>
              </div>
              <div className="stat-box">
                <div className="stat-label">{t('docsSyncUnmentioned')}</div>
                <div
                  className="stat-val"
                  style={{ color: report.unmentionedInWorldCount > 0 ? 'var(--warn)' : 'var(--ok)' }}
                >
                  {report.unmentionedInWorldCount}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">{t('docsSyncUnusedToggles')}</div>
                <div
                  className="stat-val"
                  style={{ color: report.unusedToggles.length > 0 ? 'var(--warn)' : 'var(--ok)' }}
                >
                  {report.unusedToggles.length}
                </div>
              </div>
            </div>

            {/* Unused toggles / assets warnings */}
            {(report.unusedToggles.length > 0 || report.unusedAssets.length > 0) && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  marginBottom: 12,
                  padding: 10,
                  borderRadius: 7,
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                }}
              >
                {report.unusedToggles.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--warn)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <IconAlert size={13} />
                      <span>{t('docsSyncUnusedToggles')}:</span>
                    </strong>{' '}
                    <span className="mono">{report.unusedToggles.join(', ')}</span>
                  </div>
                )}
                {report.unusedAssets.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--warn)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <IconAlert size={13} />
                      <span>{t('docsSyncUnusedAssets')}:</span>
                    </strong>{' '}
                    <span className="mono">{report.unusedAssets.join(', ')}</span>
                  </div>
                )}
              </div>
            )}

            {/* Quick open world/ SSOT docs */}
            {state.workspaceFiles.docs.worldDocs.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                {state.workspaceFiles.docs.worldDocs.map((doc) => (
                  <button
                    key={doc}
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onOpenWorldDoc(doc)}
                  >
                    <IconGlobe size={13} style={{ color: 'var(--info)' }} />
                    <span>{doc}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Filter controls (input stays mounted to preserve focus) */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <input
                type="text"
                className="input"
                style={{ flex: '1 1 220px' }}
                placeholder={t('searchLorePlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="select"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
              >
                <option value="ALL">{t('docsSyncAllFolders')}</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={healthFilter}
                onChange={(e) => setHealthFilter(e.target.value as 'all' | 'warn' | 'unmentioned')}
              >
                <option value="all">{t('docsSyncFilterAll')} ({report.rows.length})</option>
                <option value="warn">
                  {t('docsSyncFilterWarn')} ({report.rows.filter((r) => r.health === 'warn').length})
                </option>
                <option value="unmentioned">
                  {t('docsSyncFilterUnmentioned')} ({report.unmentionedInWorldCount})
                </option>
              </select>
            </div>

            {/* Roster Matrix Table */}
            <div
              ref={tableScrollRef}
              style={{
                overflowX: 'auto',
                border: '1px solid var(--border)',
                borderRadius: 10,
                background: 'var(--bg)',
              }}
            >
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('docsSyncColEntry')}</th>
                    <th>{t('docsSyncColFolder')}</th>
                    <th>Order</th>
                    <th>{t('docsSyncColToggle')}</th>
                    <th>Tokens</th>
                    <th>world/</th>
                    <th>{t('docsSyncColHealth')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => (
                    <tr
                      key={row.uid}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectEntry(row.uid)}
                      title={row.originFile}
                    >
                      <td>
                        <div style={{ fontWeight: 600 }}>{row.title}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {row.originFile}
                        </div>
                      </td>
                      <td>
                        <span className="badge">{row.folderName}</span>
                      </td>
                      <td className="mono">{row.order}</td>
                      <td>
                        {row.toggle ? (
                          <span className={`badge ${row.toggleDeclared ? 'badge-info' : 'badge-err'}`}>
                            {row.toggle}
                          </span>
                        ) : row.alwaysActive ? (
                          <span className="badge badge-ok">always</span>
                        ) : (
                          <span className="badge">{row.keysCount} keys</span>
                        )}
                      </td>
                      <td className="mono">{row.estimatedTokens}</td>
                      <td>
                        {row.worldMentions.length > 0 ? (
                          <span className="badge badge-ok">
                            {row.worldMentions.reduce((a, b) => a + b.count, 0)}회 (
                            {row.worldMentions.length}문서)
                          </span>
                        ) : (
                          <span className="badge badge-warn">0</span>
                        )}
                      </td>
                      <td>
                        {row.health === 'ok' ? (
                          <span className="badge badge-ok">OK</span>
                        ) : (
                          <span className="badge badge-warn" title={row.warnings.join('; ')}>
                            <IconAlert size={11} />
                            <span>{row.warnings[0]}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 18 }}>
                        일치하는 엔트리가 없습니다.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
