import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { Prisma } from '../../generated/prisma/client';
import type { ReportStatus } from '../../generated/prisma/enums';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import { reportSelect, reportStateSelect } from './reports.selects';
import type { NewReport, ReportTarget } from './reports.types';

const TARGET_FIELD = {
  RESOURCE: 'resourceId',
  SOLUTION: 'solutionId',
  COMMENT: 'commentId',
} as const;

@Injectable()
export class ReportsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Throws P2002 when the reporter already has an open report on the item. */
  create({ target, ...data }: NewReport, tx: Tx = this.prisma) {
    return tx.report.create({
      data: { ...data, [TARGET_FIELD[target.type]]: target.id },
      select: { id: true, status: true, createdAt: true },
    });
  }

  /**
   * Open: copyright first, then oldest first. Closed: last decision first. SQL by hand,
   * because Prisma cannot put one enum value first.
   */
  async findPage(status: ReportStatus, page: PageQuery, tx: Tx = this.prisma) {
    const { skip, take } = toSkipTake(page);
    const order =
      status === 'OPEN'
        ? Prisma.sql`(p.reason = 'COPYRIGHT') DESC, p.created_at, p.id`
        : Prisma.sql`p.resolved_at DESC, p.id DESC`;
    const [found, total] = await Promise.all([
      tx.$queryRaw<{ id: string; openCount: number }[]>`
        SELECT p.id, (
          SELECT count(*)::int FROM reports o
          WHERE o.status = 'OPEN' AND (o.resource_id = p.resource_id
            OR o.solution_id = p.solution_id OR o.comment_id = p.comment_id)
        ) AS "openCount"
        FROM reports p
        WHERE p.status = ${status}::"ReportStatus"
        ORDER BY ${order}
        LIMIT ${take} OFFSET ${skip}`,
      tx.report.count({ where: { status } }),
    ]);
    const rows = await tx.report.findMany({
      where: { id: { in: found.map(({ id }) => id) } },
      select: reportSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    // One that went with its item in the meantime is left out.
    const reports = found.flatMap(({ id, openCount }) => {
      const row = byId.get(id);
      return row ? [{ row, openCount }] : [];
    });
    return [reports, total] as const;
  }

  findState(id: string, tx: Tx = this.prisma) {
    return tx.report.findUnique({ where: { id }, select: reportStateSelect });
  }

  /** Holds the open reports on an item, always in the same order: no deadlock. */
  async lockOpen({ type, id }: ReportTarget, tx: Tx): Promise<string[]> {
    const column = {
      RESOURCE: Prisma.sql`resource_id`,
      SOLUTION: Prisma.sql`solution_id`,
      COMMENT: Prisma.sql`comment_id`,
    }[type];
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM reports
      WHERE ${column} = ${id}::uuid AND status = 'OPEN'
      ORDER BY id FOR UPDATE`;
    return rows.map((row) => row.id);
  }

  /** Only reports still OPEN. Returns how many were closed. */
  async close(
    ids: string[],
    data: { status: ReportStatus; resolvedById: string; resolvedAt: Date },
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.report.updateMany({
      where: { id: { in: ids }, status: 'OPEN' },
      data,
    });
    return count;
  }
}
