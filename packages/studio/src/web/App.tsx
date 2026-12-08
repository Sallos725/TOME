import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AiPublicConfig } from '../server/types.js';
import { AiSettingsModal } from './components/AiSettingsModal.js';
import { AssetForge } from './components/AssetForge.js';
import { AssetsManager } from './components/AssetsManager.js';
import { BotExplorer, type ActiveSelection } from './components/BotExplorer.js';
import { CardOverviewEditor } from './components/CardOverviewEditor.js';
import { DocsSyncMatrix } from './components/DocsSyncMatrix.js';
import { EntryEditor } from './components/EntryEditor.js';
import { GitPanel } from './components/GitPanel.js';
import {
  IconAlert,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconLogo,
  IconPackage,
  IconPanelRight,
  IconRefresh,
  IconSettings,
  IconUpload,
} from './components/Icons.js';
import { LiveDock } from './components/LiveDock.js';
import { NewEntryModal } from './components/NewEntryModal.js';
import { ProblemsDrawer } from './components/ProblemsDrawer.js';
import { RegexFileEditor } from './components/RegexFileEditor.js';
import { RosterBoard } from './components/RosterBoard.js';
import { SettingsView } from './components/SettingsView.js';
import { SsotGovernanceHub } from './components/SsotGovernanceHub.js';
import { TextFileEditor } from './components/TextFileEditor.js';
import {
  WorkspaceSwitcherModal,
  type WorkspaceModalTab,
} from './components/WorkspaceSwitcherModal.js';
import { useScrollPreservation } from './hooks/useScrollPreservation.js';
import { useStudioState } from './hooks/useStudioState.js';
import { I18nContext, MESSAGES, type Locale, type MessageKey } from './i18n.js';
import { useStudioAppearance } from './theme.js';

function getInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem('tome-studio-locale');
    if (saved === 'ko' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'ko';
}

export function App() {
  const { theme, setTheme, fontScale, setFontScale } = useStudioAppearance();
  const [locale, setLocaleState] = useState<Locale>(getInitialLocale);
  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem('tome-studio-locale', next);
    } catch {
      // ignore
    }
  }, []);

  const t = useCallback((key: MessageKey) => MESSAGES[locale][key], [locale]);
  const i18nValue = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);

  const { state, wsStatus, building, refreshing, triggerRefresh, triggerBuild } =
    useStudioState();

  const [selection, setSelection] = useState<ActiveSelection>({ kind: 'overview' });
  const [showLiveDock, setShowLiveDock] = useState(true);
  const [showProblems, setShowProblems] = useState(false);
  const [showNewEntry, setShowNewEntry] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [showWorkspaces, setShowWorkspaces] = useState(false);
  const [workspaceModalTab, setWorkspaceModalTab] = useState<WorkspaceModalTab>('list');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [aiConfig, setAiConfig] = useState<AiPublicConfig | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    if (!showExportMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowExportMenu(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [showExportMenu]);

  useEffect(() => {
    void (async () => {
      const resp = await fetch('/api/ai/config', { cache: 'no-store' });
      if (resp.ok) setAiConfig((await resp.json()) as AiPublicConfig);
    })();
  }, []);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const centerScrollRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const el = centerScrollRef.current;
    if (!el) return;
    const onScroll = () => setShowBackToTop(el.scrollTop > 260);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const navKey =
    selection.kind === 'entry'
      ? `entry:${selection.uid}`
      : selection.kind === 'file'
        ? `file:${selection.path}`
        : selection.kind;

  useScrollPreservation([centerScrollRef], [state?.revision], navKey);

  const selectedEntry = useMemo(() => {
    if (selection.kind !== 'entry' || !state?.ir) return null;
    return state.ir.lorebook.entries.find((e) => e.uid === selection.uid) ?? null;
  }, [selection, state?.ir]);

  const activeFilePath =
    selection.kind === 'file'
      ? selection.path
      : selection.kind === 'entry' && selectedEntry
        ? selectedEntry.origin.file
        : undefined;

  const handleBuildClick = async () => {
    const out = await triggerBuild();
    if (out) {
      if (out.ok) {
        showToast(`${t('buildOk')} (${out.written?.length ?? 0} files)`);
      } else {
        showToast(out.error ?? t('buildFailed'), true);
        setShowProblems(true);
      }
    }
  };

  const defaultBudget = state?.budget[0];

  return (
    <I18nContext.Provider value={i18nValue}>
      <div className="ide-shell">
        {/* Global Top Header */}
        <header className="topbar">
          <div className="topbar-left">
            <div className="brand-mark">
              <span className="brand-glyph">
                <IconLogo size={14} />
              </span>
              <span>TOME</span>
            </div>
            <span className="topbar-slash">/</span>
            <button
              type="button"
              className="workspace-pill"
              onClick={() => {
                setWorkspaceModalTab('list');
                setShowWorkspaces(true);
              }}
              title={`${state?.targetDir ?? ''} — 클릭하여 프로젝트·Worktree 전환`}
            >
              <span className="workspace-name">
                {state?.ir?.card.name ?? t('loadingWorkspace')}
              </span>
              {state?.ir?.manifest.kind && (
                <span className="workspace-kind-tag">{state.ir.manifest.kind}</span>
              )}
              <IconChevronDown size={13} style={{ color: 'var(--text-subtle)' }} />
            </button>
          </div>

          <div className="topbar-right">
            <span
              className="live-indicator"
              title={`rev #${state?.revision ?? 0} · ${state?.targetDir ?? ''}`}
            >
              <span
                className={`live-dot ${
                  wsStatus === 'live' ? 'ok' : wsStatus === 'reconnecting' ? 'warn' : ''
                }`}
              />
              <span>
                {wsStatus === 'live'
                  ? t('wsLive')
                  : wsStatus === 'reconnecting'
                    ? t('wsReconnecting')
                    : t('wsConnecting')}
              </span>
              {state && <span className="mono" style={{ opacity: 0.7 }}>#{state.revision}</span>}
            </span>

            {state?.stale && <span className="badge badge-warn">{t('staleBadge')}</span>}

            <span className="topbar-sep" />

            {/* Explicit ON/OFF Live Preview Dock Toggle */}
            <button
              type="button"
              className="toggle-btn"
              aria-pressed={showLiveDock}
              onClick={() => setShowLiveDock((v) => !v)}
              title={t('livePreviewToggle')}
            >
              <IconPanelRight size={13} />
              <span>{showLiveDock ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              disabled={refreshing}
              onClick={() => void triggerRefresh()}
              title={t('refresh')}
              aria-label={t('refresh')}
            >
              <IconRefresh size={14} />
            </button>

            {/* Unified Settings View Button */}
            <button
              type="button"
              className={`btn btn-ghost btn-sm${selection.kind === 'settings' ? ' active' : ''}`}
              onClick={() =>
                setSelection(
                  selection.kind === 'settings'
                    ? { kind: 'overview' }
                    : { kind: 'settings', tab: 'appearance' },
                )
              }
            >
              <IconSettings size={14} />
              <span>{locale === 'ko' ? '설정' : 'Settings'}</span>
              {aiConfig?.hasCredentials && (
                <span className="live-dot ok" style={{ width: 6, height: 6 }} />
              )}
            </button>

            {/* Import Package (.charx / .module.charx / .risum / .json) */}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setWorkspaceModalTab('import');
                setShowWorkspaces(true);
              }}
              title={
                locale === 'ko'
                  ? '기존 .charx / .module.charx / .risum / V3 .json 파일 가져오기'
                  : 'Import existing .charx / .module.charx / .risum / V3 .json'
              }
            >
              <IconUpload size={14} />
              <span>{locale === 'ko' ? '가져오기' : 'Import'}</span>
            </button>

            {/* Unified Export & Build Dropdown */}
            <div className="dropdown-wrap" ref={exportMenuRef}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!state?.buildEnabled || building}
                aria-expanded={showExportMenu}
                aria-haspopup="menu"
                onClick={() => setShowExportMenu((v) => !v)}
                title={state?.buildEnabled ? t('buildTooltipOk') : t('buildTooltipDisabled')}
              >
                <IconDownload size={14} />
                <span>{building ? t('building') : locale === 'ko' ? '내보내기' : 'Export'}</span>
                <IconChevronDown size={13} />
              </button>

              {showExportMenu && state?.buildEnabled && (
                <div className="dropdown-menu" role="menu">
                  <div className="dropdown-section-label">
                    {locale === 'ko' ? 'RisuAI 패키지 다운로드' : 'Download RisuAI Package'}
                  </div>
                  <a
                    href="/api/export?format=charx"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => setShowExportMenu(false)}
                  >
                    <span className="dropdown-item-main">
                      <IconPackage size={14} style={{ color: 'var(--accent)' }} />
                      <span>Character Card</span>
                    </span>
                    <span className="dropdown-item-hint">.charx</span>
                  </a>
                  <a
                    href="/api/export?format=module-charx"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => setShowExportMenu(false)}
                  >
                    <span className="dropdown-item-main">
                      <IconPackage size={14} style={{ color: 'var(--info)' }} />
                      <span>RisuAI Module</span>
                    </span>
                    <span className="dropdown-item-hint">.module.charx</span>
                  </a>
                  <a
                    href="/api/export?format=risum"
                    className="dropdown-item"
                    role="menuitem"
                    onClick={() => setShowExportMenu(false)}
                  >
                    <span className="dropdown-item-main">
                      <IconPackage size={14} style={{ color: 'var(--text-muted)' }} />
                      <span>Legacy Module</span>
                    </span>
                    <span className="dropdown-item-hint">.risum</span>
                  </a>
                  <div className="dropdown-divider" />
                  <div className="dropdown-section-label">
                    {locale === 'ko' ? '로컬 빌드 출력' : 'Local Build Output'}
                  </div>
                  <button
                    type="button"
                    className="dropdown-item"
                    role="menuitem"
                    disabled={building}
                    onClick={() => {
                      setShowExportMenu(false);
                      void handleBuildClick();
                    }}
                  >
                    <span className="dropdown-item-main">
                      <IconDownload size={14} style={{ color: 'var(--ok)' }} />
                      <span>{locale === 'ko' ? 'dist/ 폴더에 JSON 빌드' : 'Build JSON to dist/'}</span>
                    </span>
                    <span className="dropdown-item-hint">dist/</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Stale Banner */}
        {state?.stale && (
          <div className="stale-banner" role="alert">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <IconAlert size={14} />
              <span>{t('staleBanner')}</span>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setShowProblems(true)}>
              {t('viewErrors')}
            </button>
          </div>
        )}

        {/* 3-Pane IDE Body */}
        <div className="ide-body">
          {state && (
            <BotExplorer
              state={state}
              selection={selection}
              onSelect={setSelection}
              onOpenNewEntry={() => setShowNewEntry(true)}
              onCreateGreeting={async () => {
                const nextNum = String(state.workspaceFiles.greetingFiles.length + 1).padStart(
                  2,
                  '0',
                );
                const filename = window.prompt(t('newGreetingPrompt'), `${nextNum}.md`);
                if (!filename || !filename.trim()) return;
                const resp = await fetch('/api/create/greeting', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ filename: filename.trim(), content: '' }),
                });
                const data = (await resp.json()) as { ok: boolean; path?: string; error?: string };
                if (!resp.ok || !data.ok) {
                  showToast(data.error ?? 'Failed', true);
                } else if (data.path) {
                  showToast(`${t('savedToast')} (${data.path})`);
                  setSelection({
                    kind: 'file',
                    path: data.path,
                    labelKey: 'secGreetings',
                    title: data.path.split('/').pop(),
                  });
                }
              }}
            />
          )}

          {/* Center Workbench */}
          <main className="center-pane">
            <div ref={centerScrollRef} className="center-scroll">
              {!state ? (
                <div className="card-box" style={{ color: 'var(--text-muted)' }}>
                  {t('loadingWorkspace')}
                </div>
              ) : selection.kind === 'overview' ? (
                <CardOverviewEditor
                  state={state}
                  onSaved={showToast}
                  onOpenAssets={() => setSelection({ kind: 'assets' })}
                />
              ) : selection.kind === 'assets' ? (
                <AssetsManager
                  state={state}
                  onToast={showToast}
                  onOpenForge={() => setSelection({ kind: 'forge' })}
                />
              ) : selection.kind === 'forge' ? (
                <AssetForge
                  state={state}
                  onToast={showToast}
                  onOpenAssets={() => setSelection({ kind: 'assets' })}
                />
              ) : selection.kind === 'settings' ? (
                <SettingsView
                  key={selection.tab ?? 'appearance'}
                  initialTab={selection.tab ?? 'appearance'}
                  targetDir={state.targetDir}
                  theme={theme}
                  onChangeTheme={setTheme}
                  fontScale={fontScale}
                  onChangeFontScale={setFontScale}
                  aiConfig={aiConfig}
                  onAiConfigUpdated={setAiConfig}
                  onToast={showToast}
                />
              ) : selection.kind === 'governance' ? (
                <SsotGovernanceHub
                  state={state}
                  onOpenDoc={(docPath, labelKey) =>
                    setSelection({
                      kind: 'file',
                      path: docPath,
                      labelKey,
                      title: docPath.split('/').pop(),
                    })
                  }
                  onToast={showToast}
                />
              ) : selection.kind === 'file' && selection.labelKey === 'itemRegex' ? (
                <RegexFileEditor
                  filePath={selection.path}
                  revision={state.revision}
                  onSaved={showToast}
                />
              ) : selection.kind === 'file' ? (
                <TextFileEditor
                  filePath={selection.path}
                  labelKey={selection.labelKey}
                  titleOverride={selection.title}
                  ir={state.ir}
                  revision={state.revision}
                  onSaved={showToast}
                />
              ) : selection.kind === 'entry' && selectedEntry ? (
                <EntryEditor
                  entry={selectedEntry}
                  toggles={state.ir?.toggles ?? []}
                  onSaved={showToast}
                  onDeleted={() => setSelection({ kind: 'overview' })}
                />
              ) : selection.kind === 'git' ? (
                <GitPanel revision={state.revision} onToast={showToast} />
              ) : selection.kind === 'roster' && state.ir ? (
                <RosterBoard
                  ir={state.ir}
                  onSelectEntry={(uid) => setSelection({ kind: 'entry', uid })}
                />
              ) : selection.kind === 'docs-sync' ? (
                <DocsSyncMatrix
                  state={state}
                  onSelectEntry={(uid) => setSelection({ kind: 'entry', uid })}
                  onOpenWorldDoc={(docPath) =>
                    setSelection({
                      kind: 'file',
                      path: docPath,
                      labelKey: 'itemWorldDoc',
                      title: docPath.split('/').pop(),
                    })
                  }
                />
              ) : (
                <div className="card-box" style={{ color: 'var(--text-muted)' }}>
                  {t('noFileConfigured')}
                </div>
              )}

              {showBackToTop && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm back-to-top"
                  onClick={() =>
                    centerScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
                  }
                >
                  ↑ {t('backToTop')}
                </button>
              )}
            </div>
          </main>

          {/* Right Live Preview, AI Chat, Changes Diff & Probe Dock */}
          {state && showLiveDock && (
            <LiveDock
              state={state}
              aiConfig={aiConfig}
              activeFilePath={activeFilePath}
              onSelectEntry={(uid) => setSelection({ kind: 'entry', uid })}
              onOpenAiSettings={() => setShowAiSettings(true)}
              onToast={showToast}
            />
          )}
        </div>

        {/* Collapsible Bottom Problems / Token Budget / Build Drawer */}
        {state && showProblems && (
          <ProblemsDrawer state={state} onClose={() => setShowProblems(false)} />
        )}

        {/* Bottom Status Bar */}
        <footer className="statusbar">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button
              type="button"
              className="statusbar-btn"
              onClick={() => setShowProblems((v) => !v)}
            >
              {showProblems ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
              <span>
                {t('problemsDrawer')}:{' '}
                <strong style={{ color: (state?.summary.error ?? 0) > 0 ? 'var(--err)' : 'inherit' }}>
                  {state?.summary.error ?? 0}
                </strong>{' '}
                {t('errorsShort')} ·{' '}
                <strong style={{ color: (state?.summary.warn ?? 0) > 0 ? 'var(--warn)' : 'inherit' }}>
                  {state?.summary.warn ?? 0}
                </strong>{' '}
                {t('warnsShort')} · {state?.summary.info ?? 0} {t('infosShort')}
              </span>
            </button>
            {defaultBudget && (
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-subtle)' }}>
                alwaysActive: {defaultBudget.approximate ? '~' : ''}
                {defaultBudget.totalTokens.toLocaleString()} tok ({defaultBudget.tokenizerName})
              </span>
            )}
          </div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-subtle)' }}>
            Git SSOT · Minimal-diff Write-back
          </div>
        </footer>

        {/* New Entry Modal */}
        {state && showNewEntry && (
          <NewEntryModal
            state={state}
            onClose={() => setShowNewEntry(false)}
            onCreated={showToast}
          />
        )}

        {/* AI API Settings Modal */}
        {showAiSettings && (
          <AiSettingsModal
            onClose={() => setShowAiSettings(false)}
            onUpdated={setAiConfig}
            onToast={showToast}
          />
        )}

        {/* Project / Workspace Switcher & Package Importer Modal */}
        {showWorkspaces && (
          <WorkspaceSwitcherModal
            initialTab={workspaceModalTab}
            onClose={() => setShowWorkspaces(false)}
            onSwitched={() => {
              setSelection({ kind: 'overview' });
              void triggerRefresh();
            }}
            onToast={showToast}
          />
        )}

        {/* Toast feedback */}
        {toast && (
          <div className={`toast ${toast.isError ? 'toast-err' : ''}`} role="status">
            {toast.text}
          </div>
        )}
      </div>
    </I18nContext.Provider>
  );
}
