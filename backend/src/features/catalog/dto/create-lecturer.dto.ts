import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { toSlug } from '../catalog.helpers';

const lecturerName = z
  .string()
  .normalize('NFC')
  .trim()
  .max(100)
  .regex(/^\P{Cc}+$/u)
  .transform((name) => name.replace(/\s+/g, ' '))
  .refine((name) => toSlug(name) !== '', {
    error: 'The name needs a letter or a digit',
  });

export const createLecturerSchema = z.strictObject({
  facultyId: z.uuid(),
  name: lecturerName,
});

export const updateLecturerSchema = z.strictObject({ name: lecturerName });

export class CreateLecturerDto extends createZodDto(createLecturerSchema) {}
export class UpdateLecturerDto extends createZodDto(updateLecturerSchema) {}
