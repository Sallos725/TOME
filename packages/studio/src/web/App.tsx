import { useEffect, useRef, useState } from 'react';
import { EntriesTab } from './components/EntriesTab.js';
import { HealthTab } from './components/HealthTab.js';
import { LiveLabTab } from './components/LiveLabTab.js';
import { useStudioState } from './hooks/useStudioState.js';

type TabId = 'health' | 'entries' | 'livelab';

export function App() {
  const { state, wsStatus, building, refreshing, triggerRefresh, triggerBuild } =
    useStudioState();
  const [activeTab, setActiveTab] = useState<TabId>('health');
  const [showBackToTop, setShowBackToTop] = useState(false);
  const mainViewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = mainViewportRef.current;
    if (!el) return;
    const onScroll = () => {
      setShowBackToTop(el.scrollTop > 220);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToTop = () => {
    mainViewportRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="studio-shell">
      {/* Global Header */}
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand">TOME STUDIO</span>
          <div className="workspace-meta">
            <span className="workspace-name">
              {state?.ir?.card.name ?? 'Loading workspace...'}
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
            WS: {wsStatus.toUpperCase()}
          </span>
          {state && (
            <>
              <span className="badge badge-mono">rev #{state.revision}</span>
              <span
                className={`badge ${
                  state.summary.error > 0
                    ? 'badge-err'
                    : state.summary.warn > 0
                      ? 'badge-warn'
                      : 'badge-ok'
                }`}
              >
                {state.summary.error}E · {state.summary.warn}W · {state.summary.info}I
              </span>
              {state.stale && <span className="badge badge-warn">STALE PREVIEW</span>}
            </>
          )}

          <button
            type="button"
            className="btn btn-sm"
            disabled={refreshing}
            onClick={() => void triggerRefresh()}
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!state?.buildEnabled || building}
            onClick={() => void triggerBuild()}
            title={
              state?.buildEnabled
                ? 'Revalidate current workspace and publish artifacts'
                : 'Fix validation errors to enable Build'
            }
          >
            {building ? 'Building...' : 'Build'}
          </button>
        </div>
      </header>

      {/* Stale preview warning banner */}
      {state?.stale && (
        <div className="stale-banner" role="alert">
          <span>
            Current workspace has validation errors. Showing last valid preview (stale). Build is
            disabled until all errors are fixed.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setActiveTab('health')}
          >
            View Errors
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav className="tabbar" aria-label="Studio views">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'health' ? 'active' : ''}`}
          onClick={() => setActiveTab('health')}
        >
          Health &amp; Build
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'entries' ? 'active' : ''}`}
          onClick={() => setActiveTab('entries')}
        >
          Entries &amp; Provenance
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'livelab' ? 'active' : ''}`}
          onClick={() => setActiveTab('livelab')}
        >
          Live Lab
        </button>
      </nav>

      {/* Main Scrollable Viewport */}
      <main ref={mainViewportRef} className="main-viewport">
        {!state ? (
          <div className="section-card" style={{ color: 'var(--text-muted)' }}>
            Connecting to TOME Studio server...
          </div>
        ) : activeTab === 'health' ? (
          <HealthTab
            state={state}
            outerScrollRef={mainViewportRef}
            building={building}
            onBuild={() => void triggerBuild()}
          />
        ) : activeTab === 'entries' ? (
          <EntriesTab state={state} outerScrollRef={mainViewportRef} />
        ) : (
          <LiveLabTab state={state} outerScrollRef={mainViewportRef} />
        )}

        {showBackToTop && (
          <button
            type="button"
            className="btn btn-primary back-to-top"
            onClick={scrollToTop}
            aria-label="Back to top"
          >
            ↑ Top
          </button>
        )}
      </main>
    </div>
  );
}
