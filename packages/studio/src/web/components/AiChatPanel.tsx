import { useEffect, useState } from 'react';
import type { SystemPromptMode } from '../../server/ai-config.js';
import type {
  AiChatResponse,
  AiPublicConfig,
  DryRunValidationResult,
  FileDiffSummary,
  ProposedFileEdit,
} from '../../server/types.js';
import { useI18n } from '../i18n.js';
import { DiffHighlightView } from './DiffHighlightView.js';
import { IconCopy, IconInfo, IconKey, IconSliders } from './Icons.js';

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
  const [showPromptEditor, setShowPromptEditor] = useState(false);
  const [customSystemPrompt, setCustomSystemPrompt] = useState(
    aiConfig?.customSystemPrompt ?? '',
  );
  const [systemPromptMode, setSystemPromptMode] = useState<SystemPromptMode>(
    aiConfig?.systemPromptMode ?? 'append',
  );
  const [includeEditProtocol, setIncludeEditProtocol] = useState(
    aiConfig?.includeEditProtocol ?? true,
  );
  const [includeBuiltInRisuSpec, setIncludeBuiltInRisuSpec] = useState(
    aiConfig?.includeBuiltInRisuSpec ?? true,
  );
  const [selectedRisuRefs, setSelectedRisuRefs] = useState<string[]>(
    aiConfig?.selectedRisuRefs ?? [],
  );
  const [postHistoryPrompt, setPostHistoryPrompt] = useState(
    aiConfig?.postHistoryPrompt ?? '',
  );
  const [savingPrompt, setSavingPrompt] = useState(false);

  useEffect(() => {
    if (!aiConfig) return;
    setCustomSystemPrompt(aiConfig.customSystemPrompt);
    setSystemPromptMode(aiConfig.systemPromptMode);
    setIncludeEditProtocol(aiConfig.includeEditProtocol);
    setIncludeBuiltInRisuSpec(aiConfig.includeBuiltInRisuSpec ?? true);
    setSelectedRisuRefs(Array.isArray(aiConfig.selectedRisuRefs) ? aiConfig.selectedRisuRefs : []);
    setPostHistoryPrompt(aiConfig.postHistoryPrompt ?? '');
  }, [
    aiConfig?.customSystemPrompt,
    aiConfig?.systemPromptMode,
    aiConfig?.includeEditProtocol,
    aiConfig?.includeBuiltInRisuSpec,
    aiConfig?.selectedRisuRefs?.join(','),
    aiConfig?.postHistoryPrompt,
  ]);

  const handleSavePromptAsDefault = async () => {
    setSavingPrompt(true);
    try {
      const resp = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customSystemPrompt,
          systemPromptMode,
          includeEditProtocol,
          includeBuiltInRisuSpec,
          selectedRisuRefs,
          postHistoryPrompt,
        }),
      });
      if (resp.ok) {
        onToast('커스텀 시스템 프롬프트를 기본 설정(~/.tome/ai-config.json)에 저장했습니다');
      } else {
        onToast('시스템 프롬프트 저장에 실패했습니다', true);
      }
    } finally {
      setSavingPrompt(false);
    }
  };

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
          customSystemPrompt,
          systemPromptMode,
          includeEditProtocol,
          includeBuiltInRisuSpec,
          selectedRisuRefs,
          postHistoryPrompt,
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
              {aiConfig.provider === 'local-cli'
                ? `CLI: ${aiConfig.cliCommand || aiConfig.cliPreset}${aiConfig.model ? ` (${aiConfig.model})` : ''}`
                : `${aiConfig.provider} · ${aiConfig.model}`}{' '}
              <span className={`badge ${aiConfig.hasCredentials ? 'badge-ok' : 'badge-warn'}`}>
                {aiConfig.hasCredentials ? t('aiConnectedBadge') : t('aiKeyMissing')}
              </span>
            </span>
          ) : (
            <span>...</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="toggle-btn"
            aria-pressed={showPromptEditor}
            onClick={() => setShowPromptEditor((v) => !v)}
          >
            <IconSliders size={12} />
            <span>
              {t('aiSystemPromptToggle')}: {showPromptEditor ? 'ON' : 'OFF'}
            </span>
            {(customSystemPrompt.trim() || postHistoryPrompt.trim()) && (
              <span className="toggle-dot" />
            )}
          </button>
          <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
            <IconKey size={12} />
            <span>{t('aiApiBtn')}</span>
          </button>
          {thread.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => setThread([])}>
              {t('aiClearChat')}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Live Custom System Prompt Drawer */}
      {showPromptEditor && (
        <div
          style={{
            marginBottom: 8,
            padding: 8,
            background: 'var(--bg)',
            border: '1px solid var(--accent)',
            borderRadius: 6,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
              marginBottom: 6,
            }}
          >
            <select
              className="select"
              style={{ fontSize: 11.5, padding: '3px 6px' }}
              value={systemPromptMode}
              onChange={(e) => setSystemPromptMode(e.target.value as SystemPromptMode)}
            >
              <option value="append">{t('aiSystemPromptModeAppend')}</option>
              <option value="prepend">{t('aiSystemPromptModePrepend')}</option>
              <option value="replace">{t('aiSystemPromptModeReplace')}</option>
              <option value="full-raw">{t('aiSystemPromptModeFullRaw')}</option>
            </select>
            {systemPromptMode !== 'full-raw' && (
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={includeBuiltInRisuSpec}
                  onClick={() => setIncludeBuiltInRisuSpec((v) => !v)}
                >
                  {t('aiBuiltInRisuSpecToggle')}: {includeBuiltInRisuSpec ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  className="toggle-btn"
                  aria-pressed={includeEditProtocol}
                  onClick={() => setIncludeEditProtocol((v) => !v)}
                >
                  {t('aiEditProtocolToggle')}: {includeEditProtocol ? 'ON' : 'OFF'}
                </button>
              </div>
            )}
          </div>

          {/* Quick Topic Chips for Bundled risu-devkit Deep References */}
          {aiConfig?.bundledRisuRefs && aiConfig.bundledRisuRefs.some((r) => r.available) && (
            <div style={{ marginBottom: 6 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  marginBottom: 4,
                }}
              >
                <span>risu-devkit 심화 참조 ({selectedRisuRefs.length} 선택)</span>
                {selectedRisuRefs.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '1px 5px', fontSize: 10.5 }}
                    onClick={() => setSelectedRisuRefs([])}
                  >
                    전체 해제
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {aiConfig.bundledRisuRefs
                  .filter((r) => r.available)
                  .map((ref) => {
                    const active = selectedRisuRefs.includes(ref.id);
                    return (
                      <button
                        key={ref.id}
                        type="button"
                        className="toggle-btn"
                        style={{ padding: '2px 7px', fontSize: 10.5 }}
                        aria-pressed={active}
                        title={`${ref.descKo} (~${ref.approxTokens.toLocaleString()} tok)`}
                        onClick={() =>
                          setSelectedRisuRefs((prev) =>
                            prev.includes(ref.id)
                              ? prev.filter((x) => x !== ref.id)
                              : [...prev, ref.id],
                          )
                        }
                      >
                        {ref.labelKo}: {active ? 'ON' : 'OFF'}
                      </button>
                    );
                  })}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSystemPromptMode('full-raw');
                setCustomSystemPrompt(aiConfig?.defaultFullSystemPromptTemplate ?? '');
              }}
            >
              <IconCopy size={12} />
              <span>{t('aiLoadFullDefaultPromptBtn')}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setCustomSystemPrompt(
                  '세계관 설정집(world/)과 캐릭터 성격 일관성을 최우선으로 유지하고, 문어체·서사 밀도를 높여 작성하라.',
                )
              }
            >
              세계관·서사 집중
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setCustomSystemPrompt(
                  'RisuAI CBS({{#when}}), 로어북 데코레이터(@@), JS RegExp(flag 단수형), 토큰 예산 최적화 관점에서 엄격히 검수하고 최소 diff만 제안하라.',
                )
              }
            >
              CBS·정규식 검수
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setCustomSystemPrompt('');
                setPostHistoryPrompt('');
                setSystemPromptMode('append');
                setIncludeEditProtocol(true);
              }}
            >
              {t('aiResetPromptBtn')}
            </button>
          </div>

          {systemPromptMode === 'full-raw' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--info)',
                marginBottom: 5,
              }}
            >
              <IconInfo size={13} />
              <span>{t('aiFullRawHint')}</span>
            </div>
          )}

          <textarea
            className="textarea mono"
            style={{ minHeight: systemPromptMode === 'full-raw' ? 120 : 72, fontSize: 12 }}
            placeholder={t('aiSystemPromptPlaceholder')}
            value={customSystemPrompt}
            onChange={(e) => setCustomSystemPrompt(e.target.value)}
          />

          <div className="field-group" style={{ marginTop: 6 }}>
            <label className="field-label" style={{ fontSize: 11 }}>
              {t('aiPostHistoryPromptLabel')}
            </label>
            <textarea
              className="textarea"
              style={{ minHeight: 50, fontSize: 12 }}
              placeholder={t('aiPostHistoryPromptPlaceholder')}
              value={postHistoryPrompt}
              onChange={(e) => setPostHistoryPrompt(e.target.value)}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={savingPrompt}
              onClick={() => void handleSavePromptAsDefault()}
            >
              {savingPrompt ? t('saving') : t('aiSavePromptDefaultBtn')}
            </button>
          </div>
        </div>
      )}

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
            {aiConfig?.hasCredentials ? (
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
