import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration } from './format.js';

describe('bot-core utils/format', () => {
  it('formats durations into compact readable tokens', () => {
    expect(formatDuration(-5)).toBe('0s');
    expect(formatDuration(42)).toBe('42s');
    expect(formatDuration(125)).toBe('2min');
    expect(formatDuration(3_665)).toBe('1h 1min');
    expect(formatDuration(90_060)).toBe('1d 1h 1min');
  });

  it('formats byte sizes across units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });
});
