import type { ReportReason } from '../../generated/prisma/enums';
import type { REPORT_TARGET_TYPES } from './reports.constants';

export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export interface ReportTarget {
  type: ReportTargetType;
  id: string;
}

export interface NewReport {
  reporterId: string;
  target: ReportTarget;
  reason: ReportReason;
  details: string | null;
}
