# M1 implementation contract (proposed)

M1 delivers a shared compiler and four CLI commands for card projects. This draft fills in the observable behavior needed to implement and test the [architecture](./ARCHITECTURE.md). Binary packaging begins in M1.5, the Studio in M2 and standalone module projects in M3.

## Workspace inputs

The CLI resolves `--target` relative to the invoking directory, defaulting to that directory, and reads `bot.yaml` directly inside it. Manifest file paths and globs resolve from the manifest directory. The adapter enumerates files, reads their bytes and supplies the timestamp to Core. Core takes those inputs, returns diagnostics and artifact bytes, and never consults the working directory, wall clock or terminal. Studio uses the same boundary.

For an M1 card, require `schemaVersion: 1`, `kind: card`, a nonempty `id` usable as a single filename component, and `card.name`. An omitted source or script list is empty. An explicitly configured file or glob must resolve to at least one readable file, including greeting globs. An empty greeting file counts as a greeting. With no greetings configured, emit `first_mes: ""` and `alternate_greetings: []`. Reject unsupported schema versions and project kinds before running readers. Validate unknown manifest keys at their YAML locations. Preserve custom entry metadata in the IR.

Within each source, order by manifest-relative path using Unicode code points and slash separators. For `sort: name`, compare basenames first and break ties by full path using the same comparison. A file that matches multiple patterns within one source is read once for that source. Preserve declaration order across sources.

## Worked example

These three files describe the complete input for a synthetic acceptance case. The fixed Unix timestamp also works outside a Git checkout.

`bot.yaml`

```yaml
schemaVersion: 1
kind: card
id: harbor
card:
  name: Harbor
folders:
  - id: places
    name: Places
sources:
  - id: sites
    files: lore/*.md
    format: frontmatter
    folder: places
    defaults: { order: 600 }
build:
  timestamp: fixed:0
```

`lore/01-beacon.md`

```markdown
---
id: beacon
name: Beacon
keys: [beacon]
order: 720
---
The light turns once.
```

`lore/02-quay.md`

```markdown
---
id: quay
name: Quay
keys: [quay]
---
The ferry docks here.
```

The folder entry comes first in both exports. Its reference is U+F000 followed by `folder:harbor-places`. Both children point to that reference. Beacon precedes Quay in the exports even though its insertion order is higher. A probe of the single message `beacon` selects only Beacon. With an empty script list the regex export is exactly `{"type":"regex","data":[]}` as a parsed object.

### Resolution and provenance

1. Resolve folder membership from the matched rule's `folder`, then the source's `folder`, then the block's `folder`, taking the first present value. An unknown folder, duplicate folder ID or duplicate final folder key is a manifest error. Append ungrouped entries after declared folders in source/file/block order and omit their exported parent reference.
2. Start with the reader title, empty key and link lists, order 100 and false boolean flags. Apply the precedence in architecture §2.4. Validate the winning value before constructing the entry. Preserve key list order for both primary and secondary keys. A forced empty list clears inherited keys. Reject a fractional order or a partially numeric string such as `12px`.
3. `explain beacon` reports order 720 from the metadata on line 5 of `lore/01-beacon.md`. `explain quay` reports order 600 from the source default on line 14 of `bot.yaml`. Use an exact ID match first, then an exact title. Multiple title matches return the candidate IDs and a failed lookup. An unknown selector returns a failed lookup.
4. Source spans use manifest-relative paths and inclusive, one-based lines. Emitted line intervals are also one-based and inclusive. Resolve a copied line through the emitted-to-body map and then the retained body-to-file line mapping. For generated wrapper lines, report the span of the toggle declaration or wrapper configuration that produced them. Never present a generated line number as an authored file line.

## Command outcomes

| Invocation | Successful result | Failure visible to the caller |
| --- | --- | --- |
| `tome check [--json]` | All diagnostics in stable path, line, column, code and message order | Exit 1 for project errors. Process independent readable sources to collect additional diagnostics. |
| `tome explain <id-or-title>` | Resolved values, winning layers and source locations | Exit 1 for missing or ambiguous selector or an invalid project. |
| `tome probe <message> [--seed <integer>]` | Entry IDs, reasons, insertion order and estimated tokens. Sort by increasing order, breaking ties by export order. | An invalid project exits 1. Unsupported simulation features carry an explicit unevaluated marker. Zero matches is a successful result. |
| `tome build [--out <directory>]` | Emit the three M1 JSON artifacts after the same validation as check. | Project errors exit 1 before any output changes. An output I/O failure exits 2 and identifies the affected path. |

All four commands accept `--target <directory>`. Successful commands exit 0. Missing or unreadable manifest, invalid CLI usage and host I/O failures exit 2. A readable manifest with invalid YAML, schema, duplicate identities, or a configured input that does not exist is a project error (exit 1). Read errors caused by host permissions exit 2. A build with a warning succeeds unless policy promotes the warning to an error.

For `check --json`, write one UTF-8 JSON object to stdout. The following is the complete empty result. Each item in a nonempty array uses the Diagnostic shape in architecture §6.2. Counts reflect effective severities after configured suppression. Exit 1 uses the same envelope. Exit 2 reports the operational failure on stderr.

```json
{"diagnostics":[],"summary":{"error":0,"warn":0,"info":0}}
```

Duplicate YAML keys, invalid resolved built-in field types, missing required inputs and duplicate entry identities prevent resolution. Lowering a lint severity cannot supply the missing input or choose a winner. A policy warning such as `KEY-003` can be suppressed. A deliberate `unmatched: skip` omits that block. With `warn`, omit it and identify its span in the diagnostics.

### Repeatable probe input

Use `tome probe --input scenario.json --seed 7` for a conversation. Resolve the input path from the invoking directory. Accept exactly one input form, a single message argument or a scenario file. The message argument supplies one user message. The file holds messages in oldest-first order, keyed toggle values and variables. For the Harbor example the following file must select Beacon. Repeating a seeded probe over identical input and compiler version must reproduce the match reasons, evaluated text and token estimate.

```json
{"messages":[{"role":"user","content":"beacon"}],"toggles":{},"variables":{}}
```

The probe reports an empty evaluated body separately from a failed key match. A matching keyword can select an entry whose toggle then hides the text. Preserve the unevaluated marker alongside any estimate that includes unsupported CBS. The estimate represents the text passed to the estimator.

### Artifact destination and reproducibility

Default to `<target>/dist/`. An explicit `--out` resolves relative to the invoking directory. The optional manifest mapping below shows the default filenames for the example project. Each value is one filename within the destination. Reject duplicate destinations, input/output collisions and names containing path separators before writing. The default card filename uses the project ID.

```yaml
outputs:
  card: harbor.json
  lorebook: lorebook_export.json
  regex: regex_export.json
```

Serialize all artifacts before replacing any destination. Stage the new bytes in the destination filesystem. Serialize publishers targeting the same destination across CLI and Studio processes. Hold the destination lock through the last rename and release it on process exit. If the destination is busy, report it and exit 2 before publication. Replace each completed file by rename and preserve unrelated files. A write failure in staging leaves the previous set intact. A failure during the rename sequence can leave complete files from different runs. Report which replacements succeeded so a retry can republish the complete set. M1 provides per-file replacement.

For `build.timestamp: git`, read the committer time of the target's HEAD. For `epoch`, read `SOURCE_DATE_EPOCH`. A missing or invalid selected timestamp source fails the build with exit 2 and a hint to select a valid source. A malformed `fixed:<unix>` setting is a manifest error. For reproducibility, build twice with identical inputs, compiler version and fixed time into different directories, then compare every artifact byte for byte. The legacy compatibility check in architecture §9.3 separately compares parsed values.

## Acceptance cases

Run the first five cases on synthetic files in an ordinary checkout. Run the final case against a named afterglow revision when the matching §3 inputs are available.

| Case | Operation | Required observation |
| --- | --- | --- |
| Minimal project | Check, explain both IDs, probe `beacon`, build twice from the files above | Zero errors, distinct source spans for the two orders, one probe match, three byte-identical files across runs |
| Legacy multi-file source | Give two heading-block files the same basename in different directories and one valid block each. Include a Markdown heading inside one body. | Both entries survive with distinct fallback IDs in path tie-break order. The inner heading produces no malformed-block diagnostic. |
| Invalid edit after a good build | Change Beacon's order to `12px`, run check and build, then repair it | `SRC-002` at the metadata line, exit 1 from both commands and unchanged output bytes. The next build succeeds. |
| Source coverage | Break a legacy fence, remove a configured input, then try a duplicate explicit ID in separate runs | Each run identifies the relevant input and blocks publication. The duplicate diagnostic identifies both origins. |
| Transforms and simulation | Give an entry a leading decorator, inner toggle and folder wrapper. Probe with the inner toggle on and off, holding seed and variables fixed. | Decorator remains first, wrapper points to configuration, authored text points to its source line, and the disabled branch contributes no body text to the estimate. |
| afterglow parity | Run the isolated comparison in architecture §9.3 | Full card and lorebook equality and standalone regex equality to the legacy embedded array. Record the revision and comparison result. |

E1 and E2 still require packaging evidence from the sources named in architecture §10. E5 still needs a tokenizer choice. Until it is selected, test which evaluated text reaches the estimator and label its result approximate.
