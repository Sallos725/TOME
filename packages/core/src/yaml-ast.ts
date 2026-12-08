import {
  LineCounter,
  isMap,
  isNode,
  isPair,
  isScalar,
  isSeq,
  parseDocument,
} from 'yaml';
import type { SourceSpan } from './types.js';

export interface YamlParseError {
  code: string;
  message: string;
  line: number;
  column?: number;
  isDuplicateKey: boolean;
}

export interface YamlLineIndex {
  file: string;
  /** Map from serialized path key (e.g. "sources.0.defaults.order") to 1-based SourceSpan */
  spans: Map<string, SourceSpan>;
  /** Map from serialized path key to 1-based column */
  columns: Map<string, number>;
  /** Exact span lookup with fallback up parent path chain */
  getSpan(path: (string | number)[]): SourceSpan;
  getColumn(path: (string | number)[]): number | undefined;
}

export interface ParsedYamlResult {
  value: unknown;
  lineIndex: YamlLineIndex;
  errors: YamlParseError[];
}

export function pathKey(segments: (string | number)[]): string {
  return segments.map((s) => String(s)).join('\u0000');
}

function rangeToSpan(
  lineCounter: LineCounter,
  file: string,
  range: [number, number, number] | null | undefined,
  lineOffset: number,
): { span: SourceSpan; column: number } {
  if (!range) {
    return {
      span: { file, startLine: 1 + lineOffset, endLine: 1 + lineOffset },
      column: 1,
    };
  }
  const startPos = lineCounter.linePos(range[0]);
  const endOffset = range[1] > range[0] ? range[1] - 1 : range[0];
  const endPos = lineCounter.linePos(endOffset);
  return {
    span: {
      file,
      startLine: startPos.line + lineOffset,
      endLine: Math.max(startPos.line, endPos.line) + lineOffset,
    },
    column: startPos.col,
  };
}

export function parseYamlWithSpans(
  raw: string,
  file: string,
  lineOffset = 0,
): ParsedYamlResult {
  const lineCounter = new LineCounter();
  const doc = parseDocument(raw, {
    lineCounter,
    uniqueKeys: true,
    strict: false,
  });

  const errors: YamlParseError[] = [];
  for (const err of doc.errors) {
    const pos = err.linePos?.[0];
    errors.push({
      code: err.code ?? 'YAML_ERROR',
      message: err.message,
      line: (pos?.line ?? 1) + lineOffset,
      column: pos?.col,
      isDuplicateKey: err.code === 'DUPLICATE_KEY',
    });
  }

  const spans = new Map<string, SourceSpan>();
  const columns = new Map<string, number>();

  const walk = (node: unknown, segments: (string | number)[]) => {
    if (!node) return;
    if (isNode(node)) {
      const { span, column } = rangeToSpan(lineCounter, file, node.range, lineOffset);
      const key = pathKey(segments);
      if (!spans.has(key)) {
        spans.set(key, span);
        columns.set(key, column);
      }
      if (isMap(node)) {
        for (const item of node.items) {
          if (!isPair(item)) continue;
          const k = isScalar(item.key) ? String(item.key.value) : String(item.key);
          const childSegs = [...segments, k];
          const childKey = pathKey(childSegs);
          // Prefer key's start line and value's end line for the entry span
          const keyLoc = isNode(item.key)
            ? rangeToSpan(lineCounter, file, item.key.range, lineOffset)
            : { span, column };
          const valLoc = isNode(item.value)
            ? rangeToSpan(lineCounter, file, item.value.range, lineOffset)
            : keyLoc;
          spans.set(childKey, {
            file,
            startLine: keyLoc.span.startLine,
            endLine: Math.max(keyLoc.span.endLine, valLoc.span.endLine),
          });
          columns.set(childKey, keyLoc.column);
          if (item.value) {
            walk(item.value, childSegs);
          }
        }
      } else if (isSeq(node)) {
        for (let i = 0; i < node.items.length; i++) {
          walk(node.items[i], [...segments, i]);
        }
      }
    }
  };

  if (doc.contents) {
    walk(doc.contents, []);
  } else {
    spans.set('', { file, startLine: 1 + lineOffset, endLine: 1 + lineOffset });
    columns.set('', 1);
  }

  const lineIndex: YamlLineIndex = {
    file,
    spans,
    columns,
    getSpan(segments: (string | number)[]): SourceSpan {
      for (let len = segments.length; len >= 0; len--) {
        const hit = spans.get(pathKey(segments.slice(0, len)));
        if (hit) return hit;
      }
      return { file, startLine: 1 + lineOffset, endLine: 1 + lineOffset };
    },
    getColumn(segments: (string | number)[]): number | undefined {
      for (let len = segments.length; len >= 0; len--) {
        const hit = columns.get(pathKey(segments.slice(0, len)));
        if (hit !== undefined) return hit;
      }
      return undefined;
    },
  };

  let value: unknown = undefined;
  try {
    value = doc.toJS();
  } catch {
    value = undefined;
  }

  return { value, lineIndex, errors };
}
