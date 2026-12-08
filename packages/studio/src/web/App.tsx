import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AiPublicConfig } from '../server/types.js';
import { AiSettingsModal } from './components/AiSettingsModal.js';
import { BotExplorer, type ActiveSelection } from './components/BotExplorer.js';
import { CardOverviewEditor } from './components/CardOverviewEditor.js';
import { DocsSyncMatrix } from './components/DocsSyncMatrix.js';
import { EntryEditor } from './components/EntryEditor.js';
import { GitPanel } from './components/GitPanel.js';
import { LiveDock } from './components/LiveDock.js';
import { NewEntryModal } from './components/NewEntryModal.js';
import { ProblemsDrawer } from './components/ProblemsDrawer.js';
import { RegexFileEditor } from './components/RegexFileEditor.js';
import { RosterBoard } from './components/RosterBoard.js';
import { SettingsView } from './components/SettingsView.js';
import { SsotGovernanceHub } from './components/SsotGovernanceHub.js';
import { TextFileEditor } from './components/TextFileEditor.js';
import { WorkspaceSwitcherModal } from './components/WorkspaceSwitcherModal.js';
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
  const [aiConfig, setAiConfig] = useState<AiPublicConfig | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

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
            <span className="brand">{t('brand')}</span>
            <div className="workspace-meta">
              <span className="workspace-name">
                {state?.ir?.card.name ?? t('loadingWorkspace')}
              </span>
              <span className="workspace-path">{state?.targetDir ?? ''}</span>
            </div>
          </div>

          <div className="topbar-right">
            <span
              className={`badge ${
                wsStatus === 'live'
                  ? 'badge-ok'
                  : wsStatus === 'reconnecting'
                    ? 'badge-warn'
                    : 'badge-info'
              }`}
            >
              ● {wsStatus === 'live' ? t('wsLive') : wsStatus === 'reconnecting' ? t('wsReconnecting') : t('wsConnecting')}
            </span>

            {state && (
              <>
                <span className="badge badge-mono">rev #{state.revision}</span>
                {state.stale && <span className="badge badge-warn">{t('staleBadge')}</span>}
              </>
            )}

            {/* Project Switcher Button */}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowWorkspaces(true)}
            >
              {t('projectSwitchBtn')}
            </button>

            {/* Unified Settings View Button */}
            <button
              type="button"
              className={`btn btn-sm${selection.kind === 'settings' ? ' btn-primary' : ''}`}
              onClick={() =>
                setSelection(
                  selection.kind === 'settings'
                    ? { kind: 'overview' }
                    : { kind: 'settings', tab: 'appearance' },
                )
              }
            >
              {t('settingsBtn')}
              {aiConfig?.hasCredentials ? ' ●' : ''}
            </button>

            {/* Explicit ON/OFF Live Preview Dock Toggle */}
            <button
              type="button"
              className="toggle-btn"
              aria-pressed={showLiveDock}
              onClick={() => setShowLiveDock((v) => !v)}
            >
              {t('livePreviewToggle')}: {showLiveDock ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={refreshing}
              onClick={() => void triggerRefresh()}
            >
              {refreshing ? t('refreshing') : t('refresh')}
            </button>

            <a
              href={state?.buildEnabled ? '/api/export?format=auto' : undefined}
              className={`btn btn-sm${!state?.buildEnabled ? ' disabled' : ''}`}
              aria-disabled={!state?.buildEnabled}
              onClick={(e) => {
                if (!state?.buildEnabled) e.preventDefault();
              }}
              title={
                state?.buildEnabled
                  ? t('downloadCharxTooltip')
                  : t('buildTooltipDisabled')
              }
              style={{
                textDecoration: 'none',
                opacity: state?.buildEnabled ? 1 : 0.45,
                pointerEvents: state?.buildEnabled ? 'auto' : 'none',
              }}
            >
              {state?.ir?.manifest.kind === 'module'
                ? t('downloadModuleCharx')
                : t('downloadCharx')}
            </a>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!state?.buildEnabled || building}
              onClick={() => void handleBuildClick()}
              title={state?.buildEnabled ? t('buildTooltipOk') : t('buildTooltipDisabled')}
            >
              {building ? t('building') : t('exportBuild')}
            </button>
          </div>
        </header>

        {/* Stale Banner */}
        {state?.stale && (
          <div className="stale-banner" role="alert">
            <span>⚠ {t('staleBanner')}</span>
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
                <CardOverviewEditor state={state} onSaved={showToast} />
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
              className="btn btn-sm"
              onClick={() => setShowProblems((v) => !v)}
            >
              {showProblems ? '▾' : '▸'} {t('problemsDrawer')}: {state?.summary.error ?? 0}{' '}
              {t('errorsShort')} · {state?.summary.warn ?? 0} {t('warnsShort')} ·{' '}
              {state?.summary.info ?? 0} {t('infosShort')}
            </button>
            {defaultBudget && (
              <span className="badge badge-mono">
                {t('statEntries')} 상시: ~{defaultBudget.totalTokens} {t('approxTokens')}
              </span>
            )}
          </div>
          <div className="mono" style={{ color: 'var(--text-muted)' }}>
            Git/Markdown SSOT · Minimal-diff Write-back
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

        {/* Project / Workspace Switcher Modal */}
        {showWorkspaces && (
          <WorkspaceSwitcherModal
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
