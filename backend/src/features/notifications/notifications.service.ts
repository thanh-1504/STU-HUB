import { Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import type { AuthUser } from '../../shared/types/auth-user';
import { Paginated } from '../../shared/utils/pagination';
import type { ListNotificationsDto } from './dto/notification.dto';
import {
  type NotificationResponse,
  toNotificationResponse,
  type UnreadCountResponse,
} from './dto/notification.response';
import { KEEP_NOTIFICATIONS_MS } from './notifications.constants';
import { NotificationsGateway } from './notifications.gateway';
import { NotificationsRepository } from './notifications.repository';
import type { NewNotification } from './notifications.types';

/**
 * The features that own the content call `notify*` in the transaction of the event, so a
 * rolled back decision tells nobody and a saved one is never forgotten.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly tx: TransactionService,
    private readonly gateway: NotificationsGateway,
  ) {}

  /** `actorId`: who did it. Nobody is told about their own action. */
  async notify(
    tx: Tx,
    event: NewNotification,
    actorId: string | null = null,
  ): Promise<void> {
    const { userId } = event;
    if (userId === null || userId === actorId) return;
    await this.repository.save({ ...event, userId }, tx);
    this.signalAfterCommit(tx, userId);
  }

  /** Once per solution: approving it again after an edit is no news. */
  async notifyNewSolution(
    tx: Tx,
    event: { userId: string | null; resourceId: string; solutionId: string },
    authorId: string | null,
  ): Promise<void> {
    if (
      event.userId !== null &&
      (await this.repository.existsForSolution(
        event.userId,
        event.solutionId,
        tx,
      ))
    ) {
      return;
    }
    await this.notify(tx, { ...event, type: 'NEW_SOLUTION' }, authorId);
  }

  /**
   * Unread comments in one place, or replies to one comment, share one notification.
   * Call last in the transaction: the shared row stays locked until the commit.
   */
  async notifyComment(
    tx: Tx,
    event: {
      userId: string | null;
      resourceId: string;
      solutionId: string | null;
      commentId: string;
      parentId: string | null;
    },
    authorId: string,
  ): Promise<void> {
    const { userId, parentId, ...rest } = event;
    if (userId === null || userId === authorId) return;
    const groupKey = parentId
      ? `reply:${parentId}`
      : `comment:${rest.solutionId ?? rest.resourceId}`;
    await this.repository.save(
      {
        ...rest,
        userId,
        groupKey: groupKey.toLowerCase(),
        type: parentId ? 'NEW_REPLY' : 'NEW_COMMENT',
      },
      tx,
    );
    this.signalAfterCommit(tx, userId);
  }

  async list(
    user: AuthUser,
    page: ListNotificationsDto,
  ): Promise<Paginated<NotificationResponse>> {
    const [rows, total] = await this.repository.findPage(user.id, page);
    return new Paginated(rows.map(toNotificationResponse), total, page);
  }

  async unreadCount(user: AuthUser): Promise<UnreadCountResponse> {
    return { count: await this.repository.countUnread(user.id) };
  }

  /** Up to the newest one on the screen: one that just arrived stays unread. */
  async readAll(user: AuthUser, before: Date): Promise<UnreadCountResponse> {
    if ((await this.repository.markReadUntil(user.id, before)) > 0) {
      // The user's other tabs still show the old number.
      this.gateway.signal(user.id);
    }
    return this.unreadCount(user);
  }

  async deleteOld(now = Date.now()): Promise<void> {
    const count = await this.repository.deleteBefore(
      new Date(now - KEEP_NOTIFICATIONS_MS),
    );
    if (count > 0) this.logger.log(`old notifications deleted count=${count}`);
  }

  private signalAfterCommit(tx: Tx, userId: string) {
    this.tx.afterCommit(tx, () => this.gateway.signal(userId));
  }
}
