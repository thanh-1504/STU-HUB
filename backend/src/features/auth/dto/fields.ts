import { z } from 'zod';
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH } from '../auth.constants';

/** Stored lowercase; lookups use the same form. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));

/**
 * BUSINESS_RULES.md §2: at least 8 characters with a letter, a digit and a special
 * character (anything that is not a letter, digit or space); at most 72 bytes, the
 * part bcrypt reads. Not trimmed: spaces are part of the password.
 */
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES, {
    error: `at most ${PASSWORD_MAX_BYTES} bytes`,
  })
  .regex(/\p{L}/u, { error: 'needs a letter' })
  .regex(/\p{Nd}/u, { error: 'needs a digit' })
  .regex(/[^\p{L}\p{N}\s]/u, { error: 'needs a special character' });

export const otpCodeSchema = z.string().regex(/^\d{6}$/);

export const otpPurposeSchema = z.enum(['VERIFY_EMAIL', 'RESET_PASSWORD']);
