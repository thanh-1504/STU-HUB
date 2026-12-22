import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ResourceType } from '../../../generated/prisma/enums';

/** The filter panel sits inside a tab, so its counts follow the type of that tab. */
export const subjectFilterSchema = z.strictObject({
  type: z.enum(ResourceType).optional(),
});

export class SubjectFilterDto extends createZodDto(subjectFilterSchema) {}
