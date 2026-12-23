import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';

/** Hidden resources keep their row, but no list or count here shows them. */
const publicOf = (userId: string) => ({
  userId,
  resource: { status: 'APPROVED' as const },
});
const NEWEST_FIRST = [
  { createdAt: 'desc' as const },
  { resourceId: 'desc' as const },
];

@Injectable()
export class SavedRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Saves of one user run one after another until the transaction ends. */
  async lockUser(tx: Tx, userId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`saved:${userId}`}, 0))`;
  }

  async exists(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return (
      (await tx.savedResource.count({ where: { userId, resourceId } })) > 0
    );
  }

  countPublic(userId: string, tx: Tx = this.prisma) {
    return tx.savedResource.count({ where: publicOf(userId) });
  }

  create(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.savedResource.create({
      data: { userId, resourceId },
      select: { resourceId: true },
    });
  }

  delete(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.savedResource.deleteMany({ where: { userId, resourceId } });
  }

  findPublicPage(userId: string, page: PageQuery, tx: Tx = this.prisma) {
    return Promise.all([
      tx.savedResource.findMany({
        where: publicOf(userId),
        orderBy: NEWEST_FIRST,
        select: { resourceId: true, createdAt: true },
        ...toSkipTake(page),
      }),
      this.countPublic(userId, tx),
    ]);
  }

  async findPublicIds(userId: string, tx: Tx = this.prisma) {
    const rows = await tx.savedResource.findMany({
      where: publicOf(userId),
      orderBy: NEWEST_FIRST,
      select: { resourceId: true },
    });
    return rows.map((row) => row.resourceId);
  }
}
