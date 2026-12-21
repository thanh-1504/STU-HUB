import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { OtpPurpose } from '../../generated/prisma/enums';

@Injectable()
export class OtpRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockEmail(tx: Tx, email: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`account:${email}`}, 0))`;
  }

  async findSentToEmailSince(email: string, since: Date, tx: Tx = this.prisma) {
    const rows = await tx.otpCode.findMany({
      where: { email, createdAt: { gte: since } },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => row.createdAt);
  }

  async findOldestSentFromIpSince(
    ipAddress: string,
    since: Date,
    tx: Tx = this.prisma,
  ) {
    const [count, oldest] = await Promise.all([
      tx.otpCode.count({ where: { ipAddress, createdAt: { gte: since } } }),
      tx.otpCode.findFirst({
        where: { ipAddress, createdAt: { gte: since } },
        select: { createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return { count, oldest: oldest?.createdAt };
  }
  async expireActive(tx: Tx, email: string, purpose: OtpPurpose, now: Date) {
    await tx.otpCode.updateMany({
      where: { email, purpose, consumedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
  }

  async create(
    tx: Tx,
    data: {
      email: string;
      purpose: OtpPurpose;
      codeHash: string;
      expiresAt: Date;
      ipAddress: string;
    },
  ) {
    await tx.otpCode.create({ data, select: { id: true } });
  }

  findActive(
    email: string,
    purpose: OtpPurpose,
    now: Date,
    tx: Tx = this.prisma,
  ) {
    return tx.otpCode.findFirst({
      where: { email, purpose, consumedAt: null, expiresAt: { gt: now } },
      select: { id: true, codeHash: true, attempts: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Takes one attempt before the code is compared, in a single statement, so parallel
   * requests cannot all compare against the same count. Null when no attempt is left.
   */
  async reserveAttempt(
    id: string,
    maxAttempts: number,
    now: Date,
    tx: Tx = this.prisma,
  ) {
    const rows = await tx.$queryRaw<{ attempts: number; code_hash: string }[]>`
      UPDATE otp_codes SET attempts = attempts + 1, updated_at = now()
      WHERE id = ${id}::uuid AND consumed_at IS NULL
        AND expires_at > ${now} AND attempts < ${maxAttempts}
      RETURNING attempts, code_hash`;
    const row = rows[0];
    return row ? { attempts: row.attempts, codeHash: row.code_hash } : null;
  }

  /** Every check takes an attempt, the right one included, so the limit is inclusive. */
  async consume(tx: Tx, id: string, maxAttempts: number, now: Date) {
    const { count } = await tx.otpCode.updateMany({
      where: {
        id,
        consumedAt: null,
        attempts: { lte: maxAttempts },
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });
    return count === 1;
  }
}
