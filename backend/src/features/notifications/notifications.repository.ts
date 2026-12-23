import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { Prisma } from '../../generated/prisma/client';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import { uuidV7 } from '../../shared/utils/uuid-v7';
import { PUBLIC_CONTENT_TYPES } from './notifications.constants';
import { notificationSelect } from './notifications.selects';
import type { SavedEvent } from './notifications.types';

/** Decisions on one's own items always; the rest only while its content is public. */
const visibleTo = (userId: string): Prisma.NotificationWhereInput => ({
  userId,
  OR: [
    { type: { notIn: PUBLIC_CONTENT_TYPES } },
    {
      resource: { status: 'APPROVED' },
      OR: [{ solutionId: null }, { solution: { status: 'APPROVED' } }],
    },
  ],
});

@Injectable()
export class NotificationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * With a `groupKey`, adds to the unread notification of the group or starts one: a single
   * statement with the partial unique index `notifications_one_unread_per_group`, which
   * Prisma cannot name, so comments that arrive together end up in one row. Without a key
   * nothing conflicts. `clock_timestamp()` and not `now()` (when the transaction began) or
   * the clock of Node.js: `markReadUntil` compares these times.
   */
  save(event: SavedEvent, tx: Tx = this.prisma) {
    return tx.$executeRaw`
      INSERT INTO notifications AS n
        (id, user_id, type, resource_id, solution_id, comment_id, reason, group_key, occurred_at)
      VALUES (
        ${uuidV7()}::uuid, ${event.userId}::uuid, ${event.type}::"NotificationType",
        ${event.resourceId}::uuid, ${event.solutionId ?? null}::uuid,
        ${event.commentId ?? null}::uuid, ${event.reason ?? null},
        ${event.groupKey ?? null}, clock_timestamp()
      )
      ON CONFLICT (user_id, group_key) WHERE read_at IS NULL DO UPDATE SET
        count = n.count + 1,
        comment_id = EXCLUDED.comment_id,
        occurred_at = GREATEST(n.occurred_at, EXCLUDED.occurred_at)`;
  }

  async existsForSolution(
    userId: string,
    solutionId: string,
    tx: Tx = this.prisma,
  ) {
    const count = await tx.notification.count({
      where: { userId, solutionId, type: 'NEW_SOLUTION' },
    });
    return count > 0;
  }

  findPage(userId: string, page: PageQuery, tx: Tx = this.prisma) {
    const where = visibleTo(userId);
    return Promise.all([
      tx.notification.findMany({
        where,
        select: notificationSelect,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(page),
      }),
      tx.notification.count({ where }),
    ]);
  }

  countUnread(userId: string, tx: Tx = this.prisma) {
    return tx.notification.count({
      where: { ...visibleTo(userId), readAt: null },
    });
  }

  /** Hidden ones too. Returns how many were unread. */
  async markReadUntil(userId: string, until: Date, tx: Tx = this.prisma) {
    const { count } = await tx.notification.updateMany({
      where: { userId, readAt: null, occurredAt: { lte: until } },
      data: { readAt: new Date() },
    });
    return count;
  }

  async deleteBefore(before: Date, tx: Tx = this.prisma) {
    const { count } = await tx.notification.deleteMany({
      where: { occurredAt: { lt: before } },
    });
    return count;
  }
}
