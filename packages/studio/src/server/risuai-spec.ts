import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * TOME Built-in RisuAI Core Specification Cheat Sheet.
 *
 * Original, concise reference authored specifically for TOME Git-native authoring
 * (excludes non-Git manual backup / build.ps1 conventions). Users can toggle this
 * on/off in Settings or AI Chat, and optionally attach deep-dive topics from the
 * bundled `risu-devkit` reference library (included with original author's permission).
 */
export const TOME_BUILTIN_RISUAI_SPEC = `# TOME Built-in RisuAI Core Syntax Reference

## 1. CBS (Curly Brace Syntax)
- Conditionals: \`{{#when::condition}}...{{:else}}...{{/when}}\`
  - Toggle check: \`{{#when::{{getglobalvar::toggle_my_key}}::is::1}}...{{/when}}\`
  - Always match every \`{{#when}}\` with a closing \`{{/when}}\` (never leave unclosed blocks).
- Variables:
  - Read: \`{{getvar::name}}\` (chat var), \`{{getglobalvar::toggle_key}}\` (custom toggle).
  - Write: \`{{setvar::name::value}}\`, \`{{addvar::name::1}}\` — **ONLY executes in user/AI message text**, NEVER inside regex \`out\` replacements.
- Avoid non-working CBS constructs: do NOT invent \`{{// comment}}\`, \`{{:}}\`, or \`{{func::}}\`.
- Standard macros: \`{{user}}\`, \`{{char}}\`, \`{{random::A::B}}\`, \`{{pick::A::B}}\`.

## 2. Lorebook Decorators (\`@@...\`)
- **Placement rule**: All \`@@decorator\` lines MUST appear at the **very top** of the lorebook entry body (before any prose or CBS).
- Common decorators supported by RisuAI & TOME Probe:
  - \`@@depth N\` — Inject at depth \`N\` from the bottom of chat history (\`@@depth 0\` = very bottom).
  - \`@@role system | user | assistant\` — Message role when using \`@@depth\`.
  - \`@@dont_activate\` — Prevent normal activation (useful for data/config entries or manual-only blocks).
  - \`@@activate_only_after N\` / \`@@activate_only_every N\` — Turn-count gating.
  - \`@@probability N\` — Activation probability percentage (0–100).
  - \`@@additional_keys A,B\` / \`@@exclude_keys A,B\` / \`@@exclude_keys_all A,B\` — Secondary/negative keyword filters.
  - \`@@match_full_word\` / \`@@match_partial_word\` — Word boundary matching.
  - \`@@scan_depth N\` — Override history scan window for this entry.
  - \`@@position pt | before_desc | after_desc | ...\` — Prompt insertion anchor.
- Key hygiene: avoid empty keys when \`alwaysActive: false\`, and avoid 1-character keys that cause constant false triggers.

## 3. Regex \`customScripts\`
- JSON/YAML schema uses **singular \`flag\`** (e.g. \`g\`, \`gi\`, \`gms\`), NOT \`flags\`.
- Valid script types:
  - \`editdisplay\`: transforms rendered UI/HUD HTML (does not mutate stored chat history).
  - \`editoutput\`: mutates AI model output text.
  - \`editinput\`: mutates user input text.
  - \`editprocess\`: transforms text in the outgoing LLM prompt request.
  - \`edittrans\`: transforms translation output.
- Patterns execute with native **JavaScript \`RegExp\`** semantics (use \`[\\s\\S]*?\` instead of PCRE-only flags).

## 4. Custom Toggles & Default Variables
- \`customModuleToggle\` syntax:
  - Group wrapper: \`=Group Title=group\` ... \`==groupEnd\` (leading \`=\` is mandatory so RisuAI renders the group heading).
  - Toggle entries: \`key=Label\` (boolean check), \`key=Label=select=Opt1,Opt2\`, \`key=Label=text\`.
- \`defaultVariables\` syntax: \`key=value\` (one per line, \`=\` delimiter, NOT colon \`:\`).

## 5. HTML / CSS & Packaging
- Scope custom HUD CSS to dedicated class names (e.g. \`.tome-hud\`, \`.x-risu-*\`) so styles never break RisuAI's main chat layout or dark/light themes.
- Export formats supported by TOME:
  - Character cards: CCv3 \`.json\` and asset-bundled \`.charx\`.
  - Modules: modern \`.module.charx\` (preferred) and legacy \`.risum\`.
- Korean authoring convention: prefer **"페소"** / **"페르소나"** over **"자캐"** in Korean RisuAI bot cards, labels, and UI text.
`;

export function estimateApproxTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 3.5));
}

export interface BundledRisuReferenceTopic {
  id: string;
  filename: string;
  labelKo: string;
  labelEn: string;
  descKo: string;
  descEn: string;
}

export interface BundledRisuReferenceInfo extends BundledRisuReferenceTopic {
  available: boolean;
  approxTokens: number;
}

export const BUNDLED_RISU_TOPICS: readonly BundledRisuReferenceTopic[] = [
  {
    id: 'cbs-quick-ref',
    filename: 'cbs-quick-ref.md',
    labelKo: 'CBS 빠른 참조',
    labelEn: 'CBS Quick Ref',
    descKo: '조건문({{#when}}), 변수(getvar/setvar), 배열·수식 매크로 요약',
    descEn: 'Conditionals ({{#when}}), variables, array/math CBS macros',
  },
  {
    id: 'lorebook',
    filename: 'lorebook.md',
    labelKo: '로어북 · @@데코레이터',
    labelEn: 'Lorebook & @@Decorators',
    descKo: '@@depth, @@role, @@dont_activate, 재귀 스캔, 활성화 규칙 상세',
    descEn: '@@depth, @@role, @@dont_activate, recursive scan & activation rules',
  },
  {
    id: 'regex',
    filename: 'regex.md',
    labelKo: '정규식 스크립트',
    labelEn: 'Regex Scripts',
    descKo: 'editdisplay/editoutput/editprocess, flag 단수형, 실행 순서',
    descEn: 'editdisplay/editoutput/editprocess, singular flag, execution order',
  },
  {
    id: 'module',
    filename: 'module.md',
    labelKo: '모듈 · 커스텀 토글',
    labelEn: 'Modules & Toggles',
    descKo: '.module.charx/.risum 모듈 구조, 토글 그룹(=이름=group), 네임스페이스',
    descEn: 'Module structure, toggle groups (=Name=group), namespaces',
  },
  {
    id: 'character-fields',
    filename: 'character-fields.md',
    labelKo: '캐릭터 고급 필드',
    labelEn: 'Character Fields',
    descKo: '글로벌 노트 덮어쓰기, 시스템 프롬프트, 깊이 프롬프트, 기본변수',
    descEn: 'Global note override, system prompt, depth prompt, default vars',
  },
  {
    id: 'core-patterns',
    filename: 'core-patterns.md',
    labelKo: '상태창 · 버튼 핵심 패턴',
    labelEn: 'Core HUD & Button Patterns',
    descKo: '상태창 렌더링, risu-btn 인터랙션, 초기 셋업 실전 패턴',
    descEn: 'Status HUD rendering, risu-btn interactions, onboarding patterns',
  },
  {
    id: 'html-css',
    filename: 'html-css.md',
    labelKo: 'HTML · CSS 스타일링',
    labelEn: 'HTML & CSS Styling',
    descKo: 'backgroundHTML, 스타일 격리, 다크/라이트 대응 CSS 작성법',
    descEn: 'backgroundHTML, scoped CSS, dark/light theme compatibility',
  },
  {
    id: 'lua',
    filename: 'lua.md',
    labelKo: 'Lua 트리거',
    labelEn: 'Lua Triggers',
    descKo: 'RisuAI Lua API, 상태 저장, 비동기 콜백, 채팅 조작',
    descEn: 'RisuAI Lua API, state storage, async callbacks, chat helpers',
  },
  {
    id: 'triggers',
    filename: 'triggers.md',
    labelKo: 'V2 트리거 · 권한',
    labelEn: 'V2 Triggers & Effects',
    descKo: 'V2 트리거 조건·효과, lowLevelAccess 권한, 실행 시점',
    descEn: 'V2 trigger conditions/effects, lowLevelAccess permissions',
  },
  {
    id: 'interop',
    filename: 'interop.md',
    labelKo: '계층 간 변수 · 실행 순서',
    labelEn: 'Cross-Layer Interop',
    descKo: 'CBS·로어북·정규식·Lua·토글 간 변수 공유 및 디버깅',
    descEn: 'Variable passing & execution order across CBS, regex, Lua, lore',
  },
] as const;

const VALID_TOPIC_MAP = new Map<string, BundledRisuReferenceTopic>(
  BUNDLED_RISU_TOPICS.map((t) => [t.id, t]),
);

export function normalizeSelectedRisuRefs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_TOPIC_MAP.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function resolveBundledRisuSkillsDir(): string {
  const envDir = process.env.TOME_STUDIO_SKILLS_DIR?.trim();
  if (envDir) {
    const candidate = path.resolve(envDir, 'risu-devkit');
    if (existsSync(candidate)) return candidate;
    if (existsSync(path.resolve(envDir))) return path.resolve(envDir);
  }
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(serverDir, '..', '..', 'skills', 'risu-devkit'),
    path.resolve(serverDir, 'skills', 'risu-devkit'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0]!;
}

let cachedCatalog: BundledRisuReferenceInfo[] | null = null;
let cachedCatalogDir = '';

export function listBundledRisuReferences(): BundledRisuReferenceInfo[] {
  const dir = resolveBundledRisuSkillsDir();
  if (cachedCatalog && cachedCatalogDir === dir) {
    return cachedCatalog;
  }
  const list: BundledRisuReferenceInfo[] = BUNDLED_RISU_TOPICS.map((topic) => {
    const full = path.join(dir, topic.filename);
    if (!existsSync(full)) {
      return { ...topic, available: false, approxTokens: 0 };
    }
    try {
      const content = readFileSync(full, 'utf8');
      return {
        ...topic,
        available: true,
        approxTokens: estimateApproxTokens(content),
      };
    } catch {
      return { ...topic, available: false, approxTokens: 0 };
    }
  });
  cachedCatalog = list;
  cachedCatalogDir = dir;
  return list;
}

export async function readBundledRisuReference(
  topicId: string,
): Promise<{ topic: BundledRisuReferenceTopic; content: string; approxTokens: number } | null> {
  const topic = VALID_TOPIC_MAP.get(topicId);
  if (!topic) return null;
  const dir = resolveBundledRisuSkillsDir();
  const full = path.join(dir, topic.filename);
  if (!existsSync(full)) return null;
  const content = await readFile(full, 'utf8');
  return {
    topic,
    content,
    approxTokens: estimateApproxTokens(content),
  };
}

const MAX_REF_INJECT_CHARS = 55_000;

export async function loadSelectedBundledRisuReferences(
  topicIds: string[],
): Promise<{ markdown: string; loadedIds: string[]; approxTokens: number }> {
  const normalized = normalizeSelectedRisuRefs(topicIds);
  if (normalized.length === 0) {
    return { markdown: '', loadedIds: [], approxTokens: 0 };
  }
  const sections: string[] = [];
  const loadedIds: string[] = [];
  let totalChars = 0;

  for (const id of normalized) {
    const doc = await readBundledRisuReference(id);
    if (!doc) continue;
    const remaining = MAX_REF_INJECT_CHARS - totalChars;
    if (remaining < 400) break;
    const body =
      doc.content.length > remaining
        ? `${doc.content.slice(0, remaining)}\n\n...(truncated)`
        : doc.content;
    sections.push(`## [risu-devkit: ${doc.topic.filename}]\n${body}`);
    loadedIds.push(id);
    totalChars += body.length;
  }

  const markdown = sections.join('\n\n');
  return {
    markdown,
    loadedIds,
    approxTokens: estimateApproxTokens(markdown),
  };
}
