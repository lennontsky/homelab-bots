import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  booleanEnv,
  formatZodIssues,
  optionalHttpUrl,
  optionalTrimmedString,
  parseArgs,
  parseIdSet,
} from './env.js';

describe('bot-core config/env helpers', () => {
  it('trims optional strings and converts blank strings to null', () => {
    expect(optionalTrimmedString.parse('  hello  ')).toBe('hello');
    expect(optionalTrimmedString.parse('   ')).toBeNull();
    expect(optionalTrimmedString.parse(undefined)).toBeNull();
  });

  it('validates optional HTTP/HTTPS URLs and rejects other schemes', () => {
    expect(optionalHttpUrl.parse('https://example.com/hook')).toBe('https://example.com/hook');
    expect(optionalHttpUrl.parse('http://localhost:8080')).toBe('http://localhost:8080');
    expect(optionalHttpUrl.parse('')).toBeNull();
    expect(optionalHttpUrl.safeParse('ftp://example.com').success).toBe(false);
    expect(optionalHttpUrl.safeParse('not-a-url').success).toBe(false);
  });

  it('parses boolean environment variables with defaults and rejects invalid strings', () => {
    const schema = booleanEnv(true);
    expect(schema.parse(undefined)).toBe(true);
    expect(schema.parse('')).toBe(true);
    expect(schema.parse('false')).toBe(false);
    expect(schema.parse('0')).toBe(false);
    expect(schema.parse('YES')).toBe(true);
    expect(schema.parse('off')).toBe(false);
    expect(schema.safeParse('maybe').success).toBe(false);
  });

  it('parses comma-separated ID sets and whitespace-separated args', () => {
    expect(parseIdSet(' 111 , 222, , 333 ')).toEqual(new Set(['111', '222', '333']));
    expect(parseIdSet(undefined)).toEqual(new Set());
    expect(parseArgs(' -a   --flag=1  foo ')).toEqual(['-a', '--flag=1', 'foo']);
    expect(parseArgs('')).toEqual([]);
  });

  it('formats Zod issues cleanly', () => {
    const result = z.object({ TOKEN: z.string().min(1, 'obrigatório') }).safeParse({ TOKEN: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatZodIssues(result.error)).toBe('- TOKEN: obrigatório');
    }
  });
});
