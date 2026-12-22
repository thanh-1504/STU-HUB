import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { REASON_MAX_LENGTH } from '../moderation.constants';

/** The uploader reads this text. Line breaks are allowed, other control characters are not. */
export const decisionReasonSchema = z.strictObject({
  reason: z
    .string()
    .normalize('NFC')
    .trim()
    .min(1)
    .max(REASON_MAX_LENGTH)
    .regex(/^(?:[^\p{Cc}]|[\n\r])*$/u),
});

export class DecisionReasonDto extends createZodDto(decisionReasonSchema) {}
