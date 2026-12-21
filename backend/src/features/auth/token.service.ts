import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Tx } from '../../core/prisma/prisma.types';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { REFRESH_REUSE_GRACE_MS, REFRESH_TOKEN_TTL_MS } from './auth.constants';
import type { RotatedSession, RotateOutcome } from './auth.types';
import { HashingService } from './hashing.service';
import { RefreshTokenRepository } from './refresh-token.repository';

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly hashing: HashingService,
    private readonly repository: RefreshTokenRepository,
    private readonly tx: TransactionService,
  ) {}

  signAccessToken(user: AuthUser): string {
    return this.jwt.sign({ sub: user.id, role: user.role });
  }

  issueRefreshToken(
    tx: Tx,
    userId: string,
    userAgent: string | null,
    now = new Date(),
  ) {
    return this.createInFamily(tx, userId, randomUUID(), userAgent, now);
  }

  async rotate(
    token: string,
    userAgent: string | null,
    now = new Date(),
  ): Promise<RotatedSession> {
    const tokenHash = this.hashing.hashRefreshToken(token);
    const outcome = await this.tx.run(async (tx): Promise<RotateOutcome> => {
      const found = await this.repository.findByHash(tokenHash, tx);
      if (!found) return { ok: false, reused: false };
      await this.repository.lockFamily(tx, found.familyId);
      const row = await this.repository.findByHash(tokenHash, tx);
      if (!row) return { ok: false, reused: false };
      const inGrace =
        row.revokedAt !== null &&
        now.getTime() - row.revokedAt.getTime() <= REFRESH_REUSE_GRACE_MS &&
        (await this.repository.hasActiveInFamily(tx, row.familyId, now));

      if (row.revokedAt !== null && !inGrace) {
        await this.repository.revokeFamily(row.familyId, now, tx);
        return { ok: false, reused: true };
      }
      if (row.expiresAt <= now) return { ok: false, reused: false };

      await this.repository.revokeFamily(row.familyId, now, tx);
      const refreshToken = await this.createInFamily(
        tx,
        row.userId,
        row.familyId,
        userAgent,
        now,
      );
      return {
        ok: true,
        session: { userId: row.userId, familyId: row.familyId, refreshToken },
      };
    });

    if (!outcome.ok) {
      if (outcome.reused)
        this.logger.warn('refresh token reused: family revoked');
      throw new AppException(ErrorCode.REFRESH_TOKEN_INVALID);
    }
    return outcome.session;
  }

  async revokeByToken(token: string, now = new Date()): Promise<void> {
    const row = await this.repository.findByHash(
      this.hashing.hashRefreshToken(token),
    );
    if (row) await this.repository.revokeFamily(row.familyId, now);
  }

  revokeFamily(familyId: string, now = new Date()) {
    return this.repository.revokeFamily(familyId, now);
  }

  revokeAllOfUser(userId: string, tx?: Tx, now = new Date()) {
    return this.repository.revokeAllOfUser(userId, now, tx);
  }

  private async createInFamily(
    tx: Tx,
    userId: string,
    familyId: string,
    userAgent: string | null,
    now: Date,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.repository.create(tx, {
      userId,
      familyId,
      tokenHash: this.hashing.hashRefreshToken(token),
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      userAgent: userAgent?.slice(0, 255) ?? null,
    });
    return token;
  }
}
