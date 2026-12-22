import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ReportReason, ReportStatus } from '../../../generated/prisma/enums';
import { paginationShape } from '../../../shared/utils/pagination';
import { plainText } from '../../../shared/utils/plain-text';
import {
  DETAILS_MAX_LENGTH,
  REASON_MAX_LENGTH,
  REPORT_ACTIONS,
  REPORT_TARGET_TYPES,
} from '../reports.constants';

export const createReportSchema = z
  .strictObject({
    targetType: z.enum(REPORT_TARGET_TYPES),
    targetId: z.uuid(),
    reason: z.enum(ReportReason),
    details: plainText(DETAILS_MAX_LENGTH).optional(),
  })
  .refine((v) => v.reason !== 'OTHER' || v.details !== undefined, {
    error: 'required for OTHER',
    path: ['details'],
  });

export const listReportsSchema = z.strictObject({
  ...paginationShape,
  status: z.enum(ReportStatus).default('OPEN'),
});

/** Whether `reason` is needed for a removal depends on the target: see ReportsService. */
export const resolveReportSchema = z
  .strictObject({
    action: z.enum(REPORT_ACTIONS),
    reason: plainText(REASON_MAX_LENGTH).optional(),
  })
  .refine((v) => v.action !== 'DISMISS' || v.reason === undefined, {
    error: 'not allowed for DISMISS',
    path: ['reason'],
  });

export class CreateReportDto extends createZodDto(createReportSchema) {}
export class ListReportsDto extends createZodDto(listReportsSchema) {}
export class ResolveReportDto extends createZodDto(resolveReportSchema) {}
