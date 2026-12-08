import { useMemo, useRef, useState, type RefObject } from 'react';
import type { EntryIR, Provenance, SourceMapSegment } from '@tome/core';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';

interface EntriesTabProps {
  state: StudioWorkspaceState;
  outerScrollRef: RefObject<HTMLElement | null>;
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

export function EntriesTab({ state, outerScrollRef }: EntriesTabProps) {
  const ir = state.ir;
  const entries = ir?.lorebook.entries ?? [];
  const folders = ir?.lorebook.folders ?? [];

  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'split' | 'body' | 'emitted'>('split');

  const allFolderIds = useMemo(
    () => [...folders.map((f) => f.id), '__ungrouped__'],
    [folders],
  );
  const [hiddenFolders, setHiddenFolders] = useState<Set<string>>(() => new Set());

  const listScrollRef = useRef<HTMLDivElement>(null);
  const detailScrollRef = useRef<HTMLDivElement>(null);

  const allFoldersChecked = hiddenFolders.size === 0;
  const toggleAllFolders = () => {
    setHiddenFolders(allFoldersChecked ? new Set(allFolderIds) : new Set());
  };
  const toggleFolder = (fid: string) => {
    setHiddenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(fid)) next.delete(fid);
      else next.add(fid);
      return next;
    });
  };

  const folderNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of folders) m.set(f.id, f.name);
    return m;
  }, [folders]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      const fKey = e.folderId ?? '__ungrouped__';
      if (hiddenFolders.has(fKey)) return false;
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.origin.file.toLowerCase().includes(q) ||
        e.keys.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [entries, hiddenFolders, search]);

  const selectedEntry: EntryIR | null = useMemo(() => {
    if (selectedId) {
      const found = entries.find((e) => e.id === selectedId);
      if (found) return found;
    }
    return filteredEntries[0] ?? entries[0] ?? null;
  }, [entries, filteredEntries, selectedId]);

  useScrollPreservation(
    [outerScrollRef, listScrollRef, detailScrollRef],
    [state.revision, filteredEntries.length, selectedEntry?.id, viewMode, hiddenFolders],
    'entries',
  );

  if (!ir) {
    return (
      <div className="section-card" style={{ color: 'var(--text-muted)' }}>
        No valid IR available yet. Resolve manifest errors in Health &amp; Build.
      </div>
    );
  }

  const provenanceRows: Array<{ label: string; value: string; prov?: Provenance }> =
    selectedEntry
      ? [
          { label: 'id', value: selectedEntry.id, prov: selectedEntry.provenance.id },
          { label: 'title', value: selectedEntry.title, prov: selectedEntry.provenance.title },
          {
            label: 'folderId',
            value: selectedEntry.folderId ?? '(ungrouped)',
            prov: selectedEntry.provenance.folderId,
          },
          {
            label: 'order',
            value: String(selectedEntry.order),
            prov: selectedEntry.provenance.order,
          },
          {
            label: 'alwaysActive',
            value: String(selectedEntry.alwaysActive),
            prov: selectedEntry.provenance.alwaysActive,
          },
          {
            label: 'keys',
            value: selectedEntry.keys.length > 0 ? selectedEntry.keys.join(', ') : '(empty)',
            prov: selectedEntry.provenance.keys,
          },
          {
            label: 'secondaryKeys',
            value:
              selectedEntry.secondaryKeys.length > 0
                ? selectedEntry.secondaryKeys.join(', ')
                : '(empty)',
            prov: selectedEntry.provenance.secondaryKeys,
          },
          {
            label: 'selective',
            value: String(selectedEntry.selective),
            prov: selectedEntry.provenance.selective,
          },
          {
            label: 'useRegex',
            value: String(selectedEntry.useRegex),
            prov: selectedEntry.provenance.useRegex,
          },
          {
            label: 'caseSensitive',
            value: String(selectedEntry.caseSensitive),
            prov: selectedEntry.provenance.caseSensitive,
          },
          {
            label: 'toggle',
            value: selectedEntry.toggle ?? '(none)',
            prov: selectedEntry.provenance.toggle,
          },
          {
            label: 'links',
            value: selectedEntry.links.length > 0 ? selectedEntry.links.join(', ') : '(none)',
            prov: selectedEntry.provenance.links,
          },
        ]
      : [];

  const bodyLinesText = selectedEntry
    ? selectedEntry.body.length > 0
      ? selectedEntry.body.split('\n')
      : []
    : [];
  const emittedLinesText = selectedEntry
    ? selectedEntry.emitted.length > 0
      ? selectedEntry.emitted.split('\n')
      : []
    : [];

  return (
    <div className="split-layout">
      {/* Left: Filter + Entry List (input isolated from list updates) */}
      <div className="section-card" style={{ marginBottom: 0 }}>
        <h3 className="section-title">
          <span>Entries ({filteredEntries.length} / {entries.length})</span>
        </h3>

        <div style={{ marginBottom: 10 }}>
          <input
            type="text"
            className="input"
            style={{ width: '100%' }}
            placeholder="Search id, title, key, or file..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search entries"
          />
        </div>

        {folders.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              marginBottom: 10,
              padding: 8,
              background: 'var(--bg)',
              borderRadius: 6,
              border: '1px solid var(--border)',
            }}
          >
            <label className="checkbox-label" style={{ fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={allFoldersChecked}
                onChange={toggleAllFolders}
              />
              Select All
            </label>
            {folders.map((f) => (
              <label key={f.id} className="checkbox-label">
                <input
                  type="checkbox"
                  checked={!hiddenFolders.has(f.id)}
                  onChange={() => toggleFolder(f.id)}
                />
                {f.name}
              </label>
            ))}
          </div>
        )}

        <div ref={listScrollRef} className="inner-scroll" style={{ maxHeight: 560 }}>
          {filteredEntries.length === 0 ? (
            <div style={{ padding: 14, color: 'var(--text-muted)' }}>No matching entries.</div>
          ) : (
            filteredEntries.map((entry) => {
              const isSelected = selectedEntry?.id === entry.id;
              return (
                <button
                  key={entry.uid}
                  type="button"
                  className={`entry-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => setSelectedId(entry.id)}
                >
                  <div className="entry-item-head">
                    <span>{entry.title}</span>
                    <span className="badge badge-mono">ord {entry.order}</span>
                  </div>
                  <div className="entry-item-sub">
                    <span className="mono">{entry.id}</span>
                    {entry.folderId && (
                      <span className="badge">{folderNameById.get(entry.folderId) ?? entry.folderId}</span>
                    )}
                    {entry.alwaysActive && <span className="badge badge-info">ALWAYS</span>}
                    {entry.toggle && <span className="badge badge-warn">tog:{entry.toggle}</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Provenance + Body/Emitted Comparison */}
      <div ref={detailScrollRef} style={{ minWidth: 0 }}>
        {!selectedEntry ? (
          <div className="section-card" style={{ color: 'var(--text-muted)' }}>
            Select an entry to inspect provenance and emitted content.
          </div>
        ) : (
          <>
            <div className="section-card">
              <h3 className="section-title">
                <span>Provenance — {selectedEntry.title}</span>
                <span className="badge badge-mono">
                  {selectedEntry.origin.file}:{selectedEntry.origin.startLine}-{selectedEntry.origin.endLine}
                </span>
              </h3>
              <div className="mono" style={{ color: 'var(--text-muted)', marginBottom: 8 }}>
                uid: {selectedEntry.uid}
              </div>
              <div className="inner-scroll" style={{ maxHeight: 300 }}>
                <table className="diag-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Resolved Value</th>
                      <th>Winning Layer &amp; Source</th>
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

            <div className="section-card">
              <h3 className="section-title">
                <span>Content Comparison (Original body vs Emitted)</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${viewMode === 'split' ? 'btn-primary' : ''}`}
                    onClick={() => setViewMode('split')}
                  >
                    Side-by-Side
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${viewMode === 'body' ? 'btn-primary' : ''}`}
                    onClick={() => setViewMode('body')}
                  >
                    Original (body)
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${viewMode === 'emitted' ? 'btn-primary' : ''}`}
                    onClick={() => setViewMode('emitted')}
                  >
                    Emitted
                  </button>
                </div>
              </h3>

              <div className={viewMode === 'split' ? 'code-split' : ''}>
                {(viewMode === 'split' || viewMode === 'body') && (
                  <div>
                    <div className="stat-label" style={{ marginBottom: 4 }}>
                      Original Body ({selectedEntry.origin.file})
                    </div>
                    <div className="code-box">
                      {bodyLinesText.length === 0 ? (
                        <div style={{ padding: 10, color: 'var(--text-muted)' }}>(empty)</div>
                      ) : (
                        bodyLinesText.map((line, i) => (
                          <div key={i} className="code-line">
                            <span className="line-num">{selectedEntry.bodyLines[i] ?? i + 1}</span>
                            <span>{line}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {(viewMode === 'split' || viewMode === 'emitted') && (
                  <div>
                    <div className="stat-label" style={{ marginBottom: 4 }}>
                      Emitted Content (highlighted = generated wrapper)
                    </div>
                    <div className="code-box">
                      {emittedLinesText.length === 0 ? (
                        <div style={{ padding: 10, color: 'var(--text-muted)' }}>(empty)</div>
                      ) : (
                        emittedLinesText.map((line, i) => {
                          const info = isGeneratedEmittedLine(selectedEntry.sourceMap, i + 1);
                          return (
                            <div
                              key={i}
                              className={`code-line ${info.generated ? 'generated' : ''}`}
                              title={
                                info.generated
                                  ? `Generated wrapper from: ${info.generatedBy}`
                                  : undefined
                              }
                            >
                              <span className="line-num">{i + 1}</span>
                              <span>{line}</span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
