import { createZodDto } from 'nestjs-zod';
import { createSubjectSchema } from './create-subject.dto';

export const updateSubjectSchema = createSubjectSchema
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, {
    error: 'Send at least one field',
  });

export class UpdateSubjectDto extends createZodDto(updateSubjectSchema) {}
