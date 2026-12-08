import { parseDecoratorsFromText } from './decorators.js';
import type {
  EntryIR,
  InternalDiagnostic,
  SourceMapSegment,
  SourceSpan,
  ToggleDef,
  ToggleType,
} from './types.js';

export function minifyStyleCss(
  css: string,
  mode: 'none' | 'afterglow-compat' = 'none',
): string {
  if (mode === 'afterglow-compat') {
    const minified = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\s*([{};:,])\s*/g, '$1')
      .replace(/;\}/g, '}');
    return `<style>${minified}</style>`;
  }
  return `<style>${css}</style>`;
}

export interface ToggleWrapInput {
  body: string;
  bodyLines: number[];
  toggle: string | undefined;
  toggleSpan: SourceSpan | undefined;
  test: string;
  outerConditions: Array<{ condition: string; span: SourceSpan }>;
}

export interface ToggleWrapOutput {
  emitted: string;
  sourceMap: SourceMapSegment[];
}

export function applyToggleWrap(input: ToggleWrapInput): ToggleWrapOutput {
  const bodyLinesText = input.body.length === 0 ? [] : input.body.split(/\r?\n/);

  if (!input.toggle) {
    const sourceMap: SourceMapSegment[] =
      bodyLinesText.length > 0
        ? [{ emittedStart: 1, emittedEnd: bodyLinesText.length, bodyStart: 1 }]
        : [];
    return { emitted: input.body, sourceMap };
  }

  const parsedDecs = parseDecoratorsFromText(input.body, input.bodyLines);
  const hoistedLines = bodyLinesText.slice(0, parsedDecs.leadingCount);
  const restLines = bodyLinesText.slice(parsedDecs.leadingCount);

  const openParts = input.outerConditions.map((o) => `{{#when::${o.condition}}}`);
  openParts.push(`{{#when::${input.toggle}::${input.test}}}`);
  const openLine = openParts.join('');
  const closeLine = '{{/when}}'.repeat(input.outerConditions.length + 1);

  const generatedBy: SourceSpan[] = [
    ...input.outerConditions.map((o) => o.span),
    ...(input.toggleSpan ? [input.toggleSpan] : []),
  ];

  const outLines: string[] = [];
  const sourceMap: SourceMapSegment[] = [];

  // 1. Hoisted decorator lines (1:1 from body lines 1..leadingCount)
  if (hoistedLines.length > 0) {
    const start = outLines.length + 1;
    outLines.push(...hoistedLines);
    sourceMap.push({
      emittedStart: start,
      emittedEnd: outLines.length,
      bodyStart: 1,
    });
  }

  // 2. Opening wrapper line
  const openEmittedLine = outLines.length + 1;
  outLines.push(openLine);
  sourceMap.push({
    emittedStart: openEmittedLine,
    emittedEnd: openEmittedLine,
    bodyStart: null,
    generatedBy,
  });

  // 3. Remaining body lines
  if (restLines.length > 0) {
    const bodyEmitStart = outLines.length + 1;
    outLines.push(...restLines);
    sourceMap.push({
      emittedStart: bodyEmitStart,
      emittedEnd: outLines.length,
      bodyStart: parsedDecs.leadingCount + 1,
    });
  }

  // 4. Closing wrapper line
  const closeEmittedLine = outLines.length + 1;
  outLines.push(closeLine);
  sourceMap.push({
    emittedStart: closeEmittedLine,
    emittedEnd: closeEmittedLine,
    bodyStart: null,
    generatedBy,
  });

  return {
    emitted: outLines.join('\n'),
    sourceMap,
  };
}

export type ResolvedEmittedLocation =
  | { kind: 'body'; span: SourceSpan }
  | { kind: 'generated'; generatedBy: SourceSpan[] };

/**
 * Resolves a 1-based line number in `entry.emitted` back to either the exact authored
 * source line (via sourceMap + bodyLines) or the wrapper configuration spans that generated it.
 */
export function resolveEmittedLine(
  entry: Pick<EntryIR, 'sourceMap' | 'bodyLines' | 'origin'>,
  emittedLine: number,
): ResolvedEmittedLocation {
  for (const seg of entry.sourceMap) {
    if (emittedLine >= seg.emittedStart && emittedLine <= seg.emittedEnd) {
      if (seg.bodyStart === null) {
        return {
          kind: 'generated',
          generatedBy:
            seg.generatedBy && seg.generatedBy.length > 0
              ? seg.generatedBy
              : [entry.origin],
        };
      }
      const bodyIdx = seg.bodyStart - 1 + (emittedLine - seg.emittedStart);
      const fileLine = entry.bodyLines[bodyIdx] ?? entry.origin.startLine;
      return {
        kind: 'body',
        span: {
          file: entry.origin.file,
          startLine: fileLine,
          endLine: fileLine,
        },
      };
    }
  }
  return {
    kind: 'body',
    span: {
      file: entry.origin.file,
      startLine: entry.origin.startLine,
      endLine: entry.origin.startLine,
    },
  };
}

export interface ExtractedTogglesText {
  raw: string;
  startLine: number;
  found: boolean;
}

export function extractFencedToggles(
  content: string,
  fence?: string,
): ExtractedTogglesText {
  if (!fence) {
    return { raw: content.trim(), startLine: 1, found: true };
  }
  const lines = content.split(/\r?\n/);
  const openRe = new RegExp(`^\`\`\`${fence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*$`);
  for (let i = 0; i < lines.length; i++) {
    if (openRe.test(lines[i]!)) {
      for (let j = i + 1; j < lines.length; j++) {
        if (/^```[ \t]*$/.test(lines[j]!)) {
          const innerLines = lines.slice(i + 1, j);
          // Match build_risu.sh:230-231 `.strip()` while tracking first non-empty line
          let firstNonEmpty = 0;
          while (
            firstNonEmpty < innerLines.length &&
            innerLines[firstNonEmpty]!.trim().length === 0
          ) {
            firstNonEmpty++;
          }
          const raw = innerLines.join('\n').trim();
          return {
            raw,
            startLine: i + 2 + firstNonEmpty,
            found: true,
          };
        }
      }
    }
  }
  return { raw: '', startLine: 1, found: false };
}

const VALID_TOGGLE_TYPES = new Set<ToggleType>([
  'check',
  'select',
  'text',
  'textarea',
  'group',
  'groupEnd',
  'divider',
  'caption',
]);

export function parseToggleSyntax(
  raw: string,
  file: string,
  startLine = 1,
): { toggles: ToggleDef[]; diagnostics: InternalDiagnostic[] } {
  const toggles: ToggleDef[] = [];
  const diagnostics: InternalDiagnostic[] = [];
  if (raw.trim().length === 0) {
    return { toggles, diagnostics };
  }

  const lines = raw.split(/\r?\n/);
  const groupStack: Array<{ label: string; line: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = startLine + i;
    const text = lines[i]!.trim();
    if (text.length === 0) continue;

    if (!text.includes('=')) {
      diagnostics.push({
        code: 'TOG-004',
        severity: 'error',
        message: `Invalid toggle syntax "${text}": expected "key=Label[=type[=options]]"`,
        file,
        line: lineNum,
      });
      continue;
    }

    const parts = text.split('=');
    const key = parts[0]!.trim();
    const label = (parts[1] ?? '').trim();
    const rawType = (parts[2] ?? '').trim();
    const rawOptions = parts.length > 3 ? parts.slice(3).join('=').trim() : '';

    const type: ToggleType =
      rawType.length === 0 ? 'check' : (rawType as ToggleType);

    if (!VALID_TOGGLE_TYPES.has(type)) {
      diagnostics.push({
        code: 'TOG-004',
        severity: 'error',
        message: `Unknown toggle type "${rawType}" in "${text}"`,
        file,
        line: lineNum,
      });
      continue;
    }

    if (type === 'group') {
      if (key.length > 0) {
        diagnostics.push({
          code: 'TOG-004',
          severity: 'error',
          message: `Toggle group "${text}" should start with "=" (e.g. "=${key}=group")`,
          file,
          line: lineNum,
        });
      }
      groupStack.push({ label, line: lineNum });
      toggles.push({
        key: '',
        label,
        type: 'group',
        line: lineNum,
        group: label,
        file,
      });
      continue;
    }

    if (type === 'groupEnd') {
      if (groupStack.length === 0) {
        diagnostics.push({
          code: 'TOG-004',
          severity: 'error',
          message: `Unexpected "==groupEnd" without matching group`,
          file,
          line: lineNum,
        });
      } else {
        groupStack.pop();
      }
      toggles.push({
        key: '',
        label: '',
        type: 'groupEnd',
        line: lineNum,
        file,
      });
      continue;
    }

    if (type === 'divider' || type === 'caption') {
      toggles.push({
        key,
        label,
        type,
        line: lineNum,
        group: groupStack[groupStack.length - 1]?.label,
        file,
      });
      continue;
    }

    // Value-bearing toggles (check, select, text, textarea) require non-empty key
    if (key.length === 0) {
      diagnostics.push({
        code: 'TOG-004',
        severity: 'error',
        message: `Toggle definition "${text}" is missing a variable key before "="`,
        file,
        line: lineNum,
      });
      continue;
    }

    let options: string[] | undefined;
    if (type === 'select') {
      options = rawOptions
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (options.length === 0) {
        diagnostics.push({
          code: 'TOG-004',
          severity: 'error',
          message: `Select toggle "${key}" must specify at least one comma-separated option`,
          file,
          line: lineNum,
        });
      }
    }

    toggles.push({
      key,
      label,
      type,
      options,
      line: lineNum,
      group: groupStack[groupStack.length - 1]?.label,
      file,
    });
  }

  for (const unclosed of groupStack) {
    diagnostics.push({
      code: 'TOG-004',
      severity: 'error',
      message: `Unclosed toggle group "${unclosed.label}" (missing "==groupEnd")`,
      file,
      line: unclosed.line,
    });
  }

  return { toggles, diagnostics };
}
