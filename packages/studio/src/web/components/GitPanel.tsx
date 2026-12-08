import { useCallback, useEffect, useState } from 'react';
import type {
  GitCommitDetail,
  GitCommitSummary,
  GitStatusResponse,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { IconGitBranch } from './Icons.js';
import { DiffHighlightView } from './DiffHighlightView.js';

interface GitPanelProps {
  revision: number;
  onToast: (msg: string, isError?: boolean) => void;
}

export function GitPanel({ revision, onToast }: GitPanelProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'working' | 'history'>('working');
  const [status, setStatus] = useState<GitStatusResponse | null>(null);
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<GitCommitDetail | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(() => new Set());
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadGit = useCallback(async () => {
    setLoading(true);
    try {
      const [stResp, logResp] = await Promise.all([
        fetch('/api/git/status', { cache: 'no-store' }),
        fetch('/api/git/log?limit=30', { cache: 'no-store' }),
      ]);
      if (stResp.ok) {
        const st = (await stResp.json()) as GitStatusResponse;
        setStatus(st);
        setSelectedFiles(new Set(st.changedFiles.map((f) => f.path)));
      }
      if (logResp.ok) {
        const lg = (await logResp.json()) as { commits: GitCommitSummary[] };
        setCommits(lg.commits ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGit();
  }, [loadGit, revision]);

  const loadCommitDetail = async (hash: string) => {
    setSelectedCommitHash(hash);
    const resp = await fetch(`/api/git/commit?hash=${encodeURIComponent(hash)}`, {
      cache: 'no-store',
    });
    if (resp.ok) {
      setCommitDetail((await resp.json()) as GitCommitDetail);
    }
  };

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitMsg.trim() || selectedFiles.size === 0 || committing) return;
    setCommitting(true);
    try {
      const resp = await fetch('/api/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: [...selectedFiles],
          message: commitMsg.trim(),
        }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        commit?: { shortHash: string };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Commit failed', true);
      } else {
        setCommitMsg('');
        onToast(`${t('gitCommittedToast')} (${data.commit?.shortHash ?? ''})`);
        await loadGit();
      }
    } finally {
      setCommitting(false);
    }
  };

  if (loading && !status) {
    return <div className="card-box">...</div>;
  }

  if (status && !status.isGitRepo) {
    return (
      <div className="card-box">
        <h2 className="card-title" style={{ marginBottom: 8 }}>
          <IconGitBranch size={16} style={{ color: 'var(--accent)' }} />
          <span>{t('gitTitle')}</span>
        </h2>
        <div style={{ color: 'var(--text-muted)' }}>{t('gitNotRepo')}</div>
      </div>
    );
  }

  const changedFiles = status?.changedFiles ?? [];
  const allChecked = changedFiles.length > 0 && selectedFiles.size === changedFiles.length;

  return (
    <div>
      <div className="card-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h2 className="card-title">
            <IconGitBranch size={16} style={{ color: 'var(--accent)' }} />
            <span>{t('gitTitle')}</span>
          </h2>
          {status?.branch && <span className="badge badge-info badge-mono">{status.branch}</span>}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${subTab === 'working' ? 'btn-primary' : ''}`}
            onClick={() => setSubTab('working')}
          >
            {t('gitTabWorking')} ({changedFiles.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${subTab === 'history' ? 'btn-primary' : ''}`}
            onClick={() => setSubTab('history')}
          >
            {t('gitTabHistory')} ({commits.length})
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void loadGit()}>
            {t('refresh')}
          </button>
        </div>
      </div>

      {subTab === 'working' && (
        <div>
          {changedFiles.length === 0 ? (
            <div className="card-box" style={{ color: 'var(--text-muted)' }}>
              ✓ {t('gitCleanTree')}
            </div>
          ) : (
            <>
              <form className="card-box" onSubmit={(e) => void handleCommit(e)}>
                <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="input"
                    style={{ flex: 1, minWidth: 240 }}
                    placeholder={t('gitCommitPlaceholder')}
                    value={commitMsg}
                    onChange={(e) => setCommitMsg(e.target.value)}
                    required
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={committing || selectedFiles.size === 0 || !commitMsg.trim()}
                  >
                    {committing ? t('gitCommitting') : `${t('gitCommitBtn')} (${selectedFiles.size})`}
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <label className="checkbox-label" style={{ fontWeight: 700 }}>
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={() =>
                        setSelectedFiles(
                          allChecked ? new Set() : new Set(changedFiles.map((f) => f.path)),
                        )
                      }
                    />
                    {t('selectAll')}
                  </label>
                  {changedFiles.map((cf) => (
                    <label key={cf.path} className="checkbox-label mono">
                      <input
                        type="checkbox"
                        checked={selectedFiles.has(cf.path)}
                        onChange={() =>
                          setSelectedFiles((prev) => {
                            const next = new Set(prev);
                            if (next.has(cf.path)) next.delete(cf.path);
                            else next.add(cf.path);
                            return next;
                          })
                        }
                      />
                      <span className="badge badge-warn">{cf.status}</span>
                      {cf.path}
                    </label>
                  ))}
                </div>
              </form>

              <DiffHighlightView diffs={changedFiles.map((cf) => cf.diff)} />
            </>
          )}
        </div>
      )}

      {subTab === 'history' && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '320px 1fr',
            gap: 12,
            alignItems: 'start',
          }}
        >
          <div className="card-box" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="inner-scroll" style={{ maxHeight: 520, border: 'none' }}>
              {commits.map((c) => (
                <button
                  key={c.hash}
                  type="button"
                  className={`nav-item ${selectedCommitHash === c.hash ? 'active' : ''}`}
                  style={{
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    gap: 3,
                    borderBottom: '1px solid var(--border)',
                    padding: '8px 10px',
                  }}
                  onClick={() => void loadCommitDetail(c.hash)}
                >
                  <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span className="badge badge-info badge-mono">{c.shortHash}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {c.date.slice(0, 10)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>{c.subject}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{c.author}</div>
                </button>
              ))}
            </div>
          </div>

          <div style={{ minWidth: 0 }}>
            {!commitDetail ? (
              <div className="card-box" style={{ color: 'var(--text-muted)' }}>
                {t('gitSelectCommitHint')}
              </div>
            ) : (
              <div>
                <div className="card-box">
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                    <span className="badge badge-info badge-mono">{commitDetail.shortHash}</span>
                    <strong>{commitDetail.subject}</strong>
                  </div>
                  <div className="mono" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                    {commitDetail.author} · {commitDetail.date} · {commitDetail.files.length} file(s)
                  </div>
                </div>
                <DiffHighlightView diffs={commitDetail.files.map((f) => f.diff)} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
