import type { RiskLevel } from '../../generated/prisma/enums';
import type { QUEUE_TARGET_TYPES } from './moderation.constants';

export type QueueTargetType = (typeof QUEUE_TARGET_TYPES)[number];

export interface QueueFilters {
  riskLevel?: RiskLevel;
  targetType?: QueueTargetType;
}
