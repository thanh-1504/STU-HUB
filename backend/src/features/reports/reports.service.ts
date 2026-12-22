import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { isUniqueViolation } from '../../shared/utils/prisma-errors';
import { CommentsService } from '../comments/comments.service';
import { PublicResourcesService } from '../resources/public-resources.service';
import { ResourcesService } from '../resources/resources.service';
import { SolutionsService } from '../solutions/solutions.service';
import type {
  CreateReportDto,
  ListReportsDto,
  ResolveReportDto,
} from './dto/report.dto';
import {
  type CreatedReportResponse,
  type ReportResponse,
  type ResolvedReportResponse,
  toReportResponse,
} from './dto/report.response';
import { ReportsRepository } from './reports.repository';
import type { ReportTarget } from './reports.types';

const invalidReason = (issue: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, [{ field: 'reason', issue }]);

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly repository: ReportsRepository,
    private readonly tx: TransactionService,
    private readonly publicResources: PublicResourcesService,
    private readonly resources: ResourcesService,
    private readonly solutions: SolutionsService,
    private readonly comments: CommentsService,
  ) {}

  /** The item stays visible. One's own is allowed: that is how to ask for its removal. */
  async create(
    user: AuthUser,
    { targetType, targetId, reason, details }: CreateReportDto,
  ): Promise<CreatedReportResponse> {
    const target = { type: targetType, id: targetId };
    try {
      const row = await this.tx.run(async (tx) => {
        // Held until the report is saved, so it cannot be removed or deleted in between.
        await this.lockPublic(tx, target);
        return this.repository.create(
          { reporterId: user.id, target, reason, details: details ?? null },
          tx,
        );
      });
      // Not who: the reporter stays out of the log too.
      this.logger.log(
        `report created reportId=${row.id} target=${targetType}:${targetId} reason=${reason}`,
      );
      return {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppException(ErrorCode.ALREADY_REPORTED);
      }
      throw error;
    }
  }

  async list({
    status,
    page,
    pageSize,
  }: ListReportsDto): Promise<Paginated<ReportResponse>> {
    const [reports, total] = await this.repository.findPage(status, {
      page,
      pageSize,
    });
    return new Paginated(
      reports.map(({ row, openCount }) => toReportResponse(row, openCount)),
      total,
      { page, pageSize },
    );
  }

  async resolve(
    moderator: AuthUser,
    id: string,
    { action, reason }: ResolveReportDto,
  ): Promise<ResolvedReportResponse> {
    const { target, ownerId } = await this.findOpenOrThrow(id);
    if (action === 'REMOVE_TARGET') {
      return this.removeTarget(moderator, id, target, reason);
    }
    // Nobody clears their own content. Taking it down is fine.
    if (ownerId === moderator.id) throw new AppException(ErrorCode.FORBIDDEN);
    return this.dismiss(moderator, id);
  }

  /** Closes this report only: others on the item may say something nobody has read yet. */
  private async dismiss(moderator: AuthUser, id: string) {
    const resolvedAt = new Date();
    const status = 'DISMISSED' as const;
    const closedCount = await this.repository.close([id], {
      status,
      resolvedById: moderator.id,
      resolvedAt,
    });
    if (closedCount === 0) throw new AppException(ErrorCode.INVALID_STATE);
    this.logger.log(`report dismissed reportId=${id} by=${moderator.id}`);
    return { id, status, resolvedAt: resolvedAt.toISOString(), closedCount };
  }

  /** The item goes and all its open reports close, or nothing changes. */
  private async removeTarget(
    moderator: AuthUser,
    id: string,
    target: ReportTarget,
    reason: string | undefined,
  ) {
    const resolvedAt = new Date();
    const status = 'RESOLVED' as const;
    const closedCount = await this.tx.run(async (tx) => {
      // The item first, then the reports, as when a report is created or an item deleted.
      await this.takeDown(tx, moderator, target, reason);
      const open = await this.repository.lockOpen(target, tx);
      // Another moderator was faster.
      if (!open.includes(id)) throw new AppException(ErrorCode.INVALID_STATE);
      return this.repository.close(
        open,
        { status, resolvedById: moderator.id, resolvedAt },
        tx,
      );
    });
    this.logger.log(
      `reported item removed reportId=${id} target=${target.type}:${target.id} closed=${closedCount} by=${moderator.id}`,
    );
    return { id, status, resolvedAt: resolvedAt.toISOString(), closedCount };
  }

  /** An item that is down already is fine: its reports only need closing. */
  private async takeDown(
    tx: Tx,
    moderator: AuthUser,
    { type, id }: ReportTarget,
    reason: string | undefined,
  ) {
    if (type === 'COMMENT') {
      // Comments have no place to store a reason.
      if (reason !== undefined) throw invalidReason('not_allowed');
      await this.comments.markRemoved(tx, id);
      return;
    }
    // The author reads it.
    if (reason === undefined) throw invalidReason('required');
    const owner = type === 'RESOURCE' ? this.resources : this.solutions;
    if (await owner.markRemoved(id, moderator.id, reason, tx)) return;
    const state = await owner.findModerationState(id, tx);
    // Deleted for good a moment ago, its reports with it.
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    if (state.status !== 'REMOVED' && state.status !== 'REJECTED') {
      // Waiting for review again after an edit: decide that review first.
      throw new AppException(ErrorCode.INVALID_STATE);
    }
  }

  private lockPublic(tx: Tx, { type, id }: ReportTarget): Promise<unknown> {
    switch (type) {
      case 'RESOURCE':
        return this.publicResources.lockPublic(tx, id);
      case 'SOLUTION':
        return this.solutions.lockPublic(tx, id);
      case 'COMMENT':
        return this.comments.lockPublic(tx, id);
    }
  }

  private async findOpenOrThrow(
    id: string,
  ): Promise<{ target: ReportTarget; ownerId: string | null }> {
    const report = await this.repository.findState(id);
    if (!report) throw new AppException(ErrorCode.NOT_FOUND);
    if (report.status !== 'OPEN') {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    const { resource, solution, comment } = report;
    if (resource) {
      return {
        target: { type: 'RESOURCE', id: resource.id },
        ownerId: resource.uploaderId,
      };
    }
    if (solution) {
      return {
        target: { type: 'SOLUTION', id: solution.id },
        ownerId: solution.authorId,
      };
    }
    // The CHECK on the table guarantees one target.
    if (!comment) throw new Error(`report without target reportId=${id}`);
    return {
      target: { type: 'COMMENT', id: comment.id },
      ownerId: comment.authorId,
    };
  }
}
