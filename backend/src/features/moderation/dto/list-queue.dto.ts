import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { RiskLevel } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';
import { QUEUE_TARGET_TYPES } from '../moderation.constants';

export const listQueueSchema = z.strictObject({
  ...paginationShape,
  targetType: z.enum(QUEUE_TARGET_TYPES).optional(),
  // Matches nothing until phase 6 fills in the scores.
  riskLevel: z.enum(RiskLevel).optional(),
});

export class ListQueueDto extends createZodDto(listQueueSchema) {}
