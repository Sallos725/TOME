# AGENTS.md — TOME (Typed Ontology & Markdown Engine)

This file is the canonical operating manual for any AI agent working in the `TOME` repository.

---

## 1. Project Identity

- **Name**: **TOME** (*Typed Ontology & Markdown Engine*)
- **Purpose**: A reusable **Docs-as-Code compiler, linter, simulator, and local web studio** for building RisuAI Character Cards (`.json`, `.charx`), Lorebooks, and Modules (`.risum`) from Git-tracked Markdown & YAML sources.
- **1st Reference Target**: `afterglow` (50-NPC urban fantasy sandbox) — used to validate real-world scale, backward-compatible adapters, and multi-worktree Orca ergonomics.
- **Tech Stack**: TypeScript (Node.js 22+) unified across Core Engine, CLI (`tome`), and Local Web Studio (`localhost` SPA).

---

## 2. Non-Negotiable Architectural Guardrails

1. **Filesystem = Single Source of Truth (SSOT)**:
   - TOME MUST NEVER introduce an opaque internal database (IndexedDB/SQLite/KV store) that owns bot content.
   - Bot content lives strictly in Git-tracked Markdown/YAML/CSS/asset files inside the target bot repository.
   - Any future UI editing feature MUST write clean, minimal, diff-friendly edits back to the target files and never silently rewrite unrelated formatting.
2. **Core Engine Purity**:
   - All parsing, linting, CBS/toggle analysis, token estimation, keyword probing, regex simulation, and `.json`/`.charx`/`.risum` compilation MUST live in the Core Engine with zero UI or terminal coupling.
   - CLI and Local Web Studio are thin adapters over the same Core Engine.
3. **JS Regex & RisuAI Spec Fidelity**:
   - Simulate `customScripts` using native JS `RegExp` semantics matching RisuAI (`editdisplay`, `editoutput`, `editinput`, `editprocess`).
   - Always consult installed RisuAI reference skills (`risuai-bot-maker`, `risuai-modules`) before implementing or changing `.json`, `.charx`, `.risum`, CBS, or lorebook decorator behavior.
4. **No Risu Engine Fork Bloat**:
   - TOME is a compiler, validator, simulator, and visual workbench — NOT an Electron LLM chat client or a fork of RisuAI/RisuBard. Keep dependencies lean and maintainable.
5. **Web Studio UI Invariants**:
   - Preserve `scrollTop` on both outer and inner scrollable containers across re-renders (capture + restore synchronously and via `requestAnimationFrame`); reset scroll to `0` only on explicit tab/page navigation.
   - Preserve active `<input>`/`<textarea>` focus when filtering or live-updating lists (update only the list sub-container).
   - Visually distinguish interactive buttons from static badges, show explicit ON/OFF states on every toggle, provide "Select All" on multi-select lists, and include quick navigation for long views.

---

## 3. Repository Structure (Planned)

```text
TOME/
├── AGENTS.md                 # Canonical agent guide (this file)
├── CLAUDE.md                 # Claude Code entrypoint
├── GEMINI.md                 # Gemini / Antigravity entrypoint
├── README.md                 # Human-facing overview & quickstart
├── docs/
│   └── ARCHITECTURE.md       # Detailed Core/CLI/Studio design & schemas
├── packages/                 # (M1+) Workspace packages
│   ├── core/                 # Pure TS parser, linter, simulator, compilers
│   ├── cli/                  # `tome` binary (init, check, probe, build, studio)
│   └── studio/               # Local Web Studio SPA + dev file-watch server
└── fixtures/                 # (M1+) Minimal synthetic test bots for unit/e2e tests
```

---

## 4. Development & Git Hygiene

- Converse with the user in **Korean**; keep code identifiers, CLI flags, schemas, and technical docs accurate.
- Prefer **small, atomic commits** per logical change.
- **Never** add AI co-author trailers (`Co-Authored-By: ...`) to git commits.
- Keep relative links inside markdown docs (`./docs/ARCHITECTURE.md`) and avoid hardcoding machine-specific paths in committed source code.
- Always run unit/lint/type checks before committing code changes once `package.json` is initialized.
