import { z } from 'zod';

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

/**
 * Parses an optional string env variable, trimming whitespace and converting empty strings to null.
 */
export const optionalTrimmedString = z
  .string()
  .optional()
  .transform((val) => {
    const trimmed = val?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  });

/**
 * Parses an optional http:// or https:// URL env variable, returning null when unset or blank.
 */
export const optionalHttpUrl = optionalTrimmedString.refine(
  (val) => {
    if (val === null) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  },
  { message: 'Deve ser uma URL http:// ou https:// válida' },
);

/**
 * Parses a boolean environment variable accepting true/false, 1/0, yes/no, on/off.
 */
export function booleanEnv(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw.trim() === '') {
        return defaultValue;
      }
      const normalized = raw.trim().toLowerCase();
      if (TRUE_VALUES.has(normalized)) {
        return true;
      }
      if (FALSE_VALUES.has(normalized)) {
        return false;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Valor booleano inválido: "${raw}". Use true/false.`,
      });
      return z.NEVER;
    });
}

/**
 * Splits a comma-separated environment string into a trimmed, non-empty Set of IDs.
 */
export function parseIdSet(raw: string | undefined): Set<string> {
  if (!raw) {
    return new Set();
  }
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );
}

/**
 * Splits a whitespace-separated CLI argument string into individual tokens.
 */
export function parseArgs(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

/**
 * Formats Zod validation issues into a human-readable bulleted list for startup diagnostics.
 */
export function formatZodIssues(error: z.ZodError): string {
  return error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n');
}
