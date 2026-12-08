# AGENTS.md — TOME (Typed Ontology & Markdown Engine)

This file is the canonical operating manual for any AI agent (and human contributor) working in the `TOME` repository.

---

## 1. Project Identity

- **Name**: **TOME** (*Typed Ontology & Markdown Engine*)
- **Purpose**: A **Docs-as-Code compiler, static linter, simulator, and Git-native RisuAI Bot Authoring IDE** for building RisuAI Character Cards (`.json`, `.charx`), Lorebooks, and Modules (`.risum` / `.module.charx`) from Git-tracked Markdown & YAML sources — designed to evolve into an **AI API-assisted authoring studio** grounded in `AGENTS.md`, `docs/adr/`, and `world/` SSOT documents.
- **1st Reference Target**: `afterglow` (50-NPC urban fantasy sandbox) — used to validate real-world scale, backward-compatible adapters, SSOT governance, and multi-worktree Orca ergonomics.
- **Tech Stack**: TypeScript (Node.js 22+) monorepo (`@tome/core`, `@tome/cli`, `@tome/studio` with React + Vite).

---

## 2. Non-Negotiable Architectural Guardrails

1. **Filesystem / Git = Single Source of Truth (SSOT)**:
   - TOME MUST NEVER introduce an opaque internal database (IndexedDB/SQLite/KV store) that owns bot content.
   - Bot content (`bot/`, `bot.yaml`, `assets/`) AND governance/design docs (`AGENTS.md`, `docs/adr/`, `world/`) live strictly as Git-tracked files inside the target bot repository.
   - Every Studio editing feature MUST write clean, minimal, diff-friendly edits back to target files (`packages/studio/src/server/writeback.ts`), enforce strict workspace path isolation (`assertInsideWorkspace`), and NEVER silently rewrite unrelated blocks or YAML comments.
2. **Core Engine Purity (`@tome/core`)**:
   - All parsing, linting, CBS/toggle analysis, token estimation, keyword probing, regex/CSS simulation, and `.json`/`.charx`/`.risum` compilation MUST live in `@tome/core` with zero filesystem, terminal, UI, or LLM/network coupling.
   - CLI (`@tome/cli`), Studio (`@tome/studio`), and any future AI API adapter are thin shells over `@tome/core` via the immutable `WorkspaceSnapshot` boundary ([ADR-0001](./docs/adr/0001-pure-core-and-snapshot-io-boundary.md)).
3. **JS Regex & RisuAI Spec Fidelity**:
   - Simulate `customScripts` using native JS `RegExp` semantics matching RisuAI (`editdisplay`, `editoutput`, `editinput`, `editprocess`, `edittrans`).
   - Always consult installed RisuAI reference skills (`risuai-bot-maker`, `risuai-modules`) before implementing or changing `.json`, `.charx`, `.risum`, CBS, CSS scoping, or lorebook decorator behavior.
4. **No Risu Engine Fork Bloat**:
   - TOME is a compiler, validator, simulator, and Git-native authoring IDE — NOT an Electron LLM chat client or a fork of RisuAI/RisuBard. Keep dependencies lean and licensing clean.
5. **AI API Authoring Layer Guardrails (Upcoming)**:
   - Future LLM API integrations (OpenAI-compatible / Anthropic / Gemini) MUST live in a dedicated server-side adapter outside `@tome/core`.
   - **Secret Isolation**: API keys and provider credentials MUST stay strictly in local environment variables or machine-local user config (`~/.tome/`) — NEVER written into a bot repository (`bot.yaml`, `bot/`, `world/`, or lorebook entries).
   - **Context Grounding & Safety Gate**: AI-assisted generation/edits MUST load the target repo's `AGENTS.md`, active `docs/adr/`, and relevant `world/` SSOT docs as context, present a reviewable minimal diff before writing, and run `tome check` validation before publication.
6. **Web Studio UI Invariants**:
   - **Korean-first i18n**: Default Studio UI language is Korean (`ko`) with an explicit `한국어 / English` switcher persisted in `localStorage`.
   - Preserve `scrollTop` on both outer and inner scrollable containers across re-renders (capture + restore synchronously and via `requestAnimationFrame`); reset scroll to `0` only on explicit navigation.
   - Preserve active `<input>`/`<textarea>` focus when filtering or live-updating lists (update only the list sub-container).
   - Visually distinguish clickable action buttons from static status badges, show explicit `ON`/`OFF` states on every toggle, provide "Select All" on multi-select lists, and include quick navigation (Back-to-Top / collapsible drawers) for long views.

---

## 3. Repository Structure

```text
TOME/
├── AGENTS.md                 # Canonical agent guide (this file)
├── CLAUDE.md                 # Claude Code entrypoint
├── GEMINI.md                 # Gemini / Antigravity entrypoint
├── README.md                 # Human-facing overview & quickstart
├── docs/
│   ├── ARCHITECTURE.md       # Detailed Core/CLI/Studio design & schemas
│   ├── M1-CONTRACT.md        # M1 compiler contract & acceptance cases
│   ├── adr/                  # Mandatory Architecture Decision Records (0001..NNNN)
│   └── notes/                # Design audits & empirical notes
├── packages/
│   ├── core/                 # Pure TS parser, linter, CBS/regex/CSS simulator, emitters
│   ├── cli/                  # `tome` binary (check, explain, probe, build, studio)
│   └── studio/               # Git-native 3-pane Authoring IDE (HTTP/WS + write-back + React SPA)
└── scripts/                  # Temporary parity/verification scripts (no hardcoded paths)
```

---

## 4. Development, ADR & Git Hygiene

- Converse with the user in **Korean**; keep code identifiers, CLI flags, schemas, and technical docs accurate.
- **Always document ADRs**: Record every consequential architectural or design decision in `docs/adr/NNNN-short-title.md` (Context, Decision, Consequences) and keep `docs/adr/README.md` updated.
- Prefer **small, atomic commits** per logical change.
- **Never** add AI co-author trailers (`Co-Authored-By: ...`) to git commits.
- Keep relative links inside markdown docs (`./docs/ARCHITECTURE.md`) and avoid hardcoding machine-specific paths in committed source code.
- Never copy external bot content (e.g., `afterglow`) into the TOME repository; run parity tests against external paths passed as arguments.
- Always run `pnpm build && pnpm typecheck && pnpm test` before committing code changes.
