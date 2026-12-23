import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { ResourcesService } from '../resources/resources.service';
import type { ListQueueDto } from './dto/list-queue.dto';
import type { ModResourceResponse } from './dto/mod-resource.response';
import {
  type QueueItemResponse,
  toQueueItemResponse,
} from './dto/queue-item.response';
import { ModerationRepository } from './moderation.repository';
import { SubmissionService } from './submission.service';
import type { ResourceDecision } from './submission.types';

@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly repository: ModerationRepository,
    private readonly tx: TransactionService,
    private readonly submission: SubmissionService,
    private readonly resources: ResourcesService,
  ) {}

  async queue({
    page,
    pageSize,
    ...filters
  }: ListQueueDto): Promise<Paginated<QueueItemResponse>> {
    const [rows, total] = await this.repository.listQueue(filters, {
      page,
      pageSize,
    });
    return new Paginated(rows.map(toQueueItemResponse), total, {
      page,
      pageSize,
    });
  }

  async resourceDetail(id: string): Promise<ModResourceResponse> {
    const [resource, reviews] = await Promise.all([
      this.resources.findForModeration(id),
      this.submission.listForResource(id),
    ]);
    if (!resource) throw new AppException(ErrorCode.NOT_FOUND);
    return { ...resource, reviews };
  }

  /** `seenUpdatedAt`: the version the moderator read; one edited since is not approved. */
  async approveResource(
    moderator: AuthUser,
    id: string,
    seenUpdatedAt: Date,
  ): Promise<ModResourceResponse> {
    const { allFilesClean } = await this.assertDecidable(moderator, id);
    if (!allFilesClean) throw new AppException(ErrorCode.SCAN_NOT_CLEAN);
    await this.decide(
      {
        resourceId: id,
        decision: 'APPROVED',
        reviewerId: moderator.id,
        reason: null,
      },
      (tx) => this.resources.markApproved(tx, id, seenUpdatedAt),
    );
    return this.resourceDetail(id);
  }

  /** Allowed before the scan has finished: a wrong subject does not need a virus scan. */
  async rejectResource(
    moderator: AuthUser,
    id: string,
    reason: string,
  ): Promise<ModResourceResponse> {
    await this.assertDecidable(moderator, id);
    await this.decide(
      {
        resourceId: id,
        decision: 'REJECTED',
        reviewerId: moderator.id,
        reason,
      },
      (tx) => this.resources.markRejected(tx, id, reason),
    );
    return this.resourceDetail(id);
  }

  /** APPROVED → REMOVED. Moderators may remove their own: it takes content down, not up. */
  async removeResource(
    moderator: AuthUser,
    id: string,
    reason: string,
  ): Promise<ModResourceResponse> {
    if (!(await this.resources.findModerationState(id))) {
      throw new AppException(ErrorCode.NOT_FOUND);
    }
    if (!(await this.resources.markRemoved(id, moderator.id, reason))) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    this.logger.log(`resource removed resourceId=${id} by=${moderator.id}`);
    return this.resourceDetail(id);
  }

  /** Clear errors for the usual cases; the updates in `decide` check the state again. */
  private async assertDecidable(moderator: AuthUser, id: string) {
    const state = await this.resources.findModerationState(id);
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    if (state.uploaderId === moderator.id) {
      throw new AppException(ErrorCode.FORBIDDEN);
    }
    if (state.status !== 'PENDING') {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    return state;
  }

  /**
   * The resource and its review change together or not at all. When either was decided in
   * the meantime (another moderator, the virus scan) or edited before an approval, everything rolls back.
   */
  private async decide(
    decision: ResourceDecision,
    markResource: (tx: Tx) => Promise<boolean>,
  ) {
    await this.tx.run(async (tx) => {
      // Always the resource first, then the review, so two decisions cannot deadlock.
      const changed =
        (await markResource(tx)) &&
        (await this.submission.decideResource(tx, decision));
      if (!changed) throw new AppException(ErrorCode.INVALID_STATE);
    });
    this.logger.log(
      `resource decided resourceId=${decision.resourceId} decision=${decision.decision} by=${decision.reviewerId}`,
    );
  }
}
