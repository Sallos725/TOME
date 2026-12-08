import { useEffect, useState } from 'react';
import type { AiProviderKind, AiPublicConfig } from '../../server/ai-config.js';
import { useI18n } from '../i18n.js';

interface AiSettingsModalProps {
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
};

export function AiSettingsModal({ onClose, onUpdated, onToast }: AiSettingsModalProps) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<AiPublicConfig | null>(null);
  const [provider, setProvider] = useState<AiProviderKind>('openai-compatible');
  const [baseUrl, setBaseUrl] = useState(PROVIDER_DEFAULTS['openai-compatible'].baseUrl);
  const [model, setModel] = useState(PROVIDER_DEFAULTS['openai-compatible'].model);
  const [apiKey, setApiKey] = useState('');
  const [temperature, setTemperature] = useState('0.4');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void (async () => {
      const resp = await fetch('/api/ai/config', { cache: 'no-store' });
      if (resp.ok) {
        const cfg = (await resp.json()) as AiPublicConfig;
        setLoaded(cfg);
        setProvider(cfg.provider);
        setBaseUrl(cfg.baseUrl);
        setModel(cfg.model);
        setTemperature(String(cfg.temperature));
      }
    })();
  }, []);

  const handleProviderChange = (next: AiProviderKind) => {
    setProvider(next);
    setBaseUrl(PROVIDER_DEFAULTS[next].baseUrl);
    setModel(PROVIDER_DEFAULTS[next].model);
  };

  const handleSave = async (clearApiKey = false) => {
    setSaving(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          apiKey: apiKey.trim() || undefined,
          clearApiKey,
          temperature: Number(temperature) || 0.4,
        }),
      });
      const data = (await resp.json()) as { ok: boolean; config?: AiPublicConfig; error?: string };
      if (!resp.ok || !data.ok || !data.config) {
        onToast(data.error ?? 'Failed to save AI config', true);
      } else {
        setLoaded(data.config);
        setApiKey('');
        onUpdated(data.config);
        onToast('AI API 설정을 로컬(~/.tome/ai-config.json)에 저장했습니다');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    // Save pending edits first so test uses current inputs
    await handleSave(false);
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

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="card-header">
          <h3 className="card-title">🔑 {t('aiSettingsTitle')}</h3>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        <div
          style={{
            padding: '8px 10px',
            marginBottom: 12,
            borderRadius: 6,
            background: 'rgba(56, 189, 248, 0.12)',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            fontSize: 12,
            color: '#bae6fd',
          }}
        >
          🔒 {t('aiSettingsSecurityNote')}
          {loaded && (
            <div className="mono" style={{ marginTop: 3, opacity: 0.85 }}>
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
              <option value="gemini">Google Gemini</option>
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

        <div className="field-group" style={{ marginBottom: 10 }}>
          <label className="field-label">{t('aiBaseUrlLabel')}</label>
          <input
            type="text"
            className="input mono"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </div>

        <div className="field-group" style={{ marginBottom: 10 }}>
          <label className="field-label">{t('aiModelLabel')}</label>
          <input
            type="text"
            className="input mono"
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
        </div>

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
              placeholder={loaded?.hasApiKey ? loaded.apiKeyHint : 'sk-...'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            {loaded?.hasApiKey && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving}
                onClick={() => void handleSave(true)}
              >
                {t('aiClearKey')}
              </button>
            )}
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
            <button type="button" className="btn" onClick={onClose}>
              {t('cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void handleSave(false)}
            >
              {saving ? t('saving') : t('aiSaveConfigBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
