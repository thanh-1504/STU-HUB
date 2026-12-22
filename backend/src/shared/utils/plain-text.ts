import { z } from 'zod';

/** Line breaks and tabs are allowed, other control characters are not. */
const ALLOWED = /^(?:[^\p{Cc}]|[\n\r\t])*$/u;
/** Invisible characters alone (U+200B) would look blank; inside emoji they are fine. */
const HAS_VISIBLE = /[^\s\p{Cc}\p{Cf}]/u;

/** Text a person writes and others read: trimmed, never blank. */
export const plainText = (maxLength: number) =>
  z
    .string()
    .normalize('NFC')
    .trim()
    .min(1)
    .max(maxLength)
    .regex(ALLOWED)
    .regex(HAS_VISIBLE);
