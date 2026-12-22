import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  academicYearSchema,
  descriptionSchema,
  examTermSchema,
  semesterSchema,
  titleSchema,
} from './resource-fields';

/** Metadata only: `type` and files cannot change. `null` clears an optional field. */
export const updateResourceSchema = z
  .strictObject({
    subjectId: z.uuid().optional(),
    title: titleSchema.optional(),
    description: descriptionSchema.nullable().optional(),
    academicYear: academicYearSchema.optional(),
    semester: semesterSchema.nullable().optional(),
    examTerm: examTermSchema.nullable().optional(),
    lecturerId: z.uuid().nullable().optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    error: 'Send at least one field',
  });

export class UpdateResourceDto extends createZodDto(updateResourceSchema) {}
