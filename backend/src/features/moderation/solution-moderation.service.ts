import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { SolutionsService } from '../solutions/solutions.service';
import type { ModSolutionResponse } from './dto/mod-solution.response';
import { SubmissionService } from './submission.service';
import type { SolutionDecision } from './submission.types';

/** Moderators' decisions on solutions; ModerationService does the same for resources. */
@Injectable()
export class SolutionModerationService {
  private readonly logger = new Logger(SolutionModerationService.name);

  constructor(
    private readonly tx: TransactionService,
    private readonly submission: SubmissionService,
    private readonly solutions: SolutionsService,
  ) {}

  async detail(id: string): Promise<ModSolutionResponse> {
    const [solution, reviews] = await Promise.all([
      this.solutions.findForModeration(id),
      this.submission.listForSolution(id),
    ]);
    if (!solution) throw new AppException(ErrorCode.NOT_FOUND);
    return { ...solution, reviews };
  }

  /** `seenUpdatedAt`: the version the moderator read; one edited since is not approved. */
  async approve(
    moderator: AuthUser,
    id: string,
    seenUpdatedAt: Date,
  ): Promise<ModSolutionResponse> {
    const { allImagesClean } = await this.assertDecidable(moderator, id);
    if (!allImagesClean) throw new AppException(ErrorCode.SCAN_NOT_CLEAN);
    await this.decide(
      {
        solutionId: id,
        decision: 'APPROVED',
        reviewerId: moderator.id,
        reason: null,
      },
      (tx) => this.solutions.markApproved(tx, id, seenUpdatedAt),
    );
    return this.detail(id);
  }

  async reject(
    moderator: AuthUser,
    id: string,
    reason: string,
  ): Promise<ModSolutionResponse> {
    await this.assertDecidable(moderator, id);
    await this.decide(
      {
        solutionId: id,
        decision: 'REJECTED',
        reviewerId: moderator.id,
        reason,
      },
      (tx) => this.solutions.markRejected(tx, id, reason),
    );
    return this.detail(id);
  }

  /** APPROVED → REMOVED, community and AI solutions alike. One's own is allowed. */
  async remove(
    moderator: AuthUser,
    id: string,
    reason: string,
  ): Promise<ModSolutionResponse> {
    if (!(await this.solutions.findModerationState(id))) {
      throw new AppException(ErrorCode.NOT_FOUND);
    }
    if (!(await this.solutions.markRemoved(id, moderator.id, reason))) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    this.logger.log(`solution removed solutionId=${id} by=${moderator.id}`);
    return this.detail(id);
  }

  /** Clear errors for the usual cases; the updates in `decide` check the state again. */
  private async assertDecidable(moderator: AuthUser, id: string) {
    const state = await this.solutions.findModerationState(id);
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    if (state.authorId === moderator.id) {
      throw new AppException(ErrorCode.FORBIDDEN);
    }
    if (state.status !== 'PENDING') {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    return state;
  }

  private async decide(
    decision: SolutionDecision,
    markSolution: (tx: Tx) => Promise<boolean>,
  ) {
    await this.tx.run(async (tx) => {
      // The solution first, then its review, as in an edit: no deadlock.
      const changed =
        (await markSolution(tx)) &&
        (await this.submission.decideSolution(tx, decision));
      if (!changed) throw new AppException(ErrorCode.INVALID_STATE);
    });
    this.logger.log(
      `solution decided solutionId=${decision.solutionId} decision=${decision.decision} by=${decision.reviewerId}`,
    );
  }
}
