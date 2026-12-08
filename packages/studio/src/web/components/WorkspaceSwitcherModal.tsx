import { useCallback, useEffect, useRef, useState } from 'react';
import type { GitWorktreeInfo } from '../../server/git-service.js';
import type { WorkspaceListItem } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import {
  IconFolderOpen,
  IconGitBranch,
  IconPackage,
  IconSparkles,
  IconUpload,
} from './Icons.js';

export type WorkspaceModalTab = 'list' | 'import' | 'new';

interface WorkspaceSwitcherModalProps {
  initialTab?: WorkspaceModalTab;
  onClose: () => void;
  onSwitched: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function WorkspaceSwitcherModal({
  initialTab = 'list',
  onClose,
  onSwitched,
  onToast,
}: WorkspaceSwitcherModalProps) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<WorkspaceModalTab>(initialTab);
  const [workspaces, setWorkspaces] = useState<WorkspaceListItem[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [defaultImportBaseDir, setDefaultImportBaseDir] = useState('');
  const [addPath, setAddPath] = useState('');
  const [initDir, setInitDir] = useState('');
  const [initId, setInitId] = useState('');
  const [initName, setInitName] = useState('');
  const [initGit, setInitGit] = useState(true);

  // Package import state (.charx / .module.charx / .risum / V3 .json)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importDir, setImportDir] = useState('');
  const [importId, setImportId] = useState('');
  const [importInitGit, setImportInitGit] = useState(true);
  const [importForce, setImportForce] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    const [wsResp, wtResp] = await Promise.all([
      fetch('/api/workspaces', { cache: 'no-store' }),
      fetch('/api/git/worktrees', { cache: 'no-store' }),
    ]);
    if (wsResp.ok) {
      const data = (await wsResp.json()) as {
        workspaces: WorkspaceListItem[];
        defaultImportBaseDir?: string;
      };
      setWorkspaces(data.workspaces ?? []);
      if (data.defaultImportBaseDir) setDefaultImportBaseDir(data.defaultImportBaseDir);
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

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile || busy) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        filename: importFile.name,
        initGit: importInitGit ? '1' : '0',
        force: importForce ? '1' : '0',
      });
      if (importDir.trim()) params.set('directory', importDir.trim());
      if (importId.trim()) params.set('id', importId.trim());

      const buf = await importFile.arrayBuffer();
      const resp = await fetch(`/api/workspaces/import?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
      });
      const data = (await resp.json()) as {
        ok: boolean;
        imported?: {
          name: string;
          path: string;
          kind: string;
          summary: { entries: number; greetings: number; assets: number };
        };
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.imported) {
        onToast(data.error ?? 'Import failed', true);
      } else {
        const s = data.imported.summary;
        onToast(
          locale === 'ko'
            ? `"${data.imported.name}" 가져오기 완료 (로어북 ${s.entries} · 퍼메 ${s.greetings} · 에셋 ${s.assets})`
            : `Imported "${data.imported.name}" (${s.entries} entries, ${s.greetings} greetings, ${s.assets} assets)`,
        );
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

  const pickFile = (file: File | null) => {
    if (!file) return;
    setImportFile(file);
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

        {/* 3-Tab Segmented Switcher */}
        <div className="seg-tabs" role="tablist" style={{ marginBottom: 14 }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'list'}
            className={`seg-tab${tab === 'list' ? ' active' : ''}`}
            onClick={() => setTab('list')}
          >
            <IconFolderOpen size={13} />
            <span>{locale === 'ko' ? `프로젝트 (${workspaces.length})` : `Projects (${workspaces.length})`}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'import'}
            className={`seg-tab${tab === 'import' ? ' active' : ''}`}
            onClick={() => setTab('import')}
          >
            <IconUpload size={13} />
            <span>{locale === 'ko' ? '패키지 가져오기 (.charx)' : 'Import Package (.charx)'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'new'}
            className={`seg-tab${tab === 'new' ? ' active' : ''}`}
            onClick={() => setTab('new')}
          >
            <IconSparkles size={13} />
            <span>{locale === 'ko' ? '새 봇 만들기' : 'New Starter Bot'}</span>
          </button>
        </div>

        {/* Tab 1: Registered Projects & Worktrees */}
        {tab === 'list' && (
          <>
            {worktrees.length > 1 && (
              <div
                style={{
                  marginBottom: 12,
                  padding: 10,
                  borderRadius: 8,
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

            <div className="inner-scroll" style={{ maxHeight: 260, marginBottom: 14 }}>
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

            <form
              onSubmit={(e) => void handleRegister(e)}
              className="card-box"
              style={{ padding: 12, marginBottom: 0 }}
            >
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
          </>
        )}

        {/* Tab 2: Import Existing .charx / .module.charx / .risum / V3 .json */}
        {tab === 'import' && (
          <form onSubmit={(e) => void handleImportSubmit(e)}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".charx,.risum,.json,application/json,application/zip"
              style={{ display: 'none' }}
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            />

            <div
              className={`dropzone${dragOver ? ' dragover' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                pickFile(dropped);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <IconPackage size={28} style={{ color: 'var(--accent)' }} />
              {importFile ? (
                <>
                  <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--text-strong)' }}>
                    {importFile.name}
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--ok)' }}>
                    {formatBytes(importFile.size)} ·{' '}
                    {locale === 'ko' ? '클릭하여 다른 파일 선택' : 'Click to choose another file'}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-strong)' }}>
                    {locale === 'ko'
                      ? '.charx · .module.charx · .risum · V3 .json 파일을 끌어다 놓거나 클릭하세요'
                      : 'Drop or click to select a .charx, .module.charx, .risum, or V3 .json file'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {locale === 'ko'
                      ? '로어북·퍼메·정규식·CSS·에셋을 Git-native 마크다운 + bot.yaml 폴더로 자동 분해합니다'
                      : 'Unpacks lorebook, greetings, regex, CSS, and assets into a Git-native TOME workspace'}
                  </div>
                </>
              )}
            </div>

            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="field-group">
                <label className="field-label">
                  {locale === 'ko' ? '저장할 폴더 경로 (비워두면 자동 생성)' : 'Destination folder (optional)'}
                </label>
                <input
                  type="text"
                  className="input mono"
                  placeholder={
                    defaultImportBaseDir
                      ? `${defaultImportBaseDir}/<bot-id>`
                      : '~/.tome/workspaces/<bot-id>'
                  }
                  value={importDir}
                  onChange={(e) => setImportDir(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">
                  {locale === 'ko' ? '프로젝트 ID (선택)' : 'Project ID (optional)'}
                </label>
                <input
                  type="text"
                  className="input mono"
                  placeholder={locale === 'ko' ? '자동 추출 (영문/숫자/하이픈)' : 'Auto-derived slug'}
                  value={importId}
                  onChange={(e) => setImportId(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                marginTop: 12,
              }}
            >
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={importInitGit}
                  onClick={() => setImportInitGit((v) => !v)}
                >
                  {t('wsInitGitToggle')}: {importInitGit ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={importForce}
                  onClick={() => setImportForce((v) => !v)}
                >
                  {locale === 'ko' ? '덮어쓰기' : 'Overwrite'}: {importForce ? 'ON' : 'OFF'}
                </button>
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || !importFile}
              >
                <IconUpload size={14} />
                <span>
                  {busy
                    ? locale === 'ko'
                      ? '가져오는 중...'
                      : 'Importing...'
                    : locale === 'ko'
                      ? '가져오기 및 프로젝트 열기'
                      : 'Import & Open Project'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Tab 3: Init New Starter Bot Workspace */}
        {tab === 'new' && (
          <form
            onSubmit={(e) => void handleInit(e)}
            className="card-box"
            style={{ padding: 14, marginBottom: 0 }}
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
        )}
      </div>
    </div>
  );
}
