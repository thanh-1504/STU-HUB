import { Logger } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { ExtendedError } from 'socket.io';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import {
  MAX_SOCKETS_PER_USER,
  NOTIFICATIONS_CHANGED,
} from './notifications.constants';
import type {
  NotificationsServer,
  NotificationsSocket,
} from './notifications.types';
import { SocketAuthService } from './socket-auth.service';

const roomOf = (userId: string) => `user:${userId}`;

/**
 * Tells the open tabs of a user that their notifications changed. Only a hint without
 * content: the client reads the API, so a lost signal costs nothing but time. It knows the
 * sockets of this Node.js process only. Clients send nothing: there are no message handlers.
 */
@WebSocketGateway()
export class NotificationsGateway
  implements
    OnGatewayInit<NotificationsServer>,
    OnGatewayConnection<NotificationsSocket>,
    OnGatewayDisconnect<NotificationsSocket>
{
  private readonly logger = new Logger(NotificationsGateway.name);
  /** Connections whose sign-in is being checked. */
  private readonly signingIn = new WeakSet<object>();

  @WebSocketServer()
  private readonly server!: NotificationsServer;

  constructor(private readonly auth: SocketAuthService) {}

  /** Before the connection exists, so a refused client never joins anything. */
  afterInit(server: NotificationsServer) {
    server.use((socket, next) => {
      this.admit(socket).then(
        () => next(),
        (error: unknown) => next(this.toConnectError(error)),
      );
    });
  }

  handleConnection(socket: NotificationsSocket) {
    const { userId, expiresAt } = socket.data;
    // Counted and joined in one go: parallel connections cannot pass the limit together.
    const room = this.server.sockets.adapter.rooms.get(roomOf(userId));
    if ((room?.size ?? 0) >= MAX_SOCKETS_PER_USER) {
      socket.disconnect(true);
      return;
    }
    void socket.join(roomOf(userId));
    // As long as the token, no longer: the client connects again with a new one.
    socket.data.expiry = setTimeout(
      () => socket.disconnect(true),
      expiresAt - Date.now(),
    ).unref();
  }

  handleDisconnect(socket: NotificationsSocket) {
    clearTimeout(socket.data.expiry);
  }

  signal(userId: string): void {
    this.server.to(roomOf(userId)).emit(NOTIFICATIONS_CHANGED);
  }

  private async admit(socket: NotificationsSocket) {
    const { conn } = socket;
    // Socket.IO accepts many sign-ins at once on one connection, and the rate limits don't
    // see them: a flood would use up the database connections. One after another is fine.
    if (this.signingIn.has(conn)) {
      conn.close();
      throw new AppException(ErrorCode.RATE_LIMITED);
    }
    this.signingIn.add(conn);
    try {
      const { userId, expiresAt } = await this.auth.authenticate(
        socket.handshake.auth,
      );
      socket.data.userId = userId;
      socket.data.expiresAt = expiresAt;
    } finally {
      this.signingIn.delete(conn);
    }
  }

  /** `data.code` as in the API's error envelope. */
  private toConnectError(error: unknown): ExtendedError {
    const known = error instanceof AppException;
    if (!known) {
      this.logger.error(
        'socket sign-in failed',
        error instanceof Error ? error.stack : undefined,
      );
    }
    const code = known ? error.code : ErrorCode.INTERNAL_ERROR;
    return Object.assign(new Error(code), { data: { code } });
  }
}
