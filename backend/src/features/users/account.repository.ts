import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { Prisma } from '../../generated/prisma/client';
import type { UserRole, UserStatus } from '../../generated/prisma/enums';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import { accountSelect } from './account.selects';
import type { AccountChanges, AccountFilters } from './account.types';

@Injectable()
export class AccountRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Newest first. `q`: part of the email or the name, or a whole id. SQL by hand, because
   * Prisma cannot compare names without their accents. `strpos` knows no wildcards.
   */
  async findPage(
    { q, role, status }: AccountFilters,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const conditions = [Prisma.sql`true`];
    if (role) conditions.push(Prisma.sql`u.role = ${role}::"UserRole"`);
    if (status) {
      conditions.push(Prisma.sql`u.status = ${status}::"UserStatus"`);
    }
    if (q) {
      conditions.push(
        z.uuid().safeParse(q).success
          ? Prisma.sql`u.id = ${q}::uuid`
          : Prisma.sql`(strpos(u.email, lower(${q})) > 0 OR strpos(
              lower(immutable_unaccent(u.display_name)),
              lower(immutable_unaccent(${q}))) > 0)`,
      );
    }
    const from = Prisma.sql`
      FROM users u WHERE ${Prisma.join(conditions, ' AND ')}`;
    const { skip, take } = toSkipTake(page);
    const [ids, [{ total }]] = await Promise.all([
      tx.$queryRaw<{ id: string }[]>`
        SELECT u.id ${from}
        ORDER BY u.created_at DESC, u.id DESC
        LIMIT ${take} OFFSET ${skip}`,
      tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
    ]);
    const rows = await tx.user.findMany({
      where: { id: { in: ids.map(({ id }) => id) } },
      select: accountSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return [ids.flatMap(({ id }) => byId.get(id) ?? []), total] as const;
  }

  /** Holds the accounts until the transaction ends, always in the same order: no deadlock. */
  lock(ids: string[], tx: Tx) {
    return tx.$queryRaw<
      {
        id: string;
        role: UserRole;
        status: UserStatus;
        emailVerifiedAt: Date | null;
      }[]
    >`
      SELECT id, role, status, email_verified_at AS "emailVerifiedAt" FROM users
      WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      ORDER BY id FOR NO KEY UPDATE`;
  }

  update(id: string, { role, status, isTrusted }: AccountChanges, tx: Tx) {
    return tx.user.update({
      where: { id },
      data: { role, status, isTrusted },
      select: accountSelect,
    });
  }
}
