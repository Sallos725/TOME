import { getEncoding, type Tiktoken } from 'js-tiktoken';
import type { Tokenizer } from './types.js';

export type TokenizerKind = 'approx' | 'o200k' | 'cl100k';

/**
 * Default pluggable BPE-like approximate tokenizer (ADR-0003).
 * Always marks results as approximate (`approximate: true`).
 */
export const defaultApproximateTokenizer: Tokenizer = {
  name: 'approx-bpe-v1',
  approximate: true,
  countTokens(text: string): number {
    if (!text || text.trim().length === 0) return 0;

    let tokens = 0;
    const regex =
      /([\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]+)|([\u4E00-\u9FFF\u3040-\u30FF]+)|([A-Za-z]+)|([0-9]+)|([^\sA-Za-z0-9\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F\u4E00-\u9FFF\u3040-\u30FF]+)/g;

    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match[1]) {
        // Hangul syllables: ~1.1 tokens per character in typical BPE tokenizers
        tokens += Math.ceil(match[1].length * 1.1);
      } else if (match[2]) {
        // CJK / Kana: ~1 token per character
        tokens += match[2].length;
      } else if (match[3]) {
        // Latin words: ~4 chars per token
        tokens += Math.ceil(match[3].length / 4);
      } else if (match[4]) {
        // Digits: ~3 digits per token
        tokens += Math.ceil(match[4].length / 3);
      } else if (match[5]) {
        // Punctuation / symbols
        tokens += Math.ceil(match[5].length / 2);
      }
    }

    return Math.max(1, tokens);
  },
};

const bpeCache = new Map<'o200k_base' | 'cl100k_base', Tiktoken>();

function getCachedBpeEncoding(encodingName: 'o200k_base' | 'cl100k_base'): Tiktoken {
  const existing = bpeCache.get(encodingName);
  if (existing) return existing;
  const created = getEncoding(encodingName);
  bpeCache.set(encodingName, created);
  return created;
}

function createBpeTokenizer(encodingName: 'o200k_base' | 'cl100k_base'): Tokenizer {
  return {
    name: encodingName,
    approximate: false,
    countTokens(text: string): number {
      if (!text) return 0;
      const enc = getCachedBpeEncoding(encodingName);
      // Allow all special tokens as plain text so lorebook markers never throw
      return enc.encode(text, 'all').length;
    },
  };
}

export function normalizeTokenizerKind(raw: string | undefined): TokenizerKind {
  const lower = (raw ?? 'approx').trim().toLowerCase();
  if (lower === 'o200k' || lower === 'o200k_base') return 'o200k';
  if (lower === 'cl100k' || lower === 'cl100k_base') return 'cl100k';
  return 'approx';
}

export function getTokenizer(kind: TokenizerKind | string = 'approx'): Tokenizer {
  const normalized = normalizeTokenizerKind(kind);
  if (normalized === 'o200k') return createBpeTokenizer('o200k_base');
  if (normalized === 'cl100k') return createBpeTokenizer('cl100k_base');
  return defaultApproximateTokenizer;
}
