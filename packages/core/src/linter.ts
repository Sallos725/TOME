import { evaluateCbsSubset, normalizeCbsTagName, splitCbsArgs } from './cbs.js';
import { parseDecoratorsFromText, VERIFIED_DECORATORS } from './decorators.js';
import { compileRegexSpec } from './manifest.js';
import { buildDefaultToggleMap, parseRegexKey } from './probe.js';
import { defaultApproximateTokenizer } from './tokenizer.js';
import { resolveEmittedLine } from './transforms.js';
import type {
  BotIR,
  Diagnostic,
  EntryIR,
  InternalDiagnostic,
  SourceSpan,
  ToggleDef,
  Tokenizer,
  WorkspaceSnapshot,
} from './types.js';
import { normalizeRelPath, sortDiagnostics, stripInternalDiagnostic } from './utils.js';
import type { YamlLineIndex } from './yaml-ast.js';

const RESERVED_EXTENSIONS_KEYS = new Set(['risuai']);
const RESERVED_RISUAI_KEYS = new Set([
  'defaultVariables',
  'toggles',
  'backgroundHTML',
  'customScripts',
  'triggerscript',
  'additionalText',
  'virtualscript',
  'lorePlus',
]);

const VALID_REGEX_TYPES = new Set([
  'editinput',
  'editoutput',
  'editprocess',
  'editdisplay',
  'edittrans',
  'disabled',
]);

const CBS_BLOCK_OPENERS = new Set([
  '#when',
  '#each',
  '#escape',
  '#func',
  '#code',
  '#pure',
  '#puredisplay',
  '#if',
  '#ifpure',
]);

const DEPRECATED_CBS_OPENERS = new Set(['#if', '#ifpure', '#pure']);

const DEAD_ACTIVATION_DECORATORS = new Set([
  'activate',
  'activate_only_after',
  'activate_only_every',
  'keep_activate_after_match',
  'probability',
  'is_greeting',
  'additional_keys',
]);

function offsetToLine(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function findMatchingClose(text: string, startIdx: number): number {
  let depth = 0;
  for (let i = startIdx; i < text.length - 1; i++) {
    if (text[i] === '{' && text[i + 1] === '{') {
      depth++;
      i++;
    } else if (text[i] === '}' && text[i + 1] === '}') {
      depth--;
      if (depth === 0) return i;
      i++;
    }
  }
  return -1;
}

export function sanitizeRisuRegexFlags(
  rawFlag: string | undefined,
  ableFlag: boolean | undefined,
): string {
  const base = ableFlag && rawFlag && rawFlag.length > 0 ? rawFlag : 'g';
  const stripped = base.replace(/<[^>]*>/g, '');
  let out = '';
  for (const ch of stripped) {
    if ('dgimsuvy'.includes(ch) && !out.includes(ch)) {
      out += ch;
    }
  }
  return out.length > 0 ? out : 'u';
}

interface TextLocationResolver {
  file: string;
  resolveLine: (localLine: number) => { file: string; line: number; related?: SourceSpan[] };
  entryUid?: string;
}

function makeEntryEmittedResolver(entry: EntryIR): TextLocationResolver {
  return {
    file: entry.origin.file,
    entryUid: entry.uid,
    resolveLine: (emittedLine: number) => {
      const resolved = resolveEmittedLine(entry, emittedLine);
      if (resolved.kind === 'body') {
        return { file: resolved.span.file, line: resolved.span.startLine };
      }
      const primary = resolved.generatedBy[0] ?? entry.origin;
      const related = resolved.generatedBy.slice(1);
      return {
        file: primary.file,
        line: primary.startLine,
        ...(related.length > 0 ? { related } : {}),
      };
    },
  };
}

function makeEntryBodyResolver(entry: EntryIR): TextLocationResolver {
  return {
    file: entry.origin.file,
    entryUid: entry.uid,
    resolveLine: (bodyLine: number) => {
      const mapped = entry.bodyLines[bodyLine - 1] ?? entry.origin.startLine;
      return { file: entry.origin.file, line: mapped };
    },
  };
}

function makePlainTextResolver(file: string, startLine = 1): TextLocationResolver {
  return {
    file,
    resolveLine: (localLine: number) => ({ file, line: startLine + localLine - 1 }),
  };
}

interface ToggleRef {
  key: string;
  tisValue?: string;
  file: string;
  line: number;
  entryUid?: string;
  related?: SourceSpan[];
}

function scanCbsBlocksAndRefs(
  text: string,
  loc: TextLocationResolver,
  diagnostics: InternalDiagnostic[],
  toggleRefs: ToggleRef[],
  opts: { checkBalance: boolean; checkBodySyntax: boolean },
): void {
  const stack: Array<{ name: string; rawName: string; line: number; openIdx: number }> = [];

  // Scan all {{...}} tokens (including nested ones for toggle refs)
  const scanTags = (src: string, baseOffset: number) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf('{{', i);
      if (open === -1) break;
      const close = findMatchingClose(src, open);
      if (close === -1) break;

      const inner = src.slice(open + 2, close);
      const localLine = offsetToLine(text, baseOffset + open);
      const resolved = loc.resolveLine(localLine);
      const trimmed = inner.trim();

      // CBS-004: non-working syntax {{// ...}}, {{:}}, {{func::...}}
      if (opts.checkBodySyntax) {
        if (trimmed.startsWith('//')) {
          diagnostics.push({
            code: 'CBS-004',
            severity: 'warn',
            message: `Non-working CBS comment syntax "{{// ...}}" is not stripped by RisuAI; use "{{comment::...}}" instead`,
            file: resolved.file,
            line: resolved.line,
            entryUid: loc.entryUid,
          });
        } else if (trimmed === ':') {
          diagnostics.push({
            code: 'CBS-004',
            severity: 'warn',
            message: `Non-working CBS escape "{{:}}"; use "{{dec}}" for literal colon`,
            file: resolved.file,
            line: resolved.line,
            entryUid: loc.entryUid,
          });
        } else if (/^func::/i.test(trimmed)) {
          diagnostics.push({
            code: 'CBS-004',
            severity: 'warn',
            message: `Non-working CBS syntax "{{func::...}}"; use "{{#func name}}...{{/func}}"`,
            file: resolved.file,
            line: resolved.line,
            entryUid: loc.entryUid,
          });
        }
      }

      // Block open / else / close tracking (only at top level of this text scan)
      if (baseOffset === 0) {
        if (trimmed === ':else') {
          if (opts.checkBodySyntax && stack.length > 0) {
            const top = stack[stack.length - 1]!;
            // Check if this block is multiline and {{:else}} is not alone on its line
            const lineStart = text.lastIndexOf('\n', open) + 1;
            const lineEndIdx = text.indexOf('\n', close + 2);
            const lineEnd = lineEndIdx === -1 ? text.length : lineEndIdx;
            const fullLine = text.slice(lineStart, lineEnd).trim();
            const isMultiline = top.line !== localLine;
            if (isMultiline && fullLine !== '{{:else}}') {
              diagnostics.push({
                code: 'CBS-002',
                severity: 'warn',
                message: `Multiline CBS block "{{:else}}" should be on its own line`,
                file: resolved.file,
                line: resolved.line,
                entryUid: loc.entryUid,
              });
            }
          }
        } else if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
          const closeName = normalizeCbsTagName(trimmed.slice(1));
          if (stack.length === 0) {
            if (opts.checkBalance) {
              diagnostics.push({
                code: 'CBS-001',
                severity: 'error',
                message: `Unexpected closing CBS tag "{{${trimmed}}}" with no open block`,
                file: resolved.file,
                line: resolved.line,
                entryUid: loc.entryUid,
                related: resolved.related,
              });
            }
          } else {
            const top = stack[stack.length - 1]!;
            const expected = top.name.slice(1); // strip '#'
            if (closeName.length === 0 || closeName === expected) {
              stack.pop();
            } else {
              if (opts.checkBalance) {
                diagnostics.push({
                  code: 'CBS-001',
                  severity: 'error',
                  message: `Mismatched CBS closing tag "{{${trimmed}}}": expected "{{/${expected}}}" or "{{/}}"`,
                  file: resolved.file,
                  line: resolved.line,
                  entryUid: loc.entryUid,
                  related: resolved.related,
                });
              }
              stack.pop();
            }
          }
        } else {
          const openMatch = /^(#[A-Za-z0-9_\-\s]+?)(?=::|\s|$)/.exec(trimmed);
          if (openMatch) {
            const norm = normalizeCbsTagName(openMatch[1]!);
            if (CBS_BLOCK_OPENERS.has(norm)) {
              stack.push({
                name: norm,
                rawName: openMatch[1]!.trim(),
                line: localLine,
                openIdx: open,
              });
              if (opts.checkBodySyntax && DEPRECATED_CBS_OPENERS.has(norm)) {
                diagnostics.push({
                  code: 'CBS-003',
                  severity: 'warn',
                  message: `Deprecated CBS block "{{${openMatch[1]!.trim()}}}"; prefer "{{#when}}" or "{{#puredisplay}}"`,
                  file: resolved.file,
                  line: resolved.line,
                  entryUid: loc.entryUid,
                });
              }
            }
          }
        }
      }

      // Extract toggle references from #when and getglobalvar
      const parts = splitCbsArgs(inner);
      const head = normalizeCbsTagName(parts[0] ?? '');

      if (head === '#when') {
        const tokens = parts.slice(1).map((p) => p.trim());
        for (let t = 0; t < tokens.length; t++) {
          const lower = tokens[t]!.toLowerCase();
          if (lower === 'toggle' && t + 1 < tokens.length) {
            const togKey = tokens[t + 1]!;
            if (togKey && !togKey.includes('{{')) {
              toggleRefs.push({
                key: togKey,
                file: resolved.file,
                line: resolved.line,
                entryUid: loc.entryUid,
                related: resolved.related,
              });
            }
          } else if ((lower === 'tis' || lower === 'tisnot') && t >= 1 && t + 1 < tokens.length) {
            const togKey = tokens[t - 1]!;
            const val = tokens[t + 1]!;
            if (togKey && !togKey.includes('{{')) {
              toggleRefs.push({
                key: togKey,
                tisValue: val && !val.includes('{{') ? val : undefined,
                file: resolved.file,
                line: resolved.line,
                entryUid: loc.entryUid,
                related: resolved.related,
              });
            }
          }
        }
      } else if (head === 'getglobalvar' && parts.length >= 2) {
        const varName = parts[1]!.trim();
        if (varName.startsWith('toggle_') && !varName.includes('{{')) {
          toggleRefs.push({
            key: varName.slice('toggle_'.length),
            file: resolved.file,
            line: resolved.line,
            entryUid: loc.entryUid,
            related: resolved.related,
          });
        }
      }

      // Recurse into inner text for nested {{...}}
      if (inner.includes('{{')) {
        scanTags(inner, baseOffset + open + 2);
      }

      i = close + 2;
    }
  };

  scanTags(text, 0);

  if (opts.checkBalance) {
    for (const unclosed of stack) {
      const resolved = loc.resolveLine(unclosed.line);
      diagnostics.push({
        code: 'CBS-001',
        severity: 'error',
        message: `Unclosed CBS block "{{${unclosed.rawName}}}"`,
        file: resolved.file,
        line: resolved.line,
        entryUid: loc.entryUid,
        related: resolved.related,
      });
    }
  }
}

function selectEntriesByFilter(
  entries: EntryIR[],
  filter: { sources?: string[]; folders?: string[] },
): EntryIR[] {
  return entries.filter((e) => {
    if (e.isSlot) return false;
    if (filter.sources && filter.sources.length > 0) {
      if (!e.sourceId || !filter.sources.includes(e.sourceId)) return false;
    }
    if (filter.folders && filter.folders.length > 0) {
      if (!e.folderId || !filter.folders.includes(e.folderId)) return false;
    }
    return true;
  });
}

export function lintBotIR(
  ir: BotIR,
  manifestLineIndex: YamlLineIndex,
  snapshot: WorkspaceSnapshot,
  tokenizer: Tokenizer = defaultApproximateTokenizer,
): { diagnostics: Diagnostic[]; hasBlockingError: boolean } {
  const rawDiagnostics: InternalDiagnostic[] = [...ir.diagnostics];
  const manifestFile = snapshot.manifestPath;

  // 1. MAN-002: passthrough key collisions with TOME-generated keys
  if (ir.passthrough.extensions) {
    for (const key of Object.keys(ir.passthrough.extensions)) {
      if (RESERVED_EXTENSIONS_KEYS.has(key)) {
        const sp = manifestLineIndex.getSpan(['passthrough', 'extensions', key]);
        rawDiagnostics.push({
          code: 'MAN-002',
          severity: 'error',
          message: `passthrough.extensions key "${key}" collides with a TOME-generated key`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    }
  }
  if (ir.passthrough.risuai) {
    const reservedRisu = new Set(RESERVED_RISUAI_KEYS);
    if (ir.lorebook.settings) {
      reservedRisu.add('loreSettings');
    }
    for (const key of Object.keys(ir.passthrough.risuai)) {
      if (reservedRisu.has(key)) {
        const sp = manifestLineIndex.getSpan(['passthrough', 'risuai', key]);
        rawDiagnostics.push({
          code: 'MAN-002',
          severity: 'error',
          message: `passthrough.risuai key "${key}" collides with a TOME-generated key`,
          file: sp.file,
          line: sp.startLine,
          nonSuppressible: true,
        });
      }
    }
  }

  // 2. Toggle declarations index
  const declaredToggles = new Map<string, ToggleDef>();
  for (const t of ir.toggles) {
    if (t.key && (t.type === 'check' || t.type === 'select' || t.type === 'text' || t.type === 'textarea')) {
      declaredToggles.set(t.key, t);
    }
  }
  const toggleRefs: ToggleRef[] = [];

  // Collect toggle refs from manifest toggleWrap.outer definitions
  const checkOuterConditions = (conditions: string[] | undefined, pathPrefix: (string | number)[]) => {
    if (!conditions) return;
    for (let i = 0; i < conditions.length; i++) {
      const cond = conditions[i]!;
      const sp = manifestLineIndex.getSpan([...pathPrefix, i]);
      const parts = cond.split('::').map((s) => s.trim());
      for (let t = 0; t < parts.length; t++) {
        const lower = parts[t]!.toLowerCase();
        if (lower === 'toggle' && t + 1 < parts.length) {
          toggleRefs.push({ key: parts[t + 1]!, file: sp.file, line: sp.startLine });
        } else if ((lower === 'tis' || lower === 'tisnot') && t >= 1 && t + 1 < parts.length) {
          toggleRefs.push({
            key: parts[t - 1]!,
            tisValue: parts[t + 1]!,
            file: sp.file,
            line: sp.startLine,
          });
        }
      }
    }
  };
  checkOuterConditions(ir.manifest.transforms?.toggleWrap?.outer, [
    'transforms',
    'toggleWrap',
    'outer',
  ]);
  for (let i = 0; i < ir.manifest.folders.length; i++) {
    checkOuterConditions(ir.manifest.folders[i]!.toggleWrap?.outer, [
      'folders',
      i,
      'toggleWrap',
      'outer',
    ]);
  }
  for (let i = 0; i < ir.manifest.sources.length; i++) {
    const src = ir.manifest.sources[i]!;
    checkOuterConditions(src.toggleWrap?.outer, ['sources', i, 'toggleWrap', 'outer']);
    if (src.rules) {
      for (let r = 0; r < src.rules.length; r++) {
        checkOuterConditions(src.rules[r]!.toggleWrap?.outer, [
          'sources',
          i,
          'rules',
          r,
          'toggleWrap',
          'outer',
        ]);
      }
    }
  }

  // 3. Entry-level checks: CBS, DEC, KEY, TOG, links
  const entryIdSet = new Set(ir.lorebook.entries.map((e) => e.id));
  const titleMap = new Map<string, EntryIR[]>();

  for (const entry of ir.lorebook.entries) {
    if (!titleMap.has(entry.title)) titleMap.set(entry.title, []);
    titleMap.get(entry.title)!.push(entry);

    // Frontmatter/meta toggle reference
    if (entry.toggle) {
      const togSpan = entry.provenance.toggle?.span ?? entry.origin;
      toggleRefs.push({
        key: entry.toggle,
        file: togSpan.file,
        line: togSpan.startLine,
        entryUid: entry.uid,
      });
    }

    // CBS checks on emitted (balance + toggle refs) and body (CBS-002/003/004)
    scanCbsBlocksAndRefs(
      entry.emitted,
      makeEntryEmittedResolver(entry),
      rawDiagnostics,
      toggleRefs,
      { checkBalance: true, checkBodySyntax: false },
    );
    scanCbsBlocksAndRefs(
      entry.body,
      makeEntryBodyResolver(entry),
      rawDiagnostics,
      [],
      { checkBalance: false, checkBodySyntax: true },
    );

    // Decorator checks: DEC-001, DEC-002 (body) and DEC-003 (emitted)
    const bodyDecs = parseDecoratorsFromText(entry.body, entry.bodyLines);
    for (const dec of bodyDecs.decorators) {
      if (!VERIFIED_DECORATORS.has(dec.name)) {
        rawDiagnostics.push({
          code: 'DEC-001',
          severity: 'warn',
          message: `Unknown lorebook decorator "@@${dec.name}"`,
          file: entry.origin.file,
          line: dec.line,
          entryUid: entry.uid,
        });
      }
    }
    for (const strayIdx of bodyDecs.strayLineIndices) {
      const lineNum = entry.bodyLines[strayIdx] ?? entry.origin.startLine;
      rawDiagnostics.push({
        code: 'DEC-002',
        severity: 'warn',
        message: `Decorator line is not contiguous at the top of entry body (treated as plain text by RisuAI)`,
        file: entry.origin.file,
        line: lineNum,
        entryUid: entry.uid,
      });
    }

    const emittedDecs = parseDecoratorsFromText(entry.emitted);
    for (const strayEmittedIdx of emittedDecs.strayLineIndices) {
      // Only flag DEC-003 if this stray decorator in emitted actually came from a hoisted/leading decorator
      // that got pushed below a generated wrapper line.
      const resolved = resolveEmittedLine(entry, strayEmittedIdx + 1);
      if (resolved.kind === 'body') {
        const wasLeadingInBody = bodyDecs.decorators.some(
          (d) => d.line === resolved.span.startLine,
        );
        if (wasLeadingInBody) {
          rawDiagnostics.push({
            code: 'DEC-003',
            severity: 'error',
            message: `Leading decorator was displaced below the top of emitted content`,
            file: resolved.span.file,
            line: resolved.span.startLine,
            entryUid: entry.uid,
          });
        }
      }
    }

    // Key checks: KEY-001, KEY-002, KEY-003, KEY-004
    if (entry.keys.length === 0 && !entry.alwaysActive) {
      const deadDec = entry.decorators.find((d) => DEAD_ACTIVATION_DECORATORS.has(d.name));
      if (deadDec) {
        rawDiagnostics.push({
          code: 'KEY-001',
          severity: 'error',
          message: `Entry "${entry.title}" has empty keys and alwaysActive=false, so "@@${deadDec.name}" will never be evaluated by RisuAI`,
          file: entry.origin.file,
          line: deadDec.line,
          entryUid: entry.uid,
        });
      } else {
        rawDiagnostics.push({
          code: 'KEY-002',
          severity: 'info',
          message: `Entry "${entry.title}" has empty keys and alwaysActive=false`,
          file: entry.origin.file,
          line: entry.origin.startLine,
          entryUid: entry.uid,
        });
      }
    }

    const keySpan = entry.provenance.keys?.span ?? entry.origin;
    if (entry.useRegex) {
      for (const k of entry.keys) {
        const parsed = parseRegexKey(k);
        if (!parsed.regex) {
          rawDiagnostics.push({
            code: 'KEY-004',
            severity: 'error',
            message: `Invalid regex key "${k}" on "${entry.title}": ${parsed.error}`,
            file: keySpan.file,
            line: keySpan.startLine,
            entryUid: entry.uid,
          });
        }
      }
      if (entry.selective) {
        const secSpan = entry.provenance.secondaryKeys?.span ?? entry.origin;
        for (const k of entry.secondaryKeys) {
          const parsed = parseRegexKey(k);
          if (!parsed.regex) {
            rawDiagnostics.push({
              code: 'KEY-004',
              severity: 'error',
              message: `Invalid secondary regex key "${k}" on "${entry.title}": ${parsed.error}`,
              file: secSpan.file,
              line: secSpan.startLine,
              entryUid: entry.uid,
            });
          }
        }
      }
    } else {
      for (const k of entry.keys) {
        if ([...k].length === 1) {
          rawDiagnostics.push({
            code: 'KEY-003',
            severity: 'warn',
            message: `Single-character key "${k}" on "${entry.title}" risks false activations`,
            file: keySpan.file,
            line: keySpan.startLine,
            entryUid: entry.uid,
          });
        }
      }
    }

    // SSOT-003: broken links
    const linkSpan = entry.provenance.links?.span ?? entry.origin;
    for (const targetId of entry.links) {
      if (!entryIdSet.has(targetId)) {
        rawDiagnostics.push({
          code: 'SSOT-003',
          severity: 'warn',
          message: `Entry "${entry.id}" links to unknown entry id "${targetId}"`,
          file: linkSpan.file,
          line: linkSpan.startLine,
          entryUid: entry.uid,
        });
      }
    }
  }

  // KEY-005: duplicate titles
  for (const [title, group] of titleMap.entries()) {
    if (group.length > 1) {
      for (let i = 1; i < group.length; i++) {
        const dup = group[i]!;
        rawDiagnostics.push({
          code: 'KEY-005',
          severity: 'warn',
          message: `Duplicate entry title "${title}" (ambiguous for @@inject_lore)`,
          file: dup.origin.file,
          line: dup.origin.startLine,
          entryUid: dup.uid,
          related: [group[0]!.origin],
        });
      }
    }
  }

  // 4. Card text CBS & toggle scans
  if (ir.card.description) {
    const descFile = ir.card.descriptionSpan?.file ?? manifestFile;
    scanCbsBlocksAndRefs(
      ir.card.description,
      makePlainTextResolver(descFile, 1),
      rawDiagnostics,
      toggleRefs,
      { checkBalance: true, checkBodySyntax: true },
    );
  }
  const allGreetings = [ir.card.firstMes, ...ir.card.alternateGreetings];
  for (let i = 0; i < allGreetings.length; i++) {
    const gText = allGreetings[i]!;
    if (!gText) continue;
    const gFile = ir.card.greetingSpans[i]?.file ?? manifestFile;
    scanCbsBlocksAndRefs(
      gText,
      makePlainTextResolver(gFile, 1),
      rawDiagnostics,
      toggleRefs,
      { checkBalance: true, checkBodySyntax: true },
    );
  }
  if (ir.card.systemPrompt) {
    scanCbsBlocksAndRefs(
      ir.card.systemPrompt,
      makePlainTextResolver(manifestFile, 1),
      rawDiagnostics,
      toggleRefs,
      { checkBalance: true, checkBodySyntax: true },
    );
  }
  if (ir.card.postHistoryInstructions) {
    scanCbsBlocksAndRefs(
      ir.card.postHistoryInstructions,
      makePlainTextResolver(manifestFile, 1),
      rawDiagnostics,
      toggleRefs,
      { checkBalance: true, checkBodySyntax: true },
    );
  }

  // Also scan regex script IN/OUT for toggle references
  for (const sc of ir.regex) {
    if (sc.in) {
      scanCbsBlocksAndRefs(
        sc.in,
        makePlainTextResolver(sc.origin.file, sc.origin.startLine),
        rawDiagnostics,
        toggleRefs,
        { checkBalance: false, checkBodySyntax: false },
      );
    }
    if (sc.out) {
      scanCbsBlocksAndRefs(
        sc.out,
        makePlainTextResolver(sc.origin.file, sc.origin.startLine),
        rawDiagnostics,
        toggleRefs,
        { checkBalance: false, checkBodySyntax: false },
      );
    }
  }

  // 5. TOG-001, TOG-002, TOG-003
  const referencedToggleKeys = new Set<string>();
  for (const ref of toggleRefs) {
    referencedToggleKeys.add(ref.key);
    const def = declaredToggles.get(ref.key);
    if (!def) {
      rawDiagnostics.push({
        code: 'TOG-001',
        severity: 'error',
        message: `Referenced toggle "${ref.key}" is not declared in card.toggles`,
        file: ref.file,
        line: ref.line,
        entryUid: ref.entryUid,
        related: ref.related,
      });
    } else if (ref.tisValue !== undefined && def.type === 'select' && def.options && def.options.length > 0) {
      const idx = /^\d+$/.test(ref.tisValue) ? Number(ref.tisValue) : NaN;
      if (!Number.isInteger(idx) || idx < 0 || idx >= def.options.length) {
        rawDiagnostics.push({
          code: 'TOG-003',
          severity: 'error',
          message: `Toggle "${ref.key}" tis/tisnot value "${ref.tisValue}" is out of range (valid indices: 0..${def.options.length - 1})`,
          file: ref.file,
          line: ref.line,
          entryUid: ref.entryUid,
          related: ref.related,
        });
      }
    }
  }

  for (const [key, def] of declaredToggles.entries()) {
    if (!referencedToggleKeys.has(key)) {
      rawDiagnostics.push({
        code: 'TOG-002',
        severity: 'warn',
        message: `Declared toggle "${key}" is never referenced`,
        file: def.file ?? ir.card.togglesFile ?? manifestFile,
        line: def.line,
      });
    }
  }

  // 6. RGX-001, RGX-002, RGX-003
  for (const sc of ir.regex) {
    if (!VALID_REGEX_TYPES.has(sc.type)) {
      rawDiagnostics.push({
        code: 'RGX-002',
        severity: 'error',
        message: `Invalid regex script type "${sc.type}" (allowed: editinput, editoutput, editprocess, editdisplay, edittrans, disabled)`,
        file: sc.origin.file,
        line: sc.origin.startLine,
      });
    }
    if (!sc.in || sc.in.length === 0) {
      rawDiagnostics.push({
        code: 'RGX-002',
        severity: 'error',
        message: `Regex script "${sc.comment || '(unnamed)'}" has an empty "in" pattern`,
        file: sc.origin.file,
        line: sc.origin.startLine,
      });
    } else {
      const hasCbsFlag = Boolean(sc.ableFlag && sc.flag && /<[^>]*\bcbs\b[^>]*>/i.test(sc.flag));
      if (!hasCbsFlag) {
        const flags = sanitizeRisuRegexFlags(sc.flag, sc.ableFlag);
        try {
          new RegExp(sc.in, flags);
        } catch (err) {
          rawDiagnostics.push({
            code: 'RGX-001',
            severity: 'error',
            message: `Regex script "${sc.comment || '(unnamed)'}" failed to compile: ${err instanceof Error ? err.message : String(err)}`,
            file: sc.origin.file,
            line: sc.origin.startLine,
          });
        }
      }
    }
    if (sc.ableFlag === false && sc.flag && sc.flag.trim().length > 0) {
      rawDiagnostics.push({
        code: 'RGX-003',
        severity: 'warn',
        message: `Regex script "${sc.comment || '(unnamed)'}" sets flag="${sc.flag}" while ableFlag=false (RisuAI ignores flag unless ableFlag is true)`,
        file: sc.origin.file,
        line: sc.origin.startLine,
      });
    }
  }

  // 7. VAR-001: defaultVariables lines must be name=value
  if (ir.card.defaultVariablesRaw.trim().length > 0) {
    const varFile = ir.card.defaultVariablesFile ?? manifestFile;
    const lines = ir.card.defaultVariablesRaw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]!.trim();
      if (lineText.length === 0) continue;
      const eqIdx = lineText.indexOf('=');
      if (eqIdx <= 0) {
        rawDiagnostics.push({
          code: 'VAR-001',
          severity: 'error',
          message: `Invalid defaultVariables line "${lineText}": must use "name=value" format (colon syntax is ignored by RisuAI)`,
          file: varFile,
          line: i + 1,
        });
      }
    }
  }

  // 8. SSOT-001: cross-consistency registries
  if (ir.manifest.ssot?.registries) {
    for (let rIdx = 0; rIdx < ir.manifest.ssot.registries.length; rIdx++) {
      const reg = ir.manifest.ssot.registries[rIdx]!;
      const regSpan = manifestLineIndex.getSpan(['ssot', 'registries', rIdx]);
      const selected = selectEntriesByFilter(ir.lorebook.entries, reg.members);
      const memberKeys = new Set<string>();
      const memberOrigins = new Map<string, SourceSpan>();

      for (const entry of selected) {
        let val: unknown;
        if (reg.members.key === 'toggle') val = entry.toggle;
        else if (reg.members.key === 'id') val = entry.id;
        else if (reg.members.key === 'title') val = entry.title;
        else val = entry.meta[reg.members.key];

        if (typeof val !== 'string' || val.trim().length === 0) {
          rawDiagnostics.push({
            code: 'SSOT-001',
            severity: 'error',
            message: `SSOT registry "${reg.id}": entry "${entry.id}" is missing required key "${reg.members.key}"`,
            file: entry.origin.file,
            line: entry.origin.startLine,
            entryUid: entry.uid,
          });
        } else {
          memberKeys.add(val.trim());
          memberOrigins.set(val.trim(), entry.origin);
        }
      }

      for (let tIdx = 0; tIdx < reg.mustEqual.length; tIdx++) {
        const target = reg.mustEqual[tIdx]!;
        const targetSpan = manifestLineIndex.getSpan([
          'ssot',
          'registries',
          rIdx,
          'mustEqual',
          tIdx,
        ]);
        const targetSet = new Set<string>();
        let targetLabel = '';

        if ('toggles' in target) {
          targetLabel = `toggles selector`;
          const sel = target.toggles;
          const patRx = sel.pattern ? compileRegexSpec(sel.pattern).regex : null;
          for (const td of ir.toggles) {
            if (!td.key) continue;
            if (sel.group !== undefined && td.group !== sel.group) continue;
            if (sel.types && sel.types.length > 0 && !sel.types.includes(td.type)) continue;
            if (sel.list && sel.list.length > 0 && !sel.list.includes(td.key)) continue;
            if (patRx && !patRx.test(td.key)) continue;
            targetSet.add(td.key);
          }
        } else {
          const normFile = normalizeRelPath(target.file);
          targetLabel = normFile;
          const fileContent = snapshot.files[normFile] ?? snapshot.files[target.file];
          if (fileContent === undefined) {
            rawDiagnostics.push({
              code: 'SRC-001',
              severity: 'error',
              message: `SSOT registry "${reg.id}": target file "${target.file}" not found`,
              file: targetSpan.file,
              line: targetSpan.startLine,
              nonSuppressible: true,
            });
            continue;
          }
          const compiled = compileRegexSpec(target.pattern, 'g');
          if (compiled.regex) {
            const flags = compiled.regex.flags.includes('g')
              ? compiled.regex.flags
              : `${compiled.regex.flags}g`;
            const rx = new RegExp(compiled.regex.source, flags);
            let m: RegExpExecArray | null;
            while ((m = rx.exec(fileContent)) !== null) {
              if (m[1]) targetSet.add(m[1]);
              if (m[0].length === 0) rx.lastIndex++;
            }
          }
        }

        // Bidirectional comparison
        for (const k of memberKeys) {
          if (!targetSet.has(k)) {
            const origin = memberOrigins.get(k) ?? regSpan;
            rawDiagnostics.push({
              code: 'SSOT-001',
              severity: 'error',
              message: `SSOT registry "${reg.id}": member "${k}" is missing from ${targetLabel}`,
              file: origin.file,
              line: origin.startLine,
            });
          }
        }
        for (const k of targetSet) {
          if (!memberKeys.has(k)) {
            rawDiagnostics.push({
              code: 'SSOT-001',
              severity: 'error',
              message: `SSOT registry "${reg.id}": "${k}" in ${targetLabel} has no matching member entry`,
              file: targetSpan.file,
              line: targetSpan.startLine,
            });
          }
        }
      }
    }
  }

  // 9. SSOT-002: requiredSections
  if (ir.manifest.ssot?.requiredSections) {
    const specs = Array.isArray(ir.manifest.ssot.requiredSections)
      ? ir.manifest.ssot.requiredSections
      : [ir.manifest.ssot.requiredSections];
    for (const reqSpec of specs) {
      const headingRx = compileRegexSpec(reqSpec.heading).regex;
      if (!headingRx) continue;
      const targets = selectEntriesByFilter(ir.lorebook.entries, reqSpec.appliesTo);
      for (const entry of targets) {
        const foundHeadings = new Set<string>();
        for (const line of entry.body.split(/\r?\n/)) {
          const m = headingRx.exec(line);
          if (m) {
            foundHeadings.add((m[1] ?? m[0]).trim());
          }
        }
        for (const sec of reqSpec.sections) {
          if (typeof sec === 'string') {
            if (!foundHeadings.has(sec)) {
              rawDiagnostics.push({
                code: 'SSOT-002',
                severity: 'warn',
                message: `Entry "${entry.title}" is missing required section "${sec}"`,
                file: entry.origin.file,
                line: entry.origin.startLine,
                entryUid: entry.uid,
              });
            }
          } else {
            const anyPresent = sec.anyOf.some((alt) => foundHeadings.has(alt));
            if (!anyPresent) {
              rawDiagnostics.push({
                code: 'SSOT-002',
                severity: 'warn',
                message: `Entry "${entry.title}" is missing required section (anyOf: ${sec.anyOf.join(' | ')})`,
                file: entry.origin.file,
                line: entry.origin.startLine,
                entryUid: entry.uid,
              });
            }
          }
        }
      }
    }
  }

  // 10. BUDGET-001: per-scenario always-active post-CBS token budget
  const defaultMaxTokens =
    ir.manifest.budget?.maxTokens ?? ir.lorebook.settings?.tokenBudget ?? null;
  const scenarios =
    ir.manifest.budget?.scenarios && ir.manifest.budget.scenarios.length > 0
      ? ir.manifest.budget.scenarios
      : defaultMaxTokens !== null
        ? [
            { name: 'default', toggles: buildDefaultToggleMap(ir.toggles), variables: {} },
            {
              name: 'all-on',
              toggles: Object.fromEntries(
                ir.toggles
                  .filter((t) => t.key && (t.type === 'check' || t.type === 'select'))
                  .map((t) => [t.key, t.type === 'check' ? '1' : '0']),
              ),
              variables: {},
            },
          ]
        : [];

  for (const scen of scenarios) {
    const limit = scen.maxTokens ?? defaultMaxTokens;
    if (limit === null || limit === undefined) continue;
    const toggles = {
      ...buildDefaultToggleMap(ir.toggles),
      ...(scen.toggles ?? {}),
    };
    const variables = { ...(scen.variables ?? {}) };
    let total = 0;
    for (const entry of ir.lorebook.entries) {
      if (!entry.alwaysActive) continue;
      const evalRes = evaluateCbsSubset(
        entry.emitted,
        { toggles, variables, charName: ir.card.name },
        { stripDecorators: true },
      );
      total += tokenizer.countTokens(evalRes.text);
    }
    if (total > limit) {
      const sp = manifestLineIndex.getSpan(['budget']);
      rawDiagnostics.push({
        code: 'BUDGET-001',
        severity: 'warn',
        message: `Always-active token budget exceeded in scenario "${scen.name}": ~${total} tokens (approximate) > limit ${limit}`,
        file: sp.file,
        line: sp.startLine,
      });
    }
  }

  // 11. Apply lint.rules severity overrides and entry lintIgnore (except nonSuppressible errors)
  const entryIgnoreByUid = new Map<string, Set<string>>();
  for (const e of ir.lorebook.entries) {
    if (e.lintIgnore.length > 0) {
      entryIgnoreByUid.set(e.uid, new Set(e.lintIgnore));
    }
  }

  const ruleOverrides = ir.manifest.lint?.rules ?? {};
  const finalDiagnostics: Diagnostic[] = [];
  let hasBlockingError = false;

  for (const d of rawDiagnostics) {
    if (d.nonSuppressible) {
      const cleaned = stripInternalDiagnostic(d);
      finalDiagnostics.push(cleaned);
      if (cleaned.severity === 'error') hasBlockingError = true;
      continue;
    }

    if (d.entryUid && entryIgnoreByUid.get(d.entryUid)?.has(d.code)) {
      continue;
    }

    const override = ruleOverrides[d.code];
    if (override === 'off') {
      continue;
    }

    const effectiveSeverity = override ?? d.severity;
    const cleaned = stripInternalDiagnostic({ ...d, severity: effectiveSeverity });
    finalDiagnostics.push(cleaned);
    if (cleaned.severity === 'error') {
      hasBlockingError = true;
    }
  }

  return {
    diagnostics: sortDiagnostics(finalDiagnostics),
    hasBlockingError,
  };
}
