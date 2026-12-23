import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import type { NotificationType } from '../../generated/prisma/enums';

export interface NewNotification {
  /** Null once the owner deleted their account: nobody is told. */
  userId: string | null;
  type: NotificationType;
  resourceId: string;
  solutionId?: string | null;
  commentId?: string;
  reason?: string;
}

export interface SavedEvent extends NewNotification {
  userId: string;
  groupKey?: string;
}

interface ServerEvents {
  'notifications:changed': () => void;
}
interface SocketData {
  userId: string;
  /** When the access token ends, in ms. */
  expiresAt: number;
  expiry?: NodeJS.Timeout;
}
export type NotificationsServer = Server<
  DefaultEventsMap,
  ServerEvents,
  DefaultEventsMap,
  SocketData
>;
export type NotificationsSocket = Socket<
  DefaultEventsMap,
  ServerEvents,
  DefaultEventsMap,
  SocketData
>;
