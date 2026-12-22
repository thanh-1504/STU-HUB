import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginationShape } from '../../../shared/utils/pagination';
import { plainText } from '../../../shared/utils/plain-text';
import { COMMENT_MAX_LENGTH } from '../comments.constants';

export const listCommentsSchema = z.strictObject({
  ...paginationShape,
  solutionId: z.uuid().optional(),
});

export const createCommentSchema = z.strictObject({
  body: plainText(COMMENT_MAX_LENGTH),
  parentId: z.uuid().optional(),
  solutionId: z.uuid().optional(),
});

export class ListCommentsDto extends createZodDto(listCommentsSchema) {}
export class CreateCommentDto extends createZodDto(createCommentSchema) {}
