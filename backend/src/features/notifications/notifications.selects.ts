export const notificationSelect = {
  id: true,
  type: true,
  count: true,
  reason: true,
  solutionId: true,
  commentId: true,
  occurredAt: true,
  readAt: true,
  resource: { select: { id: true, title: true } },
} as const;
