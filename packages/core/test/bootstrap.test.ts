import { describe, expect, it } from 'vitest';
import { TOME_CORE_VERSION } from '../src/index.js';

describe('@tome/core bootstrap', () => {
  it('exports core version', () => {
    expect(TOME_CORE_VERSION).toBe('0.1.0');
  });
});
