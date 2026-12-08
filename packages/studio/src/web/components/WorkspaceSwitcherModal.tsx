import { useCallback, useEffect, useState } from 'react';
import type { GitWorktreeInfo } from '../../server/git-service.js';
import type { WorkspaceListItem } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { IconFolderOpen, IconGitBranch, IconSparkles } from './Icons.js';

interface WorkspaceSwitcherModalProps {
  onClose: () => void;
  onSwitched: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function WorkspaceSwitcherModal({
  onClose,
  onSwitched,
  onToast,
}: WorkspaceSwitcherModalProps) {
  const { t } = useI18n();
  const [workspaces, setWorkspaces] = useState<WorkspaceListItem[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [addPath, setAddPath] = useState('');
  const [initDir, setInitDir] = useState('');
  const [initId, setInitId] = useState('');
  const [initName, setInitName] = useState('');
  const [initGit, setInitGit] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    const [wsResp, wtResp] = await Promise.all([
      fetch('/api/workspaces', { cache: 'no-store' }),
      fetch('/api/git/worktrees', { cache: 'no-store' }),
    ]);
    if (wsResp.ok) {
      const data = (await wsResp.json()) as { workspaces: WorkspaceListItem[] };
      setWorkspaces(data.workspaces ?? []);
    }
    if (wtResp.ok) {
      const wtData = (await wtResp.json()) as { worktrees?: GitWorktreeInfo[] };
      setWorktrees(wtData.worktrees ?? []);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const handleSwitch = async (targetPath: string) => {
    setBusy(true);
    try {
      const resp = await fetch('/api/workspaces/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Switch failed', true);
      } else {
        onToast(`${t('wsSwitchedToast')}: ${targetPath}`);
        onSwitched();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addPath.trim() || busy) return;
    setBusy(true);
    try {
      const resp = await fetch('/api/workspaces/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: addPath.trim() }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        workspaces?: WorkspaceListItem[];
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Failed to register directory', true);
      } else {
        setAddPath('');
        if (data.workspaces) setWorkspaces(data.workspaces);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleInit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initDir.trim() || !initId.trim() || !initName.trim() || busy) return;
    setBusy(true);
    try {
      const resp = await fetch('/api/workspaces/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          directory: initDir.trim(),
          id: initId.trim(),
          name: initName.trim(),
          initGit,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Init failed', true);
      } else {
        onToast(`${t('wsSwitchedToast')}: ${initName.trim()}`);
        onSwitched();
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (targetPath: string) => {
    const resp = await fetch('/api/workspaces/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetPath }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { workspaces?: WorkspaceListItem[] };
      if (data.workspaces) setWorkspaces(data.workspaces);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card" style={{ maxWidth: 680 }}>
        <div className="card-header">
          <h3 className="card-title">
            <IconFolderOpen size={16} style={{ color: 'var(--accent)' }} />
            <span>{t('wsModalTitle')}</span>
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        {/* Auto-detected Git Worktrees (Orca / multi-worktree) */}
        {worktrees.length > 1 && (
          <div
            style={{
              marginBottom: 12,
              padding: 10,
              borderRadius: 7,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 6,
              }}
            >
              <IconGitBranch size={13} style={{ color: 'var(--info)' }} />
              <span>Git Worktrees ({worktrees.length})</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {worktrees.map((wt) => (
                <div
                  key={wt.path}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <span className="badge badge-info badge-mono">{wt.branch}</span>{' '}
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {wt.head} · {wt.path}
                    </span>
                  </div>
                  {wt.isCurrent ? (
                    <span className="badge badge-ok">{t('wsCurrentBadge')}</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => void handleSwitch(wt.path)}
                    >
                      {t('wsOpenBtn')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Registered Workspaces List */}
        <div className="inner-scroll" style={{ maxHeight: 220, marginBottom: 14 }}>
          {workspaces.map((ws) => (
            <div
              key={ws.path}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                borderBottom: '1px solid var(--border)',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{ws.name}</strong>
                  {ws.isCurrent && <span className="badge badge-ok">{t('wsCurrentBadge')}</span>}
                  {ws.hasManifest ? (
                    <span className="badge badge-info badge-mono">bot.yaml</span>
                  ) : (
                    <span className="badge badge-warn">
                      {ws.exists ? 'no bot.yaml' : 'missing'}
                    </span>
                  )}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {ws.path}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                {!ws.isCurrent && (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || !ws.exists}
                      onClick={() => void handleSwitch(ws.path)}
                    >
                      {t('wsOpenBtn')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void handleRemove(ws.path)}
                    >
                      {t('wsRemoveBtn')}
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Register Existing Path */}
        <form onSubmit={(e) => void handleRegister(e)} className="card-box" style={{ padding: 12 }}>
          <div className="field-label" style={{ marginBottom: 6 }}>
            {t('wsAddExistingTitle')}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              className="input mono"
              style={{ flex: 1 }}
              placeholder={t('wsAddPathPlaceholder')}
              value={addPath}
              onChange={(e) => setAddPath(e.target.value)}
            />
            <button type="submit" className="btn btn-sm" disabled={busy || !addPath.trim()}>
              {t('wsRegisterBtn')}
            </button>
          </div>
        </form>

        {/* Init New Starter Bot Workspace */}
        <form
          onSubmit={(e) => void handleInit(e)}
          className="card-box"
          style={{ padding: 12, marginBottom: 0 }}
        >
          <div className="field-label" style={{ marginBottom: 8, justifyContent: 'flex-start' }}>
            <IconSparkles size={13} style={{ color: 'var(--accent)' }} />
            <span>{t('wsInitTitle')}</span>
          </div>
          <div className="field-group" style={{ marginBottom: 8 }}>
            <input
              type="text"
              className="input mono"
              placeholder={t('wsInitDirPlaceholder')}
              value={initDir}
              onChange={(e) => setInitDir(e.target.value)}
              required
            />
          </div>
          <div className="form-grid" style={{ marginBottom: 8 }}>
            <input
              type="text"
              className="input mono"
              placeholder={t('wsInitIdPlaceholder')}
              value={initId}
              onChange={(e) => setInitId(e.target.value)}
              required
            />
            <input
              type="text"
              className="input"
              placeholder={t('wsInitNamePlaceholder')}
              value={initName}
              onChange={(e) => setInitName(e.target.value)}
              required
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <button
              type="button"
              className="toggle-btn"
              aria-pressed={initGit}
              onClick={() => setInitGit((v) => !v)}
            >
              {t('wsInitGitToggle')}: {initGit ? 'ON' : 'OFF'}
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {t('wsInitBtn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
