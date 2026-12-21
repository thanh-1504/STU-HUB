import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SubjectKind } from '../../../generated/prisma/enums';
import { toSlug } from '../catalog.helpers';

export const createSubjectSchema = z.strictObject({
  facultyId: z.uuid(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_.-]{1,29}$/),
  name: z
    .string()
    .normalize('NFC')
    .trim()
    .max(150)
    .regex(/^\P{Cc}+$/u)
    .refine((name) => toSlug(name) !== '', {
      error: 'The name needs a letter or a digit',
    }),
  kind: z.enum(SubjectKind),
});

export class CreateSubjectDto extends createZodDto(createSubjectSchema) {}
