import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { displayNameSchema } from './display-name';

export const updateMeSchema = z.strictObject({
  displayName: displayNameSchema,
});

export class UpdateMeDto extends createZodDto(updateMeSchema) {}
