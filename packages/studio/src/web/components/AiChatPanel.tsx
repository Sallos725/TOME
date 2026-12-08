import { useState } from 'react';
import type {
  AiChatResponse,
  AiPublicConfig,
  DryRunValidationResult,
  FileDiffSummary,
  ProposedFileEdit,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { DiffHighlightView } from './DiffHighlightView.js';

interface ThreadMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  proposedEdits?: ProposedFileEdit[];
  diffs?: FileDiffSummary[];
  dryRun?: DryRunValidationResult | null;
  status?: 'pending' | 'applied' | 'discarded';
  contextFiles?: string[];
}

interface AiChatPanelProps {
  aiConfig: AiPublicConfig | null;
  activeFilePath?: string;
  onOpenSettings: () => void;
  onToast: (msg: string, isError?: boolean) => void;
  onApplied: () => void;
}

function stripEditBlocksForDisplay(reply: string): string {
  return reply
    .replace(/<<<TOME_EDIT\s+path="[^"]+"\s*>>>[\s\S]*?<<<END_TOME_EDIT>>>/g, '')
    .trim();
}

export function AiChatPanel({
  aiConfig,
  activeFilePath,
  onOpenSettings,
  onToast,
  onApplied,
}: AiChatPanelProps) {
  const { t } = useI18n();
  const [thread, setThread] = useState<ThreadMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [applyingId, setApplyingId] = useState<number | null>(null);

  const [ctxFlags, setCtxFlags] = useState({
    agents: true,
    skills: true,
    adrs: true,
    world: true,
    activeFile: true,
  });

  const allCtxSelected =
    ctxFlags.agents && ctxFlags.skills && ctxFlags.adrs && ctxFlags.world && ctxFlags.activeFile;

  const toggleAllCtx = () => {
    const next = !allCtxSelected;
    setCtxFlags({
      agents: next,
      skills: next,
      adrs: next,
      world: next,
      activeFile: next,
    });
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || sending) return;

    const userMsg: ThreadMessage = {
      id: Date.now(),
      role: 'user',
      text,
    };
    const nextThread = [...thread, userMsg];
    setThread(nextThread);
    setInput('');
    setSending(true);

    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextThread.map((m) => ({ role: m.role, content: m.text })),
          includeAgents: ctxFlags.agents,
          includeSkills: ctxFlags.skills,
          includeAdrs: ctxFlags.adrs,
          includeWorld: ctxFlags.world,
          activeFilePath: ctxFlags.activeFile ? activeFilePath : undefined,
        }),
      });
      const data = (await resp.json()) as AiChatResponse & { error?: string };
      if (!resp.ok) {
        onToast(data.error ?? 'AI request failed', true);
        setThread((prev) => [
          ...prev,
          {
            id: Date.now() + 1,
            role: 'assistant',
            text: `⚠ ${data.error ?? 'AI 요청에 실패했습니다.'}`,
          },
        ]);
        return;
      }

      setThread((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          text: stripEditBlocksForDisplay(data.replyText) || data.replyText,
          proposedEdits: data.proposedEdits,
          diffs: data.diffs,
          dryRun: data.dryRun,
          status: data.proposedEdits.length > 0 ? 'pending' : undefined,
          contextFiles: data.contextFiles,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleApplyProposal = async (msg: ThreadMessage, selectedPaths: string[]) => {
    if (!msg.proposedEdits) return;
    const chosen = msg.proposedEdits.filter((e) => selectedPaths.includes(e.path));
    if (chosen.length === 0) return;

    setApplyingId(msg.id);
    try {
      const resp = await fetch('/api/ai/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          edits: chosen,
          summary: `AI 제안 적용 (${chosen.map((c) => c.path).join(', ')})`,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        onToast(data.error ?? 'Apply failed', true);
      } else {
        setThread((prev) =>
          prev.map((m) => (m.id === msg.id ? { ...m, status: 'applied' } : m)),
        );
        onToast(`${t('savedToast')} (${chosen.map((c) => c.path).join(', ')})`);
        onApplied();
      }
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div>
      {/* Connection bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 6,
          marginBottom: 8,
          padding: '6px 8px',
          background: 'var(--bg)',
          border: '1px solid var(--border)',
          borderRadius: 6,
        }}
      >
        <div style={{ minWidth: 0, fontSize: 11.5 }}>
          {aiConfig ? (
            <span className="mono">
              {aiConfig.provider} · {aiConfig.model}{' '}
              <span className={`badge ${aiConfig.hasApiKey ? 'badge-ok' : 'badge-warn'}`}>
                {aiConfig.hasApiKey ? t('aiKeySaved') : t('aiKeyMissing')}
              </span>
            </span>
          ) : (
            <span>...</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
            {t('aiApiBtn')}
          </button>
          {thread.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => setThread([])}>
              {t('aiClearChat')}
            </button>
          )}
        </div>
      </div>

      {/* Context checkboxes with Select All */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 7,
          marginBottom: 8,
          padding: '6px 8px',
          background: 'var(--bg)',
          border: '1px solid var(--border)',
          borderRadius: 6,
        }}
      >
        <label className="checkbox-label" style={{ fontWeight: 700 }}>
          <input type="checkbox" checked={allCtxSelected} onChange={toggleAllCtx} />
          {t('selectAll')}
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={ctxFlags.agents}
            onChange={(e) => setCtxFlags((p) => ({ ...p, agents: e.target.checked }))}
          />
          AGENTS.md
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={ctxFlags.skills}
            onChange={(e) => setCtxFlags((p) => ({ ...p, skills: e.target.checked }))}
          />
          skills
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={ctxFlags.adrs}
            onChange={(e) => setCtxFlags((p) => ({ ...p, adrs: e.target.checked }))}
          />
          ADR
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={ctxFlags.world}
            onChange={(e) => setCtxFlags((p) => ({ ...p, world: e.target.checked }))}
          />
          world/
        </label>
        <label className="checkbox-label" title={activeFilePath ?? ''}>
          <input
            type="checkbox"
            checked={ctxFlags.activeFile}
            onChange={(e) => setCtxFlags((p) => ({ ...p, activeFile: e.target.checked }))}
          />
          {t('aiCtxActiveFile')}
          {activeFilePath ? ` (${activeFilePath.split('/').pop()})` : ''}
        </label>
      </div>

      {/* Chat thread */}
      <div className="chat-thread">
        {thread.length === 0 && (
          <div style={{ padding: 10, color: 'var(--text-muted)', fontSize: 12 }}>
            {aiConfig?.hasApiKey ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setInput('현재 열린 파일의 RisuAI 문법·CBS·스타일 개선점을 제안해 줘.')}
                >
                  현재 파일 개선 제안
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setInput('AGENTS.md 규칙에 맞게 새 NPC 로어북 초안을 작성해 줘.')}
                >
                  새 로어북 초안
                </button>
              </div>
            ) : (
              t('aiNeedConfigHint')
            )}
          </div>
        )}

        {thread.map((msg) => (
          <div
            key={msg.id}
            className={`chat-msg ${msg.role === 'user' ? 'chat-msg-user' : 'chat-msg-ai'}`}
          >
            <div>{msg.text}</div>

            {msg.diffs && msg.diffs.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 6,
                  }}
                >
                  <strong style={{ fontSize: 12 }}>{t('aiProposedTitle')}</strong>
                  {msg.status === 'applied' && (
                    <span className="badge badge-ok">{t('aiAppliedBadge')}</span>
                  )}
                  {msg.status === 'discarded' && (
                    <span className="badge">{t('aiDiscardedBadge')}</span>
                  )}
                </div>

                <DiffHighlightView
                  diffs={msg.diffs}
                  dryRun={msg.dryRun}
                  selectable={msg.status === 'pending'}
                  applying={applyingId === msg.id}
                  onApply={(paths) => void handleApplyProposal(msg, paths)}
                  onDiscard={() =>
                    setThread((prev) =>
                      prev.map((m) => (m.id === msg.id ? { ...m, status: 'discarded' } : m)),
                    )
                  }
                />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Composer */}
      <div>
        <textarea
          className="textarea"
          style={{ minHeight: 74 }}
          placeholder={t('aiChatPlaceholder')}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSend();
            }
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={sending || !input.trim()}
            onClick={() => void handleSend()}
          >
            {sending ? t('aiThinking') : t('aiSendBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
