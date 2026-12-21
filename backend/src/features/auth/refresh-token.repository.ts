import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';

@Injectable()
export class RefreshTokenRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockFamily(tx: Tx, familyId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`refresh:${familyId}`}, 0))`;
  }

  findByHash(tokenHash: string, tx: Tx = this.prisma) {
    return tx.refreshToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        familyId: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
  }

  create(
    tx: Tx,
    data: {
      userId: string;
      tokenHash: string;
      familyId: string;
      expiresAt: Date;
      userAgent: string | null;
    },
  ) {
    return tx.refreshToken.create({ data, select: { id: true } });
  }

  async hasActiveInFamily(tx: Tx, familyId: string, now: Date) {
    const count = await tx.refreshToken.count({
      where: { familyId, revokedAt: null, expiresAt: { gt: now } },
    });
    return count > 0;
  }

  async revokeFamily(familyId: string, now: Date, tx: Tx = this.prisma) {
    await tx.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async revokeAllOfUser(userId: string, now: Date, tx: Tx = this.prisma) {
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
