import type { NotificationType } from '../../../generated/prisma/enums';

export interface NotificationResponse {
  id: string;
  type: NotificationType;
  /** Above 1 for grouped comments and replies. */
  count: number;
  /** Why a moderator or the virus scan rejected or removed the item. */
  reason: string | null;
  resource: { id: string; title: string };
  solutionId: string | null;
  /** The latest comment. */
  commentId: string | null;
  isRead: boolean;
  /** The latest event. */
  createdAt: string;
}

export interface UnreadCountResponse {
  count: number;
}

interface NotificationRow extends Omit<
  NotificationResponse,
  'isRead' | 'createdAt'
> {
  occurredAt: Date;
  readAt: Date | null;
}

export function toNotificationResponse(
  row: NotificationRow,
): NotificationResponse {
  return {
    id: row.id,
    type: row.type,
    count: row.count,
    reason: row.reason,
    resource: { id: row.resource.id, title: row.resource.title },
    solutionId: row.solutionId,
    commentId: row.commentId,
    isRead: row.readAt !== null,
    createdAt: row.occurredAt.toISOString(),
  };
}
