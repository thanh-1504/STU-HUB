import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { Prisma } from '../../generated/prisma/client';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import { queueSelect } from './moderation.selects';
import type { QueueFilters } from './moderation.types';

/** Read only: SubmissionRepository writes the reviews. */
@Injectable()
export class ModerationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Undecided reviews of PENDING items: trusted people first, then oldest first. A solution
   * whose resource is no longer public waits outside the queue.
   * SQL by hand, because the trusted flag comes from the uploader or from the author, and
   * Prisma cannot sort by one value taken from two relations.
   */
  async listQueue(
    { riskLevel, targetType }: QueueFilters,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const conditions = [
      Prisma.sql`m.decision IS NULL`,
      Prisma.sql`(r.status = 'PENDING' OR (s.status = 'PENDING' AND sr.status = 'APPROVED'))`,
    ];
    if (riskLevel) {
      conditions.push(Prisma.sql`m.ai_risk_level = ${riskLevel}::"RiskLevel"`);
    }
    if (targetType) {
      conditions.push(
        targetType === 'RESOURCE'
          ? Prisma.sql`m.resource_id IS NOT NULL`
          : Prisma.sql`m.solution_id IS NOT NULL`,
      );
    }
    const from = Prisma.sql`
      FROM moderation_reviews m
      LEFT JOIN resources r ON r.id = m.resource_id
      LEFT JOIN solutions s ON s.id = m.solution_id
      LEFT JOIN resources sr ON sr.id = s.resource_id
      LEFT JOIN users u ON u.id = COALESCE(r.uploader_id, s.author_id)
      WHERE ${Prisma.join(conditions, ' AND ')}`;
    const { skip, take } = toSkipTake(page);
    const [ids, [{ total }]] = await Promise.all([
      tx.$queryRaw<{ id: string }[]>`
        SELECT m.id ${from}
        ORDER BY COALESCE(u.is_trusted, false) DESC, m.created_at, m.id
        LIMIT ${take} OFFSET ${skip}`,
      tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
    ]);
    const rows = await tx.moderationReview.findMany({
      where: { id: { in: ids.map(({ id }) => id) } },
      select: queueSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    // One withdrawn in the meantime is left out.
    const ordered = ids.flatMap(({ id }) => byId.get(id) ?? []);
    return [ordered, total] as const;
  }
}
