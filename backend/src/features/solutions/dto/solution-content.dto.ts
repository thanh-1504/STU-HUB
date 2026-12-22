import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CONTENT_MAX_LENGTH } from '../solutions.constants';

/**
 * Markdown, stored as written: the page that shows it must not render raw HTML.
 * Line breaks and tabs are allowed, other control characters are not.
 */
const contentMdSchema = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(CONTENT_MAX_LENGTH)
  .regex(/^(?:[^\p{Cc}]|[\n\r\t])*$/u);

const newImageSchema = z.strictObject({ uploadId: z.uuid() });
const keptImageSchema = z.strictObject({ imageId: z.uuid() });

const isUnique = (values: string[]) => new Set(values).size === values.length;

// The real limit is checked in the upload service (TOO_MANY_FILES).
const MAX_LIST_LENGTH = 100;

export const createSolutionSchema = z.strictObject({
  contentMd: contentMdSchema,
  images: z
    .array(newImageSchema)
    .max(MAX_LIST_LENGTH)
    .refine((images) => isUnique(images.map((image) => image.uploadId)), {
      error: 'The same image twice',
    })
    .optional(),
});

/** `images` is the whole ordered list; left out, the images stay as they are. */
export const updateSolutionSchema = z
  .strictObject({
    contentMd: contentMdSchema.optional(),
    images: z
      .array(z.union([keptImageSchema, newImageSchema]))
      .max(MAX_LIST_LENGTH)
      .refine((images) => isUnique(images.flatMap(Object.values<string>)), {
        error: 'The same image twice',
      })
      .optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    error: 'Send at least one field',
  });

export class CreateSolutionDto extends createZodDto(createSolutionSchema) {}
export class UpdateSolutionDto extends createZodDto(updateSolutionSchema) {}
