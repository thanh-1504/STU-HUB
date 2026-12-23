import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';
import {
  SOCKET_CONNECT_TIMEOUT_MS,
  SOCKET_MAX_MESSAGE_BYTES,
  SOCKET_PATH,
} from './realtime.constants';

/** The Socket.IO settings of every gateway. */
export class SocketIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly origin: string,
  ) {
    super(app);
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    return super.createIOServer(port, {
      ...options,
      path: SOCKET_PATH,
      cors: { origin: this.origin },
      // No long polling: it needs many requests, which the rate limits do not see.
      transports: ['websocket'],
      serveClient: false,
      connectTimeout: SOCKET_CONNECT_TIMEOUT_MS,
      maxHttpBufferSize: SOCKET_MAX_MESSAGE_BYTES,
    }) as Server;
  }
}
