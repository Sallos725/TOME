import { useState } from 'react';
import type { TokenizerKind } from '@tome/core';
import type { AiPublicConfig } from '../../server/ai-config.js';
import { useI18n, type Locale } from '../i18n.js';
import type { StudioFontScale, StudioTheme } from '../theme.js';
import { AiSettingsModal } from './AiSettingsModal.js';
import { IconBot, IconCpu, IconPalette, IconPlug, IconSettings } from './Icons.js';

export type SettingsTab = 'appearance' | 'tokenizer' | 'ai' | 'mcp';

interface SettingsViewProps {
  initialTab?: SettingsTab;
  targetDir: string;
  theme: StudioTheme;
  onChangeTheme: (t: StudioTheme) => void;
  fontScale: StudioFontScale;
  onChangeFontScale: (s: StudioFontScale) => void;
  aiConfig: AiPublicConfig | null;
  onAiConfigUpdated: (cfg: AiPublicConfig) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

const THEME_CARDS: Array<{
  id: StudioTheme;
  title: string;
  descKo: string;
  descEn: string;
  swatches: [string, string, string, string, string];
}> = [
  {
    id: 'catppuccin-mocha',
    title: 'Catppuccin Mocha (기본)',
    descKo: '부드러운 파스텔 다크 · 장시간 로어북/세계관 집필에 최적화',
    descEn: 'Soothing pastel dark palette (Default)',
    swatches: ['#1e1e2e', '#181825', '#313244', '#cba6f7', '#a6e3a1'],
  },
  {
    id: 'catppuccin-latte',
    title: 'Catppuccin Latte (라이트)',
    descKo: '눈부심이 적은 따뜻한 라이트 팔레트',
    descEn: 'Warm low-glare Catppuccin light theme',
    swatches: ['#eff1f5', '#e6e9ef', '#ccd0da', '#8839ef', '#40a02b'],
  },
  {
    id: 'midnight-slate',
    title: 'Midnight Slate (클래식)',
    descKo: '고대비 딥 블루 슬레이트 다크 테마',
    descEn: 'High-contrast deep blue slate dark theme',
    swatches: ['#0d1017', '#151a24', '#1d2433', '#638cff', '#22c55e'],
  },
];

const TOKENIZER_OPTIONS: Array<{
  id: TokenizerKind;
  name: string;
  badge: string;
  descKo: string;
  descEn: string;
}> = [
  {
    id: 'approx',
    name: 'approx-bpe-v1',
    badge: '초고속 · 근사',
    descKo: '즉시 계산되는 경량 근사치 (메모리 부담 최소, 실시간 편집 시 가장 빠름)',
    descEn: 'Ultra-fast heuristic approximation (zero BPE table overhead)',
  },
  {
    id: 'o200k',
    name: 'o200k_base (GPT-4o / GPT-5)',
    badge: '정밀 BPE',
    descKo: 'OpenAI 최신 o200k_base BPE 토크나이저로 한국어·영문 토큰을 정확히 계산합니다.',
    descEn: 'Exact OpenAI o200k_base BPE tokenizer (GPT-4o / o1 / o3 / GPT-5)',
  },
  {
    id: 'cl100k',
    name: 'cl100k_base (GPT-4 / Claude 기준)',
    badge: '정밀 BPE',
    descKo: '전통적인 cl100k_base BPE 토크나이저로 RisuAI 표준 예산 기준에 맞춰 계산합니다.',
    descEn: 'Exact cl100k_base BPE tokenizer (GPT-4 / classic RisuAI reference)',
  },
];

export function SettingsView({
  initialTab = 'appearance',
  targetDir,
  theme,
  onChangeTheme,
  fontScale,
  onChangeFontScale,
  aiConfig,
  onAiConfigUpdated,
  onToast,
}: SettingsViewProps) {
  const { t, locale, setLocale } = useI18n();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [savingTokenizer, setSavingTokenizer] = useState(false);

  const activeTokenizer: TokenizerKind = aiConfig?.tokenizer ?? 'approx';

  const handleTokenizerSelect = async (next: TokenizerKind) => {
    setSavingTokenizer(true);
    try {
      const resp = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenizer: next }),
      });
      const data = (await resp.json()) as { ok: boolean; config?: AiPublicConfig; error?: string };
      if (!resp.ok || !data.ok || !data.config) {
        onToast(data.error ?? 'Failed to update tokenizer', true);
      } else {
        onAiConfigUpdated(data.config);
        onToast(`토크나이저를 "${next}"로 변경하고 예산을 재계산했습니다`);
      }
    } finally {
      setSavingTokenizer(false);
    }
  };

  const mcpAgyCmd = `agy mcp add tome -- tome mcp --target "${targetDir}"`;
  const mcpJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        tome: {
          command: 'tome',
          args: ['mcp', '--target', targetDir],
        },
      },
    },
    null,
    2,
  );

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} 복사 완료`);
    } catch {
      onToast('클립보드 복사에 실패했습니다', true);
    }
  };

  return (
    <div style={{ maxWidth: 920 }}>
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <IconSettings size={17} style={{ color: 'var(--accent)' }} />
              <span>{t('settingsTitle')}</span>
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              {t('settingsSubtitle')}
            </div>
          </div>
        </div>

        <div className="seg-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'appearance'}
            className={`seg-tab${tab === 'appearance' ? ' active' : ''}`}
            onClick={() => setTab('appearance')}
          >
            <IconPalette size={14} />
            <span>{t('settingsTabAppearance')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'tokenizer'}
            className={`seg-tab${tab === 'tokenizer' ? ' active' : ''}`}
            onClick={() => setTab('tokenizer')}
          >
            <IconCpu size={14} />
            <span>
              {t('settingsTabTokenizer')} ({activeTokenizer})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ai'}
            className={`seg-tab${tab === 'ai' ? ' active' : ''}`}
            onClick={() => setTab('ai')}
          >
            <IconBot size={14} />
            <span>{t('settingsTabAi')}</span>
            {aiConfig?.hasCredentials && (
              <span
                className="live-dot ok"
                style={{ width: 6, height: 6, boxShadow: 'none' }}
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'mcp'}
            className={`seg-tab${tab === 'mcp' ? ' active' : ''}`}
            onClick={() => setTab('mcp')}
          >
            <IconPlug size={14} />
            <span>{t('settingsTabMcp')}</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Appearance & Language */}
      {tab === 'appearance' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card">
            <h3 className="card-title" style={{ marginBottom: 12 }}>
              <IconPalette size={15} style={{ color: 'var(--accent)' }} />
              <span>{t('settingsThemeLabel')}</span>
            </h3>
            <div className="theme-grid">
              {THEME_CARDS.map((card) => {
                const active = theme === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    className={`theme-card${active ? ' active' : ''}`}
                    onClick={() => {
                      onChangeTheme(card.id);
                      onToast(`테마 적용: ${card.title}`);
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <strong style={{ fontSize: 13 }}>{card.title}</strong>
                      {active && <span className="badge badge-ok">ON</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', textAlign: 'left', marginBottom: 8 }}>
                      {locale === 'ko' ? card.descKo : card.descEn}
                    </div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {card.swatches.map((hex) => (
                        <span
                          key={hex}
                          style={{
                            width: 22,
                            height: 14,
                            borderRadius: 4,
                            background: hex,
                            border: '1px solid rgba(128,128,128,0.35)',
                          }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="form-grid">
              <div className="field-group">
                <label className="field-label">{t('settingsFontScaleLabel')}</label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(
                    [
                      ['compact', '작게 (12.5px)'],
                      ['default', '기본 (13.5px)'],
                      ['comfortable', '크게 (15px)'],
                    ] as Array<[StudioFontScale, string]>
                  ).map(([scale, label]) => (
                    <button
                      key={scale}
                      type="button"
                      className={`btn btn-sm${fontScale === scale ? ' btn-primary' : ''}`}
                      onClick={() => onChangeFontScale(scale)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <label className="field-label">{t('languageLabel')}</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {(
                    [
                      ['ko', '한국어 (KO)'],
                      ['en', 'English (EN)'],
                    ] as Array<[Locale, string]>
                  ).map(([loc, label]) => (
                    <button
                      key={loc}
                      type="button"
                      className={`btn btn-sm${locale === loc ? ' btn-primary' : ''}`}
                      onClick={() => setLocale(loc)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Tokenizer */}
      {tab === 'tokenizer' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: 6 }}>
            <IconCpu size={15} style={{ color: 'var(--accent)' }} />
            <span>{t('settingsTokenizerTitle')}</span>
          </h3>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
            {t('settingsTokenizerDesc')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {TOKENIZER_OPTIONS.map((opt) => {
              const active = activeTokenizer === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingTokenizer}
                  className={`theme-card${active ? ' active' : ''}`}
                  style={{ width: '100%' }}
                  onClick={() => void handleTokenizerSelect(opt.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                      {opt.name}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="badge badge-info">{opt.badge}</span>
                      {active && <span className="badge badge-ok">ACTIVE</span>}
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'left' }}>
                    {locale === 'ko' ? opt.descKo : opt.descEn}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: AI API / Local CLI / System & Post Prompt */}
      {tab === 'ai' && (
        <AiSettingsModal
          inline
          onClose={() => {}}
          onUpdated={onAiConfigUpdated}
          onToast={onToast}
        />
      )}

      {/* Tab 4: MCP Guide */}
      {tab === 'mcp' && (
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: 8 }}>
            <IconPlug size={15} style={{ color: 'var(--accent)' }} />
            <span>{t('settingsMcpTitle')}</span>
          </h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
            {t('settingsMcpDesc')}
          </div>

          <div className="field-group" style={{ marginBottom: 12 }}>
            <label className="field-label">
              <span>Antigravity CLI (agy) 원라인 등록</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyText(mcpAgyCmd, 'agy MCP 명령어')}
              >
                복사
              </button>
            </label>
            <pre className="code-block mono">{mcpAgyCmd}</pre>
          </div>

          <div className="field-group">
            <label className="field-label">
              <span>Claude Code / Cursor / 표준 MCP 설정 JSON</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyText(mcpJsonSnippet, 'MCP JSON 설정')}
              >
                복사
              </button>
            </label>
            <pre className="code-block mono">{mcpJsonSnippet}</pre>
          </div>

          <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>
            노출 도구 6종:{' '}
            <code className="mono">
              tome_check · tome_explain · tome_probe · tome_preview_regex · tome_build · tome_get_context
            </code>
          </div>
        </div>
      )}
    </div>
  );
}
