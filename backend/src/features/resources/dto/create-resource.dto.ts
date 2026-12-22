import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ResourceType } from '../../../generated/prisma/enums';
import {
  academicYearSchema,
  descriptionSchema,
  examTermSchema,
  originalNameSchema,
  semesterSchema,
  titleSchema,
} from './resource-fields';

export const createResourceSchema = z.strictObject({
  type: z.enum(ResourceType),
  subjectId: z.uuid(),
  title: titleSchema,
  description: descriptionSchema.optional(),
  academicYear: academicYearSchema,
  semester: semesterSchema.optional(),
  examTerm: examTermSchema.optional(),
  lecturerId: z.uuid().optional(),
  // The real limit is checked in the upload service (TOO_MANY_FILES).
  files: z
    .array(
      z.strictObject({ uploadId: z.uuid(), originalName: originalNameSchema }),
    )
    .min(1)
    .max(100),
});

export class CreateResourceDto extends createZodDto(createResourceSchema) {}
