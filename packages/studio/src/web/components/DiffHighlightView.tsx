import { useState } from 'react';
import type {
  DryRunValidationResult,
  FileDiffSummary,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';

interface DiffHighlightViewProps {
  diffs: FileDiffSummary[];
  dryRun?: DryRunValidationResult | null;
  selectable?: boolean;
  onApply?: (selectedPaths: string[]) => void;
  onDiscard?: () => void;
  applying?: boolean;
}

export function DiffHighlightView({
  diffs,
  dryRun,
  selectable = false,
  onApply,
  onDiscard,
  applying = false,
}: DiffHighlightViewProps) {
  const { t } = useI18n();
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(
    () => new Set(diffs.map((d) => d.path)),
  );

  const allSelected = selectedPaths.size === diffs.length && diffs.length > 0;
  const toggleAll = () => {
    setSelectedPaths(allSelected ? new Set() : new Set(diffs.map((d) => d.path)));
  };
  const togglePath = (p: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  };

  return (
    <div>
      {dryRun && (
        <div
          style={{
            padding: '6px 9px',
            borderRadius: 6,
            marginBottom: 8,
            fontSize: 12,
            border: `1px solid ${dryRun.ok ? 'rgba(34,197,94,0.45)' : 'rgba(239,68,68,0.55)'}`,
            background: dryRun.ok ? 'rgba(34,197,94,0.12)' : 'rgba(239,68,68,0.14)',
            color: dryRun.ok ? '#bbf7d0' : '#fecaca',
          }}
        >
          <div>
            {dryRun.ok ? '✓ ' : '⚠ '}
            {dryRun.ok ? t('aiDryRunPass') : t('aiDryRunFail')} ({dryRun.summary.error}E ·{' '}
            {dryRun.summary.warn}W)
          </div>
          {!dryRun.ok && dryRun.diagnostics.length > 0 && (
            <ul className="mono" style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: 11 }}>
              {dryRun.diagnostics
                .filter((d) => d.severity === 'error')
                .slice(0, 5)
                .map((d, idx) => (
                  <li key={idx}>
                    {d.file}:{d.line} [{d.code}] {d.message}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {selectable && diffs.length > 1 && (
        <div style={{ marginBottom: 6 }}>
          <label className="checkbox-label" style={{ fontWeight: 700 }}>
            <input type="checkbox" checked={allSelected} onChange={toggleAll} />
            {t('selectAll')} ({selectedPaths.size}/{diffs.length})
          </label>
        </div>
      )}

      {diffs.map((diff) => {
        const displayLines = diff.hunkLines.length > 0 ? diff.hunkLines : diff.lines.slice(0, 40);
        return (
          <div key={diff.path} className="diff-card">
            <div className="diff-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {selectable && (
                  <input
                    type="checkbox"
                    checked={selectedPaths.has(diff.path)}
                    onChange={() => togglePath(diff.path)}
                  />
                )}
                <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {diff.path}
                </span>
                {diff.isNewFile && <span className="badge badge-info">{t('newFileBadge')}</span>}
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <span className="badge badge-ok badge-mono">+{diff.addedCount}</span>
                <span className="badge badge-err badge-mono">-{diff.removedCount}</span>
              </div>
            </div>

            <div className="diff-body">
              {displayLines.length === 0 ? (
                <div style={{ padding: 8, color: 'var(--text-muted)' }}>(변경 없음)</div>
              ) : (
                displayLines.map((line, i) => (
                  <div key={i} className={`diff-line diff-line-${line.kind}`}>
                    <span className="diff-num">{line.oldLine ?? ''}</span>
                    <span className="diff-num">{line.newLine ?? ''}</span>
                    <span className="diff-sigil">
                      {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '}
                    </span>
                    <span>{line.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}

      {selectable && onApply && onDiscard && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
          <button type="button" className="btn btn-sm" disabled={applying} onClick={onDiscard}>
            {t('aiDiscardProposal')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={applying || selectedPaths.size === 0}
            onClick={() => onApply([...selectedPaths])}
          >
            {applying ? t('saving') : t('aiApplySelected')}
          </button>
        </div>
      )}
    </div>
  );
}
