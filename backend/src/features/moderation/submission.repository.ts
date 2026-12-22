import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { Prisma } from '../../generated/prisma/client';
import type { ReviewDecision } from '../../generated/prisma/enums';
import { reviewHistorySelect } from './submission.selects';
import type { ReviewTarget } from './submission.types';

@Injectable()
export class SubmissionRepository {
  constructor(private readonly prisma: PrismaService) {}

  createPending(target: ReviewTarget, tx: Tx = this.prisma) {
    return tx.moderationReview.create({
      data: target,
      select: { id: true },
    });
  }

  /** The open review describes the old content after an edit. False: there is none. */
  async clearRiskOfPending(target: ReviewTarget, tx: Tx = this.prisma) {
    const { count } = await tx.moderationReview.updateMany({
      where: { ...target, decision: null },
      data: {
        aiRiskLevel: null,
        aiRiskScore: null,
        aiReasons: Prisma.DbNull,
      },
    });
    return count > 0;
  }

  /** Decides the undecided review of an item; a decided review never changes. */
  async decidePending(
    target: ReviewTarget,
    decision: ReviewDecision,
    reviewerId: string | null,
    reason: string | null,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.moderationReview.updateMany({
      where: { ...target, decision: null },
      data: { decision, reviewerId, reason, decidedAt: new Date() },
    });
    return count;
  }

  list(target: ReviewTarget, tx: Tx = this.prisma) {
    return tx.moderationReview.findMany({
      where: target,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: reviewHistorySelect,
    });
  }
}
