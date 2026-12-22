import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginationShape } from '../../../shared/utils/pagination';
import { COMMENT_MAX_LENGTH } from '../comments.constants';

export const listCommentsSchema = z.strictObject({
  ...paginationShape,
  solutionId: z.uuid().optional(),
});

/** Plain text. Line breaks and tabs are allowed, other control characters are not. */
const ALLOWED = /^(?:[^\p{Cc}]|[\n\r\t])*$/u;
/** Invisible characters alone (U+200B) would make a blank comment; inside emoji they are fine. */
const HAS_VISIBLE = /[^\s\p{Cc}\p{Cf}]/u;

export const createCommentSchema = z.strictObject({
  body: z
    .string()
    .normalize('NFC')
    .trim()
    .min(1)
    .max(COMMENT_MAX_LENGTH)
    .regex(ALLOWED)
    .regex(HAS_VISIBLE),
  parentId: z.uuid().optional(),
  solutionId: z.uuid().optional(),
});

export class ListCommentsDto extends createZodDto(listCommentsSchema) {}
export class CreateCommentDto extends createZodDto(createCommentSchema) {}
