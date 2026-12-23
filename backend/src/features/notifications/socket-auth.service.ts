import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { UsersService } from '../users/users.service';

const handshakeSchema = z.object({ token: z.string().max(4096) });
const payloadSchema = z.object({ sub: z.uuid(), exp: z.number() });

/** The global AuthGuard only sees HTTP requests, so a socket is checked here. */
@Injectable()
export class SocketAuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly users: UsersService,
  ) {}

  /** `auth`: what the client sent when it connected, `{ token: <access token> }`. */
  async authenticate(
    auth: unknown,
  ): Promise<{ userId: string; expiresAt: number }> {
    const { sub, exp } = await this.verify(auth);
    const state = await this.users.findAuthState(sub);
    if (!state) throw new AppException(ErrorCode.UNAUTHENTICATED);
    if (state.status === 'BANNED') {
      throw new AppException(ErrorCode.ACCOUNT_BANNED);
    }
    return { userId: state.id, expiresAt: exp * 1000 };
  }

  private async verify(auth: unknown) {
    try {
      const { token } = handshakeSchema.parse(auth);
      return payloadSchema.parse(await this.jwt.verifyAsync<object>(token));
    } catch {
      throw new AppException(ErrorCode.UNAUTHENTICATED);
    }
  }
}
