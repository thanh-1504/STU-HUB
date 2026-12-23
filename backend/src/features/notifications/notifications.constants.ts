import type { NotificationType } from '../../generated/prisma/enums';

/** About other people's content: shown only while everyone can see that content. */
export const PUBLIC_CONTENT_TYPES: NotificationType[] = [
  'NEW_SOLUTION',
  'NEW_COMMENT',
  'NEW_REPLY',
];
export const CLEAN_NOTIFICATIONS_JOB = 'clean-notifications';
/** Counted from the latest event, read or not. */
export const KEEP_NOTIFICATIONS_MS = 90 * 24 * 60 * 60 * 1000;
/** Tabs and devices one user may connect at once. */
export const MAX_SOCKETS_PER_USER = 20;
/** The only event the server sends. It has no content: the client asks the API. */
export const NOTIFICATIONS_CHANGED = 'notifications:changed';
