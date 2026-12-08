import { useState } from 'react';
import type { AiContextBundleResponse, StudioWorkspaceState } from '../../server/types.js';
import { useI18n } from '../i18n.js';
import {
  IconBot,
  IconCompass,
  IconCopy,
  IconFileText,
  IconGlobe,
  IconPuzzle,
  IconScale,
  IconSparkles,
} from './Icons.js';

interface SsotGovernanceHubProps {
  state: StudioWorkspaceState;
  onOpenDoc: (
    path: string,
    labelKey: 'itemAgentsGuide' | 'itemSkillDoc' | 'itemAdr' | 'itemWorldDoc' | 'itemOtherDoc',
  ) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function SsotGovernanceHub({
  state,
  onOpenDoc,
  onToast,
}: SsotGovernanceHubProps) {
  const { t } = useI18n();
  const docs = state.workspaceFiles.docs;

  const [showAdrForm, setShowAdrForm] = useState(false);
  const [adrTitle, setAdrTitle] = useState('');
  const [adrContext, setAdrContext] = useState('');
  const [adrDecision, setAdrDecision] = useState('');
  const [creatingAdr, setCreatingAdr] = useState(false);
  const [creatingAgents, setCreatingAgents] = useState(false);
  const [creatingSkills, setCreatingSkills] = useState(false);

  const [aiBundle, setAiBundle] = useState<AiContextBundleResponse | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(false);

  const handleCreateAgents = async () => {
    if (creatingAgents) return;
    setCreatingAgents(true);
    try {
      const resp = await fetch('/api/create/agents-guide', { method: 'POST' });
      const data = (await resp.json()) as { ok: boolean; path?: string; error?: string };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Failed', true);
      } else if (data.path) {
        onToast(`${t('savedToast')} (${data.path})`);
        onOpenDoc(data.path, 'itemAgentsGuide');
      }
    } finally {
      setCreatingAgents(false);
    }
  };

  const handleCreateAdr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adrTitle.trim() || creatingAdr) return;
    setCreatingAdr(true);
    try {
      const resp = await fetch('/api/create/adr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: adrTitle.trim(),
          context: adrContext.trim() || undefined,
          decision: adrDecision.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        path?: string;
        id?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Failed', true);
      } else if (data.path) {
        onToast(`ADR-${data.id} 생성 완료 (${data.path})`);
        setAdrTitle('');
        setAdrContext('');
        setAdrDecision('');
        setShowAdrForm(false);
        onOpenDoc(data.path, 'itemAdr');
      }
    } finally {
      setCreatingAdr(false);
    }
  };

  const handleBuildBundle = async () => {
    setLoadingBundle(true);
    try {
      const resp = await fetch('/api/ai-context', { cache: 'no-store' });
      if (resp.ok) {
        setAiBundle((await resp.json()) as AiContextBundleResponse);
      }
    } finally {
      setLoadingBundle(false);
    }
  };

  const handleCopyBundle = async () => {
    if (!aiBundle) return;
    try {
      await navigator.clipboard.writeText(aiBundle.markdown);
      onToast(t('copiedToast'));
    } catch {
      onToast('Clipboard unavailable in this browser context', true);
    }
  };

  const hasAgentsMd = docs.agentGuides.includes('AGENTS.md');
  const hasSkillsMd = docs.skillDocs.includes('skills.md');

  const handleCreateSkills = async () => {
    if (creatingSkills) return;
    setCreatingSkills(true);
    try {
      const resp = await fetch('/api/create/skills-doc', { method: 'POST' });
      const data = (await resp.json()) as { ok: boolean; path?: string; error?: string };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Failed', true);
      } else if (data.path) {
        onToast(`${t('savedToast')} (${data.path})`);
        onOpenDoc(data.path, 'itemSkillDoc');
      }
    } finally {
      setCreatingSkills(false);
    }
  };

  return (
    <div>
      <div className="card-header">
        <h2 className="card-title">
          <IconCompass size={16} style={{ color: 'var(--accent)' }} />
          <span>{t('govHubTitle')}</span>
        </h2>
      </div>

      {/* 1. AGENTS.md / AI Instructions */}
      <div className="card-box">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 className="card-title" style={{ fontSize: 14 }}>
            <IconBot size={15} style={{ color: 'var(--accent)' }} />
            <span>{t('govAgentsSection')}</span>
          </h3>
          {!hasAgentsMd && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={creatingAgents}
              onClick={() => void handleCreateAgents()}
            >
              {t('createAgentsBtn')}
            </button>
          )}
        </div>

        {docs.agentGuides.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>{t('govNoAgents')}</div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {docs.agentGuides.map((g) => (
              <button
                key={g}
                type="button"
                className="btn"
                onClick={() => onOpenDoc(g, 'itemAgentsGuide')}
              >
                <IconFileText size={14} style={{ color: 'var(--accent)' }} />
                <span>{g}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 1.5 Skills Docs (skills.md / .agents/skills/) */}
      <div className="card-box">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 className="card-title" style={{ fontSize: 14 }}>
            <IconPuzzle size={15} style={{ color: 'var(--accent)' }} />
            <span>
              {t('govSkillsSection')} ({docs.skillDocs.length})
            </span>
          </h3>
          {!hasSkillsMd && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={creatingSkills}
              onClick={() => void handleCreateSkills()}
            >
              {t('createSkillsBtn')}
            </button>
          )}
        </div>

        {docs.skillDocs.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>{t('govNoSkills')}</div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {docs.skillDocs.map((sk) => (
              <button
                key={sk}
                type="button"
                className="btn"
                onClick={() => onOpenDoc(sk, 'itemSkillDoc')}
              >
                <IconPuzzle size={14} style={{ color: 'var(--accent)' }} />
                <span>{sk}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 2. ADRs */}
      <div className="card-box">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 className="card-title" style={{ fontSize: 14 }}>
            <IconScale size={15} style={{ color: 'var(--accent)' }} />
            <span>
              {t('govAdrSection')} ({docs.adrs.filter((a) => !a.endsWith('/README.md')).length})
            </span>
          </h3>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setShowAdrForm((v) => !v)}
          >
            {t('newAdrBtn')}
          </button>
        </div>

        {showAdrForm && (
          <form
            onSubmit={(e) => void handleCreateAdr(e)}
            style={{
              padding: 12,
              marginBottom: 12,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              display: 'grid',
              gap: 8,
            }}
          >
            <input
              type="text"
              className="input"
              placeholder={t('adrTitlePlaceholder')}
              value={adrTitle}
              onChange={(e) => setAdrTitle(e.target.value)}
              required
            />
            <textarea
              className="textarea"
              style={{ minHeight: 56 }}
              placeholder={t('adrContextPlaceholder')}
              value={adrContext}
              onChange={(e) => setAdrContext(e.target.value)}
            />
            <textarea
              className="textarea"
              style={{ minHeight: 56 }}
              placeholder={t('adrDecisionPlaceholder')}
              value={adrDecision}
              onChange={(e) => setAdrDecision(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAdrForm(false)}
              >
                {t('cancel')}
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={creatingAdr}>
                {creatingAdr ? t('creating') : t('create')}
              </button>
            </div>
          </form>
        )}

        {docs.adrs.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>{t('govNoAdrs')}</div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {docs.adrs.map((adr) => (
              <button
                key={adr}
                type="button"
                className="nav-item"
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  background: 'var(--bg)',
                }}
                onClick={() => onOpenDoc(adr, 'itemAdr')}
              >
                <span className="nav-item-label mono">
                  <IconFileText size={13} />
                  <span>{adr}</span>
                </span>
                <span className="badge">{t('tabEdit')}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3. World Bible / SSOT Docs */}
      <div className="card-box">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 className="card-title" style={{ fontSize: 14 }}>
            <IconGlobe size={15} style={{ color: 'var(--info)' }} />
            <span>
              {t('govWorldSection')} ({docs.worldDocs.length})
            </span>
          </h3>
        </div>

        {docs.worldDocs.length === 0 ? (
          <div style={{ color: 'var(--text-muted)' }}>{t('govNoWorld')}</div>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {docs.worldDocs.map((w) => (
              <button
                key={w}
                type="button"
                className="nav-item"
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  background: 'var(--bg)',
                }}
                onClick={() => onOpenDoc(w, 'itemWorldDoc')}
              >
                <span className="nav-item-label mono">
                  <IconGlobe size={13} />
                  <span>{w}</span>
                </span>
                <span className="badge">{t('tabEdit')}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4. AI Authoring Context Bundle (API-ready) */}
      <div className="card-box">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 className="card-title" style={{ fontSize: 14 }}>
            <IconSparkles size={15} style={{ color: 'var(--accent)' }} />
            <span>{t('govAiBundleSection')}</span>
          </h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loadingBundle}
              onClick={() => void handleBuildBundle()}
            >
              {t('loadAiBundleBtn')}
            </button>
            {aiBundle && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleCopyBundle()}
              >
                <IconCopy size={12} />
                <span>{t('copyAiBundleBtn')}</span>
              </button>
            )}
          </div>
        </div>
        <p style={{ margin: '0 0 10px', color: 'var(--text-muted)', fontSize: 12.5 }}>
          {t('govAiBundleDesc')}
        </p>

        {aiBundle && (
          <div>
            <div className="mono" style={{ color: 'var(--text-muted)', marginBottom: 6 }}>
              Included ({aiBundle.includedFiles.length}):{' '}
              {aiBundle.includedFiles.join(', ') || 'bot snapshot'}
            </div>
            <pre
              className="code-box"
              style={{ margin: 0, padding: 10, maxHeight: 260, whiteSpace: 'pre-wrap' }}
            >
              {aiBundle.markdown}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
