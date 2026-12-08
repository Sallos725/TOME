import type { Tokenizer } from './types.js';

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
