import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import { NotificationsService } from '../notifications/notifications.service';
import { PublicResourcesService } from '../resources/public-resources.service';
import { SolutionsService } from '../solutions/solutions.service';
import { MAX_REPLIES } from './comments.constants';
import { CommentsRepository } from './comments.repository';
import type { CommentPlace } from './comments.types';
import type { CreateCommentDto, ListCommentsDto } from './dto/comment.dto';
import {
  type CommentResponse,
  toCommentResponse,
} from './dto/comment.response';

const invalidParent = (issue: string) =>
  new AppException(ErrorCode.VALIDATION_FAILED, [{ field: 'parentId', issue }]);

@Injectable()
export class CommentsService {
  private readonly logger = new Logger(CommentsService.name);

  constructor(
    private readonly repository: CommentsRepository,
    private readonly tx: TransactionService,
    private readonly resources: PublicResourcesService,
    private readonly solutions: SolutionsService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Without `solutionId`: only the comments on the resource itself. */
  async list(
    resourceId: string,
    { solutionId, page, pageSize }: ListCommentsDto,
  ): Promise<Paginated<CommentResponse>> {
    const place = { resourceId, solutionId: solutionId ?? null };
    await this.assertPublic(place);
    const [rows, total] = await this.repository.findPage(place, {
      page,
      pageSize,
    });
    return new Paginated(rows.map(toCommentResponse), total, {
      page,
      pageSize,
    });
  }

  /** Visible at once: comments are not reviewed in advance. */
  async create(
    user: AuthUser,
    resourceId: string,
    { body, parentId, solutionId }: CreateCommentDto,
  ): Promise<CommentResponse> {
    const place = { resourceId, solutionId: solutionId ?? null };
    await this.assertPublic(place);
    const row = await this.tx.run(async (tx) => {
      // One person per comment: whoever wrote what it answers.
      const recipientId = parentId
        ? await this.lockParentAuthor(tx, parentId, place)
        : await this.findOwnerId(tx, place);
      const created = await this.repository.create(
        { ...place, authorId: user.id, parentId: parentId ?? null, body },
        tx,
      );
      await this.notifications.notifyComment(
        tx,
        {
          ...place,
          userId: recipientId,
          commentId: created.id,
          parentId: parentId ?? null,
        },
        user.id,
      );
      return created;
    });
    this.logger.log(
      `comment created commentId=${row.id} resourceId=${resourceId} userId=${user.id}`,
    );
    return toCommentResponse(row);
  }

  /** By its author or by staff, also on a hidden resource. Deleting twice changes nothing. */
  async remove(user: AuthUser, id: string): Promise<null> {
    const state = await this.repository.findAccessState(id);
    if (!state) throw new AppException(ErrorCode.NOT_FOUND);
    // On writes the auth guard has just read the role from the database.
    const isStaff = user.role === 'MODERATOR' || user.role === 'ADMIN';
    if (state.authorId !== user.id && !isStaff) {
      const isPublic =
        state.resource.status === 'APPROVED' &&
        (state.solution === null || state.solution.status === 'APPROVED');
      throw new AppException(
        isPublic ? ErrorCode.FORBIDDEN : ErrorCode.NOT_FOUND,
      );
    }
    if (await this.repository.markDeleted(id)) {
      this.logger.log(`comment deleted commentId=${id} by=${user.id}`);
    }
    return null;
  }

  // For reports

  /** Call first in a report's transaction. NOT_FOUND unless everyone can read the comment. */
  async lockPublic(tx: Tx, id: string): Promise<void> {
    if (!(await this.repository.lockPublic(id, tx))) {
      throw new AppException(ErrorCode.NOT_FOUND);
    }
  }

  /** A moderator's removal, in the caller's transaction. False: it was deleted before. */
  markRemoved(tx: Tx, id: string): Promise<boolean> {
    return this.repository.markDeleted(id, tx);
  }

  private async assertPublic({ resourceId, solutionId }: CommentPlace) {
    await this.resources.getType(resourceId); // NOT_FOUND when hidden
    if (solutionId) await this.solutions.assertPublicOn(resourceId, solutionId);
  }

  private findOwnerId(tx: Tx, { resourceId, solutionId }: CommentPlace) {
    return solutionId
      ? this.solutions.findAuthorId(tx, solutionId)
      : this.resources.findUploaderId(tx, resourceId);
  }

  /** Locks the parent, so it cannot be deleted or filled up before the reply is saved. */
  private async lockParentAuthor(
    tx: Tx,
    parentId: string,
    place: CommentPlace,
  ): Promise<string | null> {
    const parent = await this.repository.lockParent(parentId, tx);
    if (
      !parent ||
      parent.resourceId !== place.resourceId ||
      parent.solutionId !== place.solutionId
    ) {
      throw invalidParent('not_found');
    }
    // Two levels only: a reply to a reply belongs under the first comment.
    if (parent.parentId) throw invalidParent('is_a_reply');
    if (parent.deletedAt || parent._count.replies >= MAX_REPLIES) {
      throw new AppException(ErrorCode.INVALID_STATE);
    }
    return parent.authorId;
  }
}
