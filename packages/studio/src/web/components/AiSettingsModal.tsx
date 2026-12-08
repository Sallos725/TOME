import { useEffect, useRef, useState } from 'react';
import type {
  AiProviderKind,
  AiPublicConfig,
  CustomEndpointFormat,
  LocalCliMode,
  LocalCliPreset,
  SystemPromptMode,
  VertexAuthMode,
} from '../../server/ai-config.js';
import type { DetectedAgentCli } from '../../server/ai-provider.js';
import { useI18n } from '../i18n.js';
import {
  IconAlert,
  IconCheck,
  IconCopy,
  IconInfo,
  IconKey,
  IconLock,
  IconPlug,
  IconPuzzle,
  IconSliders,
  IconUpload,
} from './Icons.js';

interface AiSettingsModalProps {
  inline?: boolean;
  onClose: () => void;
  onUpdated: (cfg: AiPublicConfig) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const PROVIDER_DEFAULTS: Record<AiProviderKind, { baseUrl: string; model: string }> = {
  'openai-compatible': {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-7-sonnet-latest',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-pro',
  },
  'vertex-ai': {
    baseUrl: '',
    model: 'gemini-2.5-pro',
  },
  'custom-endpoint': {
    baseUrl: 'https://your-endpoint.example.com/v1/chat/completions',
    model: 'gpt-4o',
  },
  'local-cli': {
    baseUrl: '',
    model: '',
  },
};

function parseHeadersText(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

export function AiSettingsModal({ inline = false, onClose, onUpdated, onToast }: AiSettingsModalProps) {
  const { t } = useI18n();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loaded, setLoaded] = useState<AiPublicConfig | null>(null);
  const [provider, setProvider] = useState<AiProviderKind>('openai-compatible');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_DEFAULTS['openai-compatible'].baseUrl);
  const [model, setModel] = useState(PROVIDER_DEFAULTS['openai-compatible'].model);
  const [apiKey, setApiKey] = useState('');
  const [temperature, setTemperature] = useState('0.4');

  // Custom Endpoint & Custom JSON Body fields
  const [customEndpointFormat, setCustomEndpointFormat] = useState<CustomEndpointFormat>('openai');
  const [customHeadersText, setCustomHeadersText] = useState('');
  const [customBodyJson, setCustomBodyJson] = useState('');

  // Vertex AI fields
  const [vertexAuthMode, setVertexAuthMode] = useState<VertexAuthMode>('service-account');
  const [vertexProjectId, setVertexProjectId] = useState('');
  const [vertexLocation, setVertexLocation] = useState('us-central1');
  const [vertexSaJson, setVertexSaJson] = useState('');
  const [vertexSaFileName, setVertexSaFileName] = useState('');

  // Custom System Prompt & Post-History Prompt fields
  const [customSystemPrompt, setCustomSystemPrompt] = useState('');
  const [systemPromptMode, setSystemPromptMode] = useState<SystemPromptMode>('append');
  const [includeEditProtocol, setIncludeEditProtocol] = useState(true);
  const [includeBuiltInRisuSpec, setIncludeBuiltInRisuSpec] = useState(true);
  const [selectedRisuRefs, setSelectedRisuRefs] = useState<string[]>([]);
  const [showBuiltInSpecPreview, setShowBuiltInSpecPreview] = useState(false);
  const [previewRefDoc, setPreviewRefDoc] = useState<{
    id: string;
    title: string;
    content: string;
    approxTokens: number;
  } | null>(null);
  const [postHistoryPrompt, setPostHistoryPrompt] = useState('');

  // Local Agent CLI fields
  const [cliPreset, setCliPreset] = useState<LocalCliPreset>('agy');
  const [cliCommand, setCliCommand] = useState('agy');
  const [cliArgs, setCliArgs] = useState('');
  const [cliMode, setCliMode] = useState<LocalCliMode>('propose-only');
  const [cliTimeoutSec, setCliTimeoutSec] = useState('180');
  const [detectedClis, setDetectedClis] = useState<DetectedAgentCli[]>([]);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const applyPublicConfig = (cfg: AiPublicConfig) => {
    setLoaded(cfg);
    setProvider(cfg.provider);
    setBaseUrl(cfg.baseUrl);
    setModel(cfg.model);
    setTemperature(String(cfg.temperature));
    setCustomEndpointFormat(cfg.customEndpointFormat);
    setCustomBodyJson(cfg.customBodyJson ?? '');
    setVertexAuthMode(cfg.vertexAuthMode);
    setVertexProjectId(cfg.vertexProjectId);
    setVertexLocation(cfg.vertexLocation || 'us-central1');
    setCustomSystemPrompt(cfg.customSystemPrompt);
    setSystemPromptMode(cfg.systemPromptMode);
    setIncludeEditProtocol(cfg.includeEditProtocol);
    setIncludeBuiltInRisuSpec(cfg.includeBuiltInRisuSpec ?? true);
    setSelectedRisuRefs(Array.isArray(cfg.selectedRisuRefs) ? cfg.selectedRisuRefs : []);
    setPostHistoryPrompt(cfg.postHistoryPrompt ?? '');
    setCliPreset(cfg.cliPreset);
    setCliCommand(cfg.cliCommand);
    setCliArgs(cfg.cliArgs);
    setCliMode(cfg.cliMode);
    setCliTimeoutSec(String(cfg.cliTimeoutSec));
  };

  useEffect(() => {
    void (async () => {
      const [cfgResp, cliResp] = await Promise.all([
        fetch('/api/ai/config', { cache: 'no-store' }),
        fetch('/api/ai/cli-detect', { cache: 'no-store' }),
      ]);
      if (cfgResp.ok) {
        const cfg = (await cfgResp.json()) as AiPublicConfig;
        applyPublicConfig(cfg);
      }
      if (cliResp.ok) {
        const data = (await cliResp.json()) as { clis?: DetectedAgentCli[] };
        if (Array.isArray(data.clis)) setDetectedClis(data.clis);
      }
    })();
  }, []);

  const preserveScroll = (fn: () => void) => {
    const top = modalRef.current?.scrollTop ?? 0;
    fn();
    if (modalRef.current) modalRef.current.scrollTop = top;
    requestAnimationFrame(() => {
      if (modalRef.current) modalRef.current.scrollTop = top;
    });
  };

  const handleProviderChange = (next: AiProviderKind) => {
    preserveScroll(() => {
      setProvider(next);
      setBaseUrl(PROVIDER_DEFAULTS[next].baseUrl);
      setModel(PROVIDER_DEFAULTS[next].model);
    });
  };

  const handleVertexJsonFileChange = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string };
      if (!parsed.client_email || !parsed.private_key || !parsed.project_id) {
        onToast('유효한 Google Service Account JSON이 아닙니다 (project_id, client_email, private_key 필요)', true);
        return;
      }
      setVertexSaJson(text);
      setVertexSaFileName(file.name);
      setVertexProjectId(parsed.project_id);
      onToast(`Service Account JSON 불러옴 (${parsed.client_email}) — 설정 저장을 눌러 적용하세요`);
    } catch {
      onToast('JSON 파일 파싱에 실패했습니다', true);
    }
  };

  const handleSave = async (opts: {
    clearApiKey?: boolean;
    clearVertexServiceAccount?: boolean;
    clearCustomHeaders?: boolean;
  } = {}) => {
    const top = modalRef.current?.scrollTop ?? 0;
    setSaving(true);
    setTestResult(null);
    try {
      const parsedHeaders = customHeadersText.trim()
        ? parseHeadersText(customHeadersText)
        : undefined;

      const resp = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          apiKey: apiKey.trim() || undefined,
          clearApiKey: opts.clearApiKey,
          temperature: Number(temperature) || 0.4,
          customSystemPrompt,
          systemPromptMode,
          includeEditProtocol,
          includeBuiltInRisuSpec,
          selectedRisuRefs,
          postHistoryPrompt,
          customEndpointFormat,
          customHeaders: parsedHeaders,
          clearCustomHeaders: opts.clearCustomHeaders,
          customBodyJson,
          vertexProjectId: vertexProjectId.trim(),
          vertexLocation: vertexLocation.trim() || 'us-central1',
          vertexAuthMode,
          vertexServiceAccountJson: vertexSaJson.trim() || undefined,
          clearVertexServiceAccount: opts.clearVertexServiceAccount,
          cliPreset,
          cliCommand: cliCommand.trim(),
          cliArgs,
          cliMode,
          cliTimeoutSec: Number(cliTimeoutSec) || 180,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; config?: AiPublicConfig; error?: string };
      if (!resp.ok || !data.ok || !data.config) {
        onToast(data.error ?? 'Failed to save AI config', true);
        return false;
      }
      applyPublicConfig(data.config);
      setApiKey('');
      setVertexSaJson('');
      setVertexSaFileName('');
      if (parsedHeaders || opts.clearCustomHeaders) {
        setCustomHeadersText('');
      }
      onUpdated(data.config);
      onToast('AI API 설정을 로컬(~/.tome/ai-config.json)에 저장했습니다');
      return true;
    } finally {
      setSaving(false);
      if (modalRef.current) modalRef.current.scrollTop = top;
      requestAnimationFrame(() => {
        if (modalRef.current) modalRef.current.scrollTop = top;
      });
    }
  };

  const handleTest = async () => {
    const saved = await handleSave();
    if (!saved) return;
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/ai/test', { method: 'POST' });
      const data = (await resp.json()) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        message?: string;
        error?: string;
      };
      if (resp.ok && data.ok) {
        setTestResult({
          ok: true,
          text: `연결 성공 (${data.model}, ${data.latencyMs}ms): ${data.message}`,
        });
      } else {
        setTestResult({ ok: false, text: data.error ?? 'Connection failed' });
      }
    } finally {
      setTesting(false);
    }
  };

  const showApiKeyInput =
    provider !== 'local-cli' && (provider !== 'vertex-ai' || vertexAuthMode === 'api-key');

  const customBodyValidation = (() => {
    const trimmed = customBodyJson.trim();
    if (!trimmed) return { empty: true, ok: true, error: '' };
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { empty: false, ok: false, error: 'JSON 객체({ ... })여야 합니다' };
      }
      return { empty: false, ok: true, error: '' };
    } catch (err) {
      return {
        empty: false,
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid JSON',
      };
    }
  })();

  const bodyContent = (
    <div
      ref={modalRef}
      className={inline ? 'card' : 'modal-card'}
      style={inline ? undefined : { maxWidth: 640, maxHeight: '88vh', overflowY: 'auto' }}
    >
      <div className="card-header">
        <h3 className="card-title">
          <IconKey size={15} style={{ color: 'var(--accent)' }} />
          <span>{t('aiSettingsTitle')}</span>
        </h3>
        {!inline && (
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        )}
      </div>

        <div
          style={{
            padding: '9px 12px',
            marginBottom: 12,
            borderRadius: 8,
            background: 'var(--badge-info-bg)',
            border: '1px solid rgba(137, 220, 235, 0.28)',
            fontSize: 12,
            color: 'var(--info)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <IconLock size={13} />
            <span>{t('aiSettingsSecurityNote')}</span>
          </div>
          {loaded && (
            <div className="mono" style={{ marginTop: 4, opacity: 0.85, color: 'var(--text)' }}>
              {loaded.configPath}
            </div>
          )}
        </div>

        <div className="form-grid">
          <div className="field-group">
            <label className="field-label">{t('aiProviderLabel')}</label>
            <select
              className="select"
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as AiProviderKind)}
            >
              <option value="openai-compatible">OpenAI 호환 (OpenAI / OpenRouter / Ollama)</option>
              <option value="anthropic">Anthropic (Claude)</option>
              <option value="gemini">Google Gemini (AI Studio)</option>
              <option value="vertex-ai">Google Cloud Vertex AI (Gemini / Claude)</option>
              <option value="custom-endpoint">Custom Endpoint (임의 전체 URL / 프록시)</option>
              <option value="local-cli">Local Agent CLI (agy / claude / codex / gemini · API 키 불필요)</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label">{t('aiTempLabel')}</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              className="input mono"
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
            />
          </div>
        </div>

        {/* Custom Endpoint specific options */}
        {provider === 'custom-endpoint' && (
          <div
            style={{
              padding: 10,
              marginBottom: 10,
              borderRadius: 6,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
            }}
          >
            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiEndpointFormatLabel')}</label>
              <select
                className="select"
                value={customEndpointFormat}
                onChange={(e) => setCustomEndpointFormat(e.target.value as CustomEndpointFormat)}
              >
                <option value="openai">OpenAI Chat Completions JSON</option>
                <option value="anthropic">Anthropic Messages JSON</option>
                <option value="gemini">Google Gemini generateContent JSON</option>
              </select>
            </div>
            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiEndpointUrlLabel')}</label>
              <input
                type="text"
                className="input mono"
                placeholder="https://my-proxy.example.com/v1/chat/completions"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">
                <span>{t('aiCustomHeadersLabel')}</span>
                {loaded && loaded.customHeaderKeys.length > 0 && (
                  <span className="badge badge-ok">
                    {t('aiCustomHeadersSaved')}: {loaded.customHeaderKeys.join(', ')}
                  </span>
                )}
              </label>
              <textarea
                className="textarea mono"
                style={{ minHeight: 54 }}
                placeholder={'X-Custom-Header: value\nCF-Access-Client-Id: ...'}
                value={customHeadersText}
                onChange={(e) => setCustomHeadersText(e.target.value)}
              />
              {loaded && loaded.customHeaderKeys.length > 0 && (
                <div style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={saving}
                    onClick={() => void handleSave({ clearCustomHeaders: true })}
                  >
                    {t('aiClearHeadersBtn')}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Vertex AI specific options */}
        {provider === 'vertex-ai' && (
          <div
            style={{
              padding: 10,
              marginBottom: 10,
              borderRadius: 6,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
            }}
          >
            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiVertexAuthModeLabel')}</label>
              <select
                className="select"
                value={vertexAuthMode}
                onChange={(e) => setVertexAuthMode(e.target.value as VertexAuthMode)}
              >
                <option value="service-account">{t('aiVertexAuthSa')}</option>
                <option value="api-key">{t('aiVertexAuthApiKey')}</option>
              </select>
            </div>

            <div className="form-grid" style={{ marginBottom: 8 }}>
              <div className="field-group">
                <label className="field-label">{t('aiVertexProjectLabel')}</label>
                <input
                  type="text"
                  className="input mono"
                  placeholder="my-gcp-project-id"
                  value={vertexProjectId}
                  onChange={(e) => setVertexProjectId(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">{t('aiVertexLocationLabel')}</label>
                <input
                  type="text"
                  className="input mono"
                  list="vertex-locations"
                  value={vertexLocation}
                  onChange={(e) => setVertexLocation(e.target.value)}
                />
                <datalist id="vertex-locations">
                  <option value="global" />
                  <option value="us-central1" />
                  <option value="us-east5" />
                  <option value="asia-northeast3" />
                  <option value="europe-west4" />
                </datalist>
              </div>
            </div>

            {vertexAuthMode === 'service-account' && (
              <div className="field-group" style={{ marginBottom: 8 }}>
                <label className="field-label">
                  <span>{t('aiVertexSaLabel')}</span>
                  {loaded?.hasVertexServiceAccount ? (
                    <span className="badge badge-ok">
                      {t('aiVertexSaSaved')} ({loaded.vertexClientEmail})
                    </span>
                  ) : (
                    <span className="badge badge-warn">{t('aiKeyMissing')}</span>
                  )}
                </label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => void handleVertexJsonFileChange(e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <IconUpload size={12} />
                    <span>{t('aiVertexSaUploadBtn')}</span>
                  </button>
                  {vertexSaFileName && (
                    <span className="badge badge-ok">{vertexSaFileName}</span>
                  )}
                  {loaded?.hasVertexServiceAccount && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={saving}
                      onClick={() => void handleSave({ clearVertexServiceAccount: true })}
                    >
                      {t('aiVertexSaClearBtn')}
                    </button>
                  )}
                </div>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 62, fontSize: 11.5 }}
                  placeholder={t('aiVertexSaPastePlaceholder')}
                  value={vertexSaJson}
                  onChange={(e) => setVertexSaJson(e.target.value)}
                />
              </div>
            )}

            <div className="field-group">
              <label className="field-label">{t('aiVertexBaseUrlOverrideLabel')}</label>
              <input
                type="text"
                className="input mono"
                placeholder="https://us-central1-aiplatform.googleapis.com/v1 (비워두면 자동)"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </div>
          </div>
        )}

        {/* Local Agent CLI specific options */}
        {provider === 'local-cli' && (
          <div
            style={{
              padding: 10,
              marginBottom: 10,
              borderRadius: 6,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
            }}
          >
            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiCliPresetLabel')}</label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(['agy', 'claude', 'codex', 'gemini', 'custom'] as LocalCliPreset[]).map((p) => {
                  const info = detectedClis.find((c) => c.preset === p);
                  const active = cliPreset === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      className={`btn btn-sm${active ? ' btn-primary' : ''}`}
                      onClick={() => {
                        setCliPreset(p);
                        if (p !== 'custom') setCliCommand(p);
                      }}
                    >
                      {p}
                      {info && (
                        <span
                          className={`badge ${info.installed ? 'badge-ok' : 'badge-warn'}`}
                          style={{ marginLeft: 4, fontSize: 10 }}
                        >
                          {info.installed ? `✓ ${t('aiCliDetected')}` : t('aiCliNotDetected')}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="form-grid" style={{ marginBottom: 8 }}>
              <div className="field-group">
                <label className="field-label">{t('aiCliCommandLabel')}</label>
                <input
                  type="text"
                  className="input mono"
                  value={cliCommand}
                  onChange={(e) => setCliCommand(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">{t('aiCliTimeoutLabel')}</label>
                <input
                  type="number"
                  min="10"
                  max="600"
                  className="input mono"
                  value={cliTimeoutSec}
                  onChange={(e) => setCliTimeoutSec(e.target.value)}
                />
              </div>
            </div>

            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiCliModeLabel')}</label>
              <select
                className="select"
                value={cliMode}
                onChange={(e) => setCliMode(e.target.value as LocalCliMode)}
              >
                <option value="propose-only">{t('aiCliModePropose')}</option>
                <option value="direct-edit">{t('aiCliModeDirect')}</option>
              </select>
            </div>

            <div className="field-group" style={{ marginBottom: 8 }}>
              <label className="field-label">{t('aiCliArgsLabel')}</label>
              <input
                type="text"
                className="input mono"
                placeholder="--effort high"
                value={cliArgs}
                onChange={(e) => setCliArgs(e.target.value)}
              />
            </div>

            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-muted)',
                padding: '6px 8px',
                borderRadius: 5,
                background: 'rgba(148,163,184,0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconPlug size={13} style={{ color: 'var(--accent)' }} />
                <span>{t('aiCliMcpHint')}</span>
              </div>
              <code className="mono" style={{ display: 'block', marginTop: 4, color: 'var(--info)' }}>
                agy mcp add tome -- tome mcp --target &lt;bot-dir&gt;
              </code>
            </div>
          </div>
        )}

        {/* Standard Base URL for openai-compatible / anthropic / gemini */}
        {provider !== 'custom-endpoint' && provider !== 'vertex-ai' && provider !== 'local-cli' && (
          <div className="field-group" style={{ marginBottom: 10 }}>
            <label className="field-label">{t('aiBaseUrlLabel')}</label>
            <input
              type="text"
              className="input mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
        )}

        <div className="field-group" style={{ marginBottom: 10 }}>
          <label className="field-label">
            {provider === 'local-cli' ? t('aiCliModelOptionalLabel') : t('aiModelLabel')}
          </label>
          <input
            type="text"
            className="input mono"
            placeholder={
              provider === 'vertex-ai'
                ? 'gemini-2.5-pro 또는 claude-sonnet-4@20250514'
                : provider === 'local-cli'
                  ? '비워두면 선택한 CLI 기본 모델 사용'
                  : ''
            }
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
        </div>

        {showApiKeyInput && (
          <div className="field-group" style={{ marginBottom: 12 }}>
            <label className="field-label">
              <span>{t('aiKeyLabel')}</span>
              {loaded?.hasApiKey ? (
                <span className="badge badge-ok">
                  {t('aiKeySaved')} ({loaded.apiKeyHint})
                </span>
              ) : (
                <span className="badge badge-warn">{t('aiKeyMissing')}</span>
              )}
            </label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="password"
                className="input mono"
                style={{ flex: 1 }}
                placeholder={
                  loaded?.hasApiKey
                    ? loaded.apiKeyHint
                    : provider === 'vertex-ai'
                      ? 'AQ. / AIza... / ya29....'
                      : 'sk-...'
                }
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              {loaded?.hasApiKey && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={saving}
                  onClick={() => void handleSave({ clearApiKey: true })}
                >
                  {t('aiClearKey')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Custom JSON Body (HTTP API Providers · Deep-Merge) */}
        {provider !== 'local-cli' && (
        <div
          style={{
            padding: 10,
            marginBottom: 12,
            borderRadius: 6,
            border: '1px solid var(--border)',
            background: 'var(--bg)',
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
            <strong style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconPuzzle size={14} style={{ color: 'var(--accent)' }} />
              <span>{t('aiCustomBodySection')}</span>
            </strong>
            <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
              {!customBodyValidation.empty && (
                <span
                  className={`badge ${customBodyValidation.ok ? 'badge-ok' : 'badge-err'}`}
                  title={customBodyValidation.error}
                >
                  {customBodyValidation.ok ? (
                    <>
                      <IconCheck size={11} />
                      <span>{t('aiCustomBodyValid')}</span>
                    </>
                  ) : (
                    <>
                      <IconAlert size={11} />
                      <span>{t('aiCustomBodyInvalid')}</span>
                    </>
                  )}
                </span>
              )}
              {customBodyJson.trim() && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setCustomBodyJson('')}
                >
                  {t('aiCustomBodyClear')}
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setCustomBodyJson(
                  JSON.stringify({ reasoning_effort: 'medium', max_completion_tokens: 4096 }, null, 2),
                )
              }
            >
              OpenAI reasoning
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setCustomBodyJson(
                  JSON.stringify({ max_tokens: 8192, thinking: { type: 'enabled', budget_tokens: 4096 } }, null, 2),
                )
              }
            >
              Claude thinking
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                setCustomBodyJson(
                  JSON.stringify(
                    { generationConfig: { maxOutputTokens: 8192, thinkingConfig: { thinkingBudget: 4096 } } },
                    null,
                    2,
                  ),
                )
              }
            >
              Gemini / Vertex thinking
            </button>
          </div>

          <textarea
            className="textarea mono"
            style={{ minHeight: 74, fontSize: 11.5 }}
            placeholder={t('aiCustomBodyPlaceholder')}
            value={customBodyJson}
            onChange={(e) => setCustomBodyJson(e.target.value)}
          />
          {!customBodyValidation.ok && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 11.5,
                color: 'var(--danger)',
                marginTop: 4,
              }}
            >
              <IconAlert size={12} />
              <span>{customBodyValidation.error}</span>
            </div>
          )}
        </div>
        )}

        {/* Default System Prompt Configuration */}
        <div
          style={{
            padding: 10,
            marginBottom: 12,
            borderRadius: 6,
            border: '1px solid var(--border)',
            background: 'var(--bg)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              marginBottom: 8,
              flexWrap: 'wrap',
            }}
          >
            <strong style={{ fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconSliders size={14} style={{ color: 'var(--accent)' }} />
              <span>{t('aiSystemPromptSection')}</span>
            </strong>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              {systemPromptMode !== 'full-raw' && (
                <>
                  <button
                    type="button"
                    className="toggle-btn"
                    aria-pressed={includeBuiltInRisuSpec}
                    onClick={() => preserveScroll(() => setIncludeBuiltInRisuSpec((v) => !v))}
                  >
                    {t('aiBuiltInRisuSpecToggle')}
                    {loaded?.builtInRisuSpecTokens ? ` (~${loaded.builtInRisuSpecTokens}t)` : ''}:{' '}
                    {includeBuiltInRisuSpec ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    className="toggle-btn"
                    aria-pressed={includeEditProtocol}
                    onClick={() => preserveScroll(() => setIncludeEditProtocol((v) => !v))}
                  >
                    {t('aiEditProtocolToggle')}: {includeEditProtocol ? 'ON' : 'OFF'}
                  </button>
                </>
              )}
              {loaded?.builtInRisuSpecText && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => preserveScroll(() => setShowBuiltInSpecPreview((v) => !v))}
                >
                  {showBuiltInSpecPreview
                    ? t('aiBuiltInRisuSpecHideBtn')
                    : t('aiBuiltInRisuSpecPreviewBtn')}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSystemPromptMode('full-raw');
                  setCustomSystemPrompt(loaded?.defaultFullSystemPromptTemplate ?? '');
                }}
              >
                <IconCopy size={12} />
                <span>{t('aiLoadFullDefaultPromptBtn')}</span>
              </button>
              {(customSystemPrompt || postHistoryPrompt) && (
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
              )}
            </div>
          </div>

          {showBuiltInSpecPreview && loaded?.builtInRisuSpecText && (
            <pre
              className="code-block mono"
              style={{ maxHeight: 220, overflowY: 'auto', marginBottom: 10, fontSize: 11.5 }}
            >
              {loaded.builtInRisuSpecText}
            </pre>
          )}

          {/* Bundled risu-devkit Deep Reference Topic Picker */}
          {loaded?.bundledRisuRefs && loaded.bundledRisuRefs.some((r) => r.available) && (() => {
            const avail = loaded.bundledRisuRefs.filter((r) => r.available);
            const allSelected =
              avail.length > 0 && avail.every((r) => selectedRisuRefs.includes(r.id));
            const selectedTok = avail
              .filter((r) => selectedRisuRefs.includes(r.id))
              .reduce((acc, r) => acc + r.approxTokens, 0);

            const toggleTopic = (id: string) => {
              preserveScroll(() => {
                setSelectedRisuRefs((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
                );
              });
            };

            const toggleAllTopics = () => {
              preserveScroll(() => {
                setSelectedRisuRefs(allSelected ? [] : avail.map((r) => r.id));
              });
            };

            const openPreview = async (id: string, label: string) => {
              if (previewRefDoc?.id === id) {
                preserveScroll(() => setPreviewRefDoc(null));
                return;
              }
              const resp = await fetch(`/api/risu-refs/${encodeURIComponent(id)}`, {
                cache: 'no-store',
              });
              if (resp.ok) {
                const doc = (await resp.json()) as { content: string; approxTokens: number };
                preserveScroll(() =>
                  setPreviewRefDoc({
                    id,
                    title: label,
                    content: doc.content,
                    approxTokens: doc.approxTokens,
                  }),
                );
              }
            };

            return (
              <div
                style={{
                  marginBottom: 10,
                  padding: 10,
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginBottom: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12 }}>
                      risu-devkit 심화 레퍼런스 선택 주입
                    </strong>
                    <span className="badge badge-mono">
                      {selectedRisuRefs.length}/{avail.length}
                      {selectedTok > 0 ? ` · ~${selectedTok.toLocaleString()}t` : ''}
                    </span>
                  </div>
                  <label className="checkbox-label" style={{ fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAllTopics}
                    />
                    <span>전체 선택</span>
                  </label>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 6,
                  }}
                >
                  {avail.map((ref) => {
                    const checked = selectedRisuRefs.includes(ref.id);
                    return (
                      <div
                        key={ref.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '6px 8px',
                          borderRadius: 7,
                          border: `1px solid ${checked ? 'var(--accent-border)' : 'var(--border)'}`,
                          background: checked ? 'var(--accent-soft)' : 'var(--bg)',
                        }}
                      >
                        <label
                          className="checkbox-label"
                          style={{ flex: 1, minWidth: 0 }}
                          title={ref.descKo}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTopic(ref.id)}
                          />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              fontWeight: checked ? 600 : 500,
                            }}
                          >
                            {ref.labelKo}
                          </span>
                        </label>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 6px', fontSize: 10.5 }}
                          onClick={() => void openPreview(ref.id, ref.labelKo)}
                          title={`${ref.filename} 원문 미리보기`}
                        >
                          ~{Math.round(ref.approxTokens / 100) / 10}k
                        </button>
                      </div>
                    );
                  })}
                </div>

                {previewRefDoc && (
                  <div style={{ marginTop: 8 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 4,
                        fontSize: 11.5,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <strong>
                        {previewRefDoc.title} (~{previewRefDoc.approxTokens.toLocaleString()} tok)
                      </strong>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: '2px 6px', fontSize: 11 }}
                        onClick={() => preserveScroll(() => setPreviewRefDoc(null))}
                      >
                        닫기
                      </button>
                    </div>
                    <pre
                      className="code-block mono"
                      style={{ maxHeight: 220, overflowY: 'auto', fontSize: 11 }}
                    >
                      {previewRefDoc.content}
                    </pre>
                  </div>
                )}

                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-subtle)' }}>
                  원 제작자 허가 하에 내장된 risu-devkit 순수 문법 문서입니다 (필요한 주제만 체크하면 토큰을 절약할 수 있습니다).
                </div>
              </div>
            );
          })()}

          <div className="field-group" style={{ marginBottom: 8 }}>
            <label className="field-label">{t('aiSystemPromptModeLabel')}</label>
            <select
              className="select"
              value={systemPromptMode}
              onChange={(e) => setSystemPromptMode(e.target.value as SystemPromptMode)}
            >
              <option value="append">{t('aiSystemPromptModeAppend')}</option>
              <option value="prepend">{t('aiSystemPromptModePrepend')}</option>
              <option value="replace">{t('aiSystemPromptModeReplace')}</option>
              <option value="full-raw">{t('aiSystemPromptModeFullRaw')}</option>
            </select>
          </div>

          {systemPromptMode === 'full-raw' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11.5,
                color: 'var(--info)',
                marginBottom: 6,
              }}
            >
              <IconInfo size={13} />
              <span>{t('aiFullRawHint')}</span>
            </div>
          )}

          <textarea
            className="textarea mono"
            style={{ minHeight: systemPromptMode === 'full-raw' ? 140 : 84, fontSize: 12 }}
            placeholder={t('aiSystemPromptPlaceholder')}
            value={customSystemPrompt}
            onChange={(e) => setCustomSystemPrompt(e.target.value)}
          />

          <div className="field-group" style={{ marginTop: 10 }}>
            <label className="field-label">{t('aiPostHistoryPromptLabel')}</label>
            <textarea
              className="textarea"
              style={{ minHeight: 62, fontSize: 12 }}
              placeholder={t('aiPostHistoryPromptPlaceholder')}
              value={postHistoryPrompt}
              onChange={(e) => setPostHistoryPrompt(e.target.value)}
            />
          </div>
        </div>

        {testResult && (
          <div
            style={{
              padding: 8,
              marginBottom: 12,
              borderRadius: 6,
              fontSize: 12,
              background: testResult.ok ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.16)',
              border: `1px solid ${testResult.ok ? '#22c55e' : '#ef4444'}`,
              color: testResult.ok ? '#bbf7d0' : '#fecaca',
            }}
          >
            {testResult.text}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            className="btn"
            disabled={testing || saving}
            onClick={() => void handleTest()}
          >
            {testing ? t('aiTesting') : t('aiTestBtn')}
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            {!inline && (
              <button type="button" className="btn" onClick={onClose}>
                {t('cancel')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !customBodyValidation.ok}
              onClick={() => void handleSave()}
            >
              {saving ? t('saving') : t('aiSaveConfigBtn')}
            </button>
          </div>
        </div>
      </div>
  );

  if (inline) return bodyContent;
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      {bodyContent}
    </div>
  );
}
