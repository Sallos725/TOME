import { compileRegexSpec } from './manifest.js';
import type {
  InternalDiagnostic,
  SourceManifestSpec,
  SourceSpan,
} from './types.js';
import { stemOf } from './utils.js';
import { parseYamlWithSpans } from './yaml-ast.js';

export interface RawBlock {
  sourceId: string;
  file: string;
  blockIndex: number;
  format: 'frontmatter' | 'heading-blocks' | 'whole-file';
  title: string;
  titleSpan: SourceSpan;
  meta: Record<string, unknown>;
  metaSpans: Record<string, SourceSpan>;
  body: string;
  bodyLines: number[];
  origin: SourceSpan;
}

export interface ReadSourceFileResult {
  blocks: RawBlock[];
  diagnostics: InternalDiagnostic[];
}

const CANONICAL_META_KEYS: Record<string, string> = {
  title: 'title',
  name: 'name',
  id: 'id',
  folder: 'folder',
  keys: 'keys',
  secondarykeys: 'secondaryKeys',
  secondkey: 'secondaryKeys',
  selective: 'selective',
  order: 'order',
  alwaysactive: 'alwaysActive',
  useregex: 'useRegex',
  casesensitive: 'caseSensitive',
  toggle: 'toggle',
  links: 'links',
  lintignore: 'lintIgnore',
};

export function canonicalizeMetaKey(
  rawKey: string,
  metaAliases?: Record<string, string>,
): string {
  const lower = rawKey.trim().toLowerCase();
  let mapped = lower;
  if (metaAliases) {
    for (const [aliasKey, target] of Object.entries(metaAliases)) {
      if (aliasKey.trim().toLowerCase() === lower) {
        mapped = target.trim();
        break;
      }
    }
  }
  const canonical = CANONICAL_META_KEYS[mapped.toLowerCase()];
  return canonical ?? mapped;
}

function splitLinesPreserve(text: string): string[] {
  return text.split(/\r?\n/);
}

/**
 * Trims leading and trailing whitespace like Python's str.strip() while keeping the
 * exact 1-based source file line number for every retained line.
 */
export function trimLinesWithMap(
  lines: string[],
  origLineNumbers: number[],
): { body: string; bodyLines: number[] } {
  let start = 0;
  let end = lines.length - 1;

  while (start <= end && lines[start]!.trim().length === 0) {
    start++;
  }
  while (end >= start && lines[end]!.trim().length === 0) {
    end--;
  }

  if (start > end) {
    return { body: '', bodyLines: [] };
  }

  const keptLines = lines.slice(start, end + 1);
  const keptMap = origLineNumbers.slice(start, end + 1);

  // Trim leading whitespace on first kept line and trailing whitespace on last kept line
  // to match Python's str.strip() semantics exactly.
  keptLines[0] = keptLines[0]!.replace(/^\s+/, '');
  keptLines[keptLines.length - 1] = keptLines[keptLines.length - 1]!.replace(/\s+$/, '');

  return {
    body: keptLines.join('\n'),
    bodyLines: keptMap,
  };
}

/**
 * Strips leading blank lines and trailing EOF blank lines without modifying leading indentation
 * of authored content lines (used by frontmatter format).
 */
function trimFrontmatterBodyWithMap(
  lines: string[],
  origLineNumbers: number[],
): { body: string; bodyLines: number[] } {
  let start = 0;
  let end = lines.length - 1;

  while (start <= end && lines[start]!.trim().length === 0) {
    start++;
  }
  while (end >= start && lines[end]!.trim().length === 0) {
    end--;
  }

  if (start > end) {
    return { body: '', bodyLines: [] };
  }

  return {
    body: lines.slice(start, end + 1).join('\n'),
    bodyLines: origLineNumbers.slice(start, end + 1),
  };
}

export function readFrontmatterFile(
  source: SourceManifestSpec,
  file: string,
  content: string,
): ReadSourceFileResult {
  const diagnostics: InternalDiagnostic[] = [];
  const rawLines = splitLinesPreserve(content);
  const totalLines = rawLines.length;

  let meta: Record<string, unknown> = {};
  const metaSpans: Record<string, SourceSpan> = {};
  let bodyStartIdx = 0;

  if (rawLines.length > 0 && /^---[ \t]*$/.test(rawLines[0]!)) {
    let closeIdx = -1;
    for (let i = 1; i < rawLines.length; i++) {
      if (/^---[ \t]*$/.test(rawLines[i]!)) {
        closeIdx = i;
        break;
      }
    }
    if (closeIdx === -1) {
      diagnostics.push({
        code: 'SRC-001',
        severity: 'error',
        message: `Unclosed YAML frontmatter delimiter "---" in ${file}`,
        file,
        line: 1,
        column: 1,
        nonSuppressible: true,
      });
      return { blocks: [], diagnostics };
    }

    const fmText = rawLines.slice(1, closeIdx).join('\n');
    const parsed = parseYamlWithSpans(fmText, file, 1);
    for (const err of parsed.errors) {
      diagnostics.push({
        code: 'SRC-002',
        severity: 'error',
        message: err.isDuplicateKey
          ? `Duplicate YAML key in frontmatter of ${file}: ${err.message}`
          : `Invalid YAML frontmatter in ${file}: ${err.message}`,
        file,
        line: err.line,
        column: err.column,
        nonSuppressible: true,
      });
    }
    if (parsed.errors.length > 0) {
      return { blocks: [], diagnostics };
    }

    if (parsed.value !== null && parsed.value !== undefined) {
      if (typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
        diagnostics.push({
          code: 'SRC-002',
          severity: 'error',
          message: `Frontmatter in ${file} must be a YAML mapping`,
          file,
          line: 2,
          column: 1,
          nonSuppressible: true,
        });
        return { blocks: [], diagnostics };
      }
      const rawObj = parsed.value as Record<string, unknown>;
      meta = {};
      for (const [k, v] of Object.entries(rawObj)) {
        meta[k] = v;
        metaSpans[k] = parsed.lineIndex.getSpan([k]);
      }
    }

    bodyStartIdx = closeIdx + 1;
  }

  const bodyRawLines = rawLines.slice(bodyStartIdx);
  const origLines = bodyRawLines.map((_, idx) => bodyStartIdx + idx + 1);
  const { body, bodyLines } = trimFrontmatterBodyWithMap(bodyRawLines, origLines);

  let title = stemOf(file);
  let titleSpan: SourceSpan = { file, startLine: 1, endLine: 1 };
  if (typeof meta.name === 'string' && meta.name.length > 0) {
    title = meta.name;
    titleSpan = metaSpans.name ?? { file, startLine: 1, endLine: 1 };
  }

  const block: RawBlock = {
    sourceId: source.id,
    file,
    blockIndex: 0,
    format: 'frontmatter',
    title,
    titleSpan,
    meta,
    metaSpans,
    body,
    bodyLines,
    origin: { file, startLine: 1, endLine: Math.max(1, totalLines) },
  };

  return { blocks: [block], diagnostics };
}

export function readHeadingBlocksFile(
  source: SourceManifestSpec,
  file: string,
  content: string,
): ReadSourceFileResult {
  const diagnostics: InternalDiagnostic[] = [];
  const blocks: RawBlock[] = [];
  const lines = splitLinesPreserve(content);

  const ignoreRegexes: RegExp[] = [];
  if (source.ignoreHeadings) {
    for (const spec of source.ignoreHeadings) {
      const compiled = compileRegexSpec(spec);
      if (compiled.regex) ignoreRegexes.push(compiled.regex);
    }
  }

  let i = 0;
  let blockIndex = 0;

  while (i < lines.length) {
    const lineText = lines[i]!;
    const headingMatch = /^#{2,3}[ \t]+(.+)$/.exec(lineText);
    if (!headingMatch) {
      i++;
      continue;
    }

    const headingLine = i + 1;
    const rawTitle = headingMatch[1]!.trim();

    if (ignoreRegexes.some((rx) => rx.test(rawTitle))) {
      i++;
      continue;
    }

    // Must be followed immediately on line i + 1 by <!-- meta -->
    const nextLine = lines[i + 1];
    const metaMatch =
      nextLine !== undefined ? /^<!--\s*([^>]*?)\s*-->[ \t]*$/.exec(nextLine) : null;
    if (!metaMatch) {
      diagnostics.push({
        code: 'SRC-001',
        severity: 'error',
        message: `Malformed heading-block "${rawTitle}": expected <!-- meta --> comment immediately after heading`,
        file,
        line: headingLine,
        column: 1,
        nonSuppressible: true,
      });
      i++;
      continue;
    }

    const metaLine = i + 2;
    let fenceOpenIdx = i + 2;
    while (fenceOpenIdx < lines.length && lines[fenceOpenIdx]!.trim().length === 0) {
      fenceOpenIdx++;
    }

    if (
      fenceOpenIdx >= lines.length ||
      !/^```markdown[ \t]*$/.test(lines[fenceOpenIdx]!)
    ) {
      diagnostics.push({
        code: 'SRC-001',
        severity: 'error',
        message: `Malformed heading-block "${rawTitle}": expected \`\`\`markdown fence after metadata comment`,
        file,
        line: headingLine,
        column: 1,
        nonSuppressible: true,
      });
      i++;
      continue;
    }

    // Consume until closing ``` line; headings inside the fence are content!
    let fenceCloseIdx = -1;
    for (let j = fenceOpenIdx + 1; j < lines.length; j++) {
      if (/^```[ \t]*$/.test(lines[j]!)) {
        fenceCloseIdx = j;
        break;
      }
    }

    if (fenceCloseIdx === -1) {
      diagnostics.push({
        code: 'SRC-001',
        severity: 'error',
        message: `Malformed heading-block "${rawTitle}": unclosed \`\`\`markdown fence`,
        file,
        line: headingLine,
        column: 1,
        nonSuppressible: true,
      });
      break;
    }

    // Parse metadata segments separated by |
    const metaStr = metaMatch[1]!.trim();
    const meta: Record<string, unknown> = {};
    const metaSpans: Record<string, SourceSpan> = {};
    const metaSpan: SourceSpan = { file, startLine: metaLine, endLine: metaLine };

    if (metaStr.length > 0) {
      for (const part of metaStr.split('|')) {
        const piece = part.trim();
        if (piece.length === 0) continue;
        const kv = /^([^:=]+?)[:=](.*)$/.exec(piece);
        if (!kv) {
          const canonical = canonicalizeMetaKey(piece, source.metaAliases);
          meta[canonical] = '';
          metaSpans[canonical] = metaSpan;
          diagnostics.push({
            code: 'SRC-003',
            severity: 'warn',
            message: `Metadata segment "${piece}" has no ":" or "=" separator; treated as empty value`,
            file,
            line: metaLine,
          });
        } else {
          const canonical = canonicalizeMetaKey(kv[1]!, source.metaAliases);
          meta[canonical] = kv[2]!.trim();
          metaSpans[canonical] = metaSpan;
        }
      }
    }

    const bodyRawLines = lines.slice(fenceOpenIdx + 1, fenceCloseIdx);
    const origLines = bodyRawLines.map((_, idx) => fenceOpenIdx + 2 + idx);
    const { body, bodyLines } = trimLinesWithMap(bodyRawLines, origLines);

    blocks.push({
      sourceId: source.id,
      file,
      blockIndex,
      format: 'heading-blocks',
      title: rawTitle,
      titleSpan: { file, startLine: headingLine, endLine: headingLine },
      meta,
      metaSpans,
      body,
      bodyLines,
      origin: { file, startLine: headingLine, endLine: fenceCloseIdx + 1 },
    });

    blockIndex++;
    i = fenceCloseIdx + 1;
  }

  return { blocks, diagnostics };
}

/**
 * Removes matches of stripPattern while mapping every surviving line back to its original
 * 1-based line number in the file.
 */
function stripPatternWithLineMap(
  content: string,
  regex: RegExp,
): { lines: string[]; origLineNumbers: number[] } {
  // Normalize CRLF -> LF first while counting exact 1-based line numbers
  const norm = content.replace(/\r\n/g, '\n');

  // Build char offset -> 1-based line number map
  const charToLine: number[] = new Array(norm.length);
  let lineNum = 1;
  for (let i = 0; i < norm.length; i++) {
    charToLine[i] = lineNum;
    if (norm[i] === '\n') lineNum++;
  }

  // Track which character indices are removed
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const rx = new RegExp(regex.source, flags);
  const removedRanges: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = rx.exec(norm)) !== null) {
    if (m[0].length === 0) {
      rx.lastIndex++;
      continue;
    }
    removedRanges.push([m.index, m.index + m[0].length]);
    if (!regex.flags.includes('g')) break;
  }

  // Reconstruct surviving characters paired with their original line numbers
  const keptChars: string[] = [];
  const keptCharLines: number[] = [];
  let rIdx = 0;
  for (let i = 0; i < norm.length; i++) {
    while (rIdx < removedRanges.length && i >= removedRanges[rIdx]![1]) {
      rIdx++;
    }
    if (
      rIdx < removedRanges.length &&
      i >= removedRanges[rIdx]![0] &&
      i < removedRanges[rIdx]![1]
    ) {
      continue;
    }
    keptChars.push(norm[i]!);
    keptCharLines.push(charToLine[i]!);
  }

  const lines: string[] = [];
  const origLineNumbers: number[] = [];
  let curLine = '';
  let curLineNum: number | null = null;
  for (let i = 0; i < keptChars.length; i++) {
    const ch = keptChars[i]!;
    if (ch === '\n') {
      lines.push(curLine);
      origLineNumbers.push(curLineNum ?? keptCharLines[i]!);
      curLine = '';
      curLineNum = null;
    } else {
      if (curLineNum === null) curLineNum = keptCharLines[i]!;
      curLine += ch;
    }
  }
  if (curLine.length > 0 || lines.length === 0) {
    lines.push(curLine);
    origLineNumbers.push(curLineNum ?? (keptCharLines[keptCharLines.length - 1] ?? 1));
  }

  return { lines, origLineNumbers };
}

export function readWholeFile(
  source: SourceManifestSpec,
  file: string,
  content: string,
): ReadSourceFileResult {
  const totalLines = Math.max(1, splitLinesPreserve(content).length);

  let lines: string[];
  let origLineNumbers: number[];

  if (source.stripPattern) {
    const compiled = compileRegexSpec(source.stripPattern);
    if (compiled.regex) {
      const stripped = stripPatternWithLineMap(content, compiled.regex);
      lines = stripped.lines;
      origLineNumbers = stripped.origLineNumbers;
    } else {
      lines = splitLinesPreserve(content);
      origLineNumbers = lines.map((_, idx) => idx + 1);
    }
  } else {
    lines = splitLinesPreserve(content);
    origLineNumbers = lines.map((_, idx) => idx + 1);
  }

  const { body, bodyLines } = trimLinesWithMap(lines, origLineNumbers);

  const block: RawBlock = {
    sourceId: source.id,
    file,
    blockIndex: 0,
    format: 'whole-file',
    title: stemOf(file),
    titleSpan: { file, startLine: 1, endLine: 1 },
    meta: {},
    metaSpans: {},
    body,
    bodyLines,
    origin: { file, startLine: 1, endLine: totalLines },
  };

  return { blocks: [block], diagnostics: [] };
}

export function readSourceFile(
  source: SourceManifestSpec,
  file: string,
  content: string,
): ReadSourceFileResult {
  switch (source.format) {
    case 'frontmatter':
      return readFrontmatterFile(source, file, content);
    case 'heading-blocks':
      return readHeadingBlocksFile(source, file, content);
    case 'whole-file':
      return readWholeFile(source, file, content);
  }
}
