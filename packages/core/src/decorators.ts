import type { DecoratorIR } from './types.js';

/**
 * Verified RisuAI lorebook decorators baseline from risuai-bot-maker/references/lorebook.md (2026-12).
 * Note: `force` is intentionally excluded.
 */
export const VERIFIED_DECORATORS = new Set<string>([
  // Activation conditions
  'activate',
  'dont_activate',
  'activate_only_after',
  'activate_only_every',
  'keep_activate_after_match',
  'dont_activate_after_match',
  'probability',
  'is_greeting',
  'additional_keys',
  'exclude_keys',
  'exclude_keys_all',
  'scan_depth',
  'match_full_word',
  'match_partial_word',
  // Placement & role
  'depth',
  'reverse_depth',
  'end',
  'position',
  'role',
  // Priority & token budget
  'priority',
  'ignore_on_max_context',
  // Injection
  'inject_lore',
  'inject_at',
  'inject_prepend',
  'inject_replace',
  // Recursive scanning
  'recursive',
  'unrecursive',
  'no_recursive_search',
  // Other
  'disable_ui_prompt',
]);

export const ACTIVATION_DECORATORS = new Set<string>([
  'activate',
  'dont_activate',
  'activate_only_after',
  'activate_only_every',
  'keep_activate_after_match',
  'dont_activate_after_match',
  'probability',
  'is_greeting',
  'additional_keys',
  'exclude_keys',
  'exclude_keys_all',
]);

export interface ParsedDecorators {
  /** Leading contiguous decorators */
  decorators: DecoratorIR[];
  /** Number of leading lines consumed by decorators (in the input text lines) */
  leadingCount: number;
  /** 0-based line indices of non-leading lines starting with @@ (stray decorators for DEC-002) */
  strayLineIndices: number[];
}

export function parseDecoratorLine(
  lineText: string,
  sourceLine: number,
): DecoratorIR | null {
  const match = /^(@@(@?))([A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+(.*))?$/.exec(lineText);
  if (!match) return null;
  const fallback = match[2] === '@';
  const name = match[3]!;
  const rawArgs = match[4];
  const args =
    rawArgs !== undefined && rawArgs.trim().length > 0
      ? rawArgs.split(',').map((s) => s.trim())
      : [];
  return { name, args, fallback, line: sourceLine };
}

export function parseDecoratorsFromText(
  text: string,
  bodyLines?: number[],
): ParsedDecorators {
  const lines = text.length === 0 ? [] : text.split(/\r?\n/);
  const decorators: DecoratorIR[] = [];
  let leadingCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i]!;
    if (!lineText.startsWith('@@')) {
      break;
    }
    const sourceLine = bodyLines?.[i] ?? i + 1;
    const parsed = parseDecoratorLine(lineText, sourceLine);
    if (!parsed) {
      break;
    }
    decorators.push(parsed);
    leadingCount = i + 1;
  }

  const strayLineIndices: number[] = [];
  for (let i = leadingCount; i < lines.length; i++) {
    const lineText = lines[i]!;
    if (/^@@(@?)[A-Za-z_][A-Za-z0-9_]*(?:[ \t]|$)/.test(lineText)) {
      strayLineIndices.push(i);
    }
  }

  return { decorators, leadingCount, strayLineIndices };
}
