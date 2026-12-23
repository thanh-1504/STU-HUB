import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ExamTerm, ResourceType } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';
import { SEARCH_MAX_LENGTH } from '../resources.constants';

export const listResourcesSchema = z.strictObject({
  ...paginationShape,
  subjectId: z.uuid().optional(),
  lecturerId: z.uuid().optional(),
  /** Slug, as in the page addresses. */
  faculty: z
    .string()
    .max(100)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  type: z.enum(ResourceType).optional(),
  examTerm: z.enum(ExamTerm).optional(),
  year: z.coerce.number().int().min(1900).max(2200).optional(),
  semester: z.coerce.number().int().min(1).max(3).optional(),
  hasSolution: z.stringbool({ truthy: ['true'], falsy: ['false'] }).optional(),
  // PostgreSQL refuses the null character; no other control character is useful either.
  q: z
    .string()
    .normalize('NFC')
    .trim()
    .max(SEARCH_MAX_LENGTH)
    .regex(/^\P{Cc}*$/u)
    .optional(),
  sort: z.enum(['-createdAt', '-ratingAvg']).default('-createdAt'),
});

export class ListResourcesDto extends createZodDto(listResourcesSchema) {}
