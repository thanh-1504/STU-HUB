import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SubjectKind } from '../../../generated/prisma/enums';

export const listSubjectsSchema = z.strictObject({
  q: z.string().trim().max(100).optional(),
  kind: z.enum(SubjectKind).optional(),
});

export class ListSubjectsDto extends createZodDto(listSubjectsSchema) {}
