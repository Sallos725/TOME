/**
 * TOME Built-in RisuAI Core Specification Cheat Sheet.
 *
 * Original, concise reference authored specifically for TOME Git-native authoring
 * (excludes non-Git manual backup / build.ps1 conventions). Users can toggle this
 * on/off in Settings or AI Chat, and optionally attach locally installed skill packs
 * (e.g. ~/.agents/skills/risu-devkit) for deep references.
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
