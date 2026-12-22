import { z } from 'zod';
import { ExamTerm } from '../../../generated/prisma/enums';
import {
  DESCRIPTION_MAX_LENGTH,
  MIN_ACADEMIC_YEAR,
  TITLE_MAX_LENGTH,
} from '../resources.constants';
import { currentVietnamYear } from '../resources.helpers';

export const titleSchema = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(TITLE_MAX_LENGTH)
  .regex(/^\P{Cc}*$/u);

/** Line breaks are allowed; an empty description is stored as null. */
export const descriptionSchema = z
  .string()
  .normalize('NFC')
  .trim()
  .max(DESCRIPTION_MAX_LENGTH)
  .regex(/^(?:[^\p{Cc}]|[\n\r\t])*$/u)
  .transform((text) => (text === '' ? null : text));

export const academicYearSchema = z
  .int()
  .min(MIN_ACADEMIC_YEAR)
  .refine((year) => year <= currentVietnamYear(), {
    error: 'The year cannot be in the future',
  });

export const semesterSchema = z.int().min(1).max(3);
export const examTermSchema = z.enum(ExamTerm);

export const originalNameSchema = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}\p{Cf}/\\]+$/u);
