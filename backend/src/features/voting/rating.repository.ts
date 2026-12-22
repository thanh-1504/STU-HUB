import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';

@Injectable()
export class RatingRepository {
  constructor(private readonly prisma: PrismaService) {}

  find(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.documentRating.findUnique({
      where: { userId_resourceId: { userId, resourceId } },
      select: { stars: true },
    });
  }

  save(
    userId: string,
    resourceId: string,
    stars: number,
    tx: Tx = this.prisma,
  ) {
    return tx.documentRating.upsert({
      where: { userId_resourceId: { userId, resourceId } },
      create: { userId, resourceId, stars },
      update: { stars },
      select: { stars: true },
    });
  }

  delete(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.documentRating.deleteMany({ where: { userId, resourceId } });
  }

  /** The average is 0 without ratings, like the default of the column. */
  async summarize(resourceId: string, tx: Tx = this.prisma) {
    const { _avg, _count } = await tx.documentRating.aggregate({
      where: { resourceId },
      _avg: { stars: true },
      _count: true,
    });
    return { average: _avg.stars ?? 0, count: _count };
  }
}
