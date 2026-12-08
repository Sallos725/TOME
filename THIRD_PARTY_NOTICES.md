# Third-Party Notices & Credits

TOME is distributed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [`LICENSE`](./LICENSE)).

---

## 1. RisuAI RPack Substitution Tables (`packages/core/src/rpack.ts`)

- **Upstream**: [kwaroran/RisuAI](https://github.com/kwaroran/RisuAI) (`src/ts/rpack/rpack_map.bin`)
- **License**: **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** for non-RisuAI applications
- **Upstream Dual-License Notice**:
  > Rpack.js is dual-licensed under the MIT License and AGPL-3.0 License.
  > If you are using Rpack.js in other applications rather than Risuai, or you are trying to embed Risuai inside your own application, you must follow the AGPL-3.0 License.
  > If you are using Rpack.js only within Risuai, you may use it under the MIT License.
- **Compliance**: TOME includes the full AGPL-3.0 license text in [`LICENSE`](./LICENSE) and distributes the entire repository under `AGPL-3.0-only`.

---

## 2. `risu-devkit` RisuAI Reference Documentation (`packages/studio/skills/risu-devkit/`)

- **Source**: `risu-devkit` RisuAI authoring reference documentation (`cbs-quick-ref.md`, `lorebook.md`, `regex.md`, `module.md`, `character-fields.md`, `lua.md`, `triggers.md`, `html-css.md`, `core-patterns.md`, `interop.md`)
- **Attribution**: Included with **explicit permission from the original `risu-devkit` author** (credit details and community reference link will be noted in the public release post).
- **Scope in TOME**: Only the pure RisuAI syntax/specification Markdown reference files are bundled for optional on-demand AI context injection inside TOME Studio. Standalone Python/PowerShell scripts and non-Git manual backup templates from the original skill pack are omitted because TOME provides its own Git-native TypeScript compiler and diff-review workflow.

---

## 3. SDStudio NovelAI Protocol Reference & Workflow Inspiration (`packages/studio/src/server/forge/`)

- **Upstream**: [sunho/SDStudio](https://github.com/sunho/SDStudio) & [Dd154663/SDStudio](https://github.com/Dd154663/SDStudio)
- **License**: **MIT License**
- **Scope in TOME**: NovelAI V5 / V4.5 / V4 model capability metadata, quality/UC preset tables, digit-edged weight group padding rules, and the Scene Generator + Image Worldcup workflow design in TOME Asset Forge were informed by SDStudio's MIT-licensed implementation. TOME implements its own clean Git-native server adapter and Studio UI without Electron or SDStudio's local database.
