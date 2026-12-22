import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { UPLOAD_PURPOSES } from '../upload.constants';

export const fileNameSchema = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\p{Cc}\p{Cf}/\\]+$/u);

export const createUploadsSchema = z.strictObject({
  purpose: z.enum(UPLOAD_PURPOSES),
  files: z
    .array(
      z.strictObject({
        name: fileNameSchema,
        mimeType: z.string().trim().max(255),
        sizeBytes: z.int().min(1).max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .min(1)
    .max(100),
});

export class CreateUploadsDto extends createZodDto(createUploadsSchema) {}
