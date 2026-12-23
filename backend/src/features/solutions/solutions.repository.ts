import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { SolutionStatus } from '../../generated/prisma/enums';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import {
  EDITABLE_STATUSES,
  WITHDRAWABLE_STATUSES,
} from './solutions.constants';
import {
  moderationSolutionSelect,
  solutionPeopleSelect,
  ownSolutionSelect,
  publicSolutionSelect,
  solutionAccessSelect,
} from './solutions.selects';

/** A solution is public only together with its resource. */
const PUBLIC_ONLY = {
  status: 'APPROVED',
  resource: { status: 'APPROVED' },
} as const;

@Injectable()
export class SolutionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Best score first; ties: community before AI (enum order), then oldest. */
  findPublicPage(resourceId: string, page: PageQuery, tx: Tx = this.prisma) {
    const where = { ...PUBLIC_ONLY, resourceId };
    return Promise.all([
      tx.solution.findMany({
        where,
        select: publicSolutionSelect,
        orderBy: [
          { score: 'desc' },
          { source: 'asc' },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
        ...toSkipTake(page),
      }),
      tx.solution.count({ where }),
    ]);
  }

  findPublicById(id: string, tx: Tx = this.prisma) {
    return tx.solution.findFirst({
      where: { ...PUBLIC_ONLY, id },
      select: publicSolutionSelect,
    });
  }

  async isPublicOn(resourceId: string, id: string, tx: Tx = this.prisma) {
    const where = { ...PUBLIC_ONLY, id, resourceId };
    return (await tx.solution.count({ where })) > 0;
  }

  create(
    data: {
      id: string;
      resourceId: string;
      authorId: string;
      contentMd: string;
    },
    tx: Tx = this.prisma,
  ) {
    return tx.solution.create({ data, select: { id: true } });
  }

  findOwnById(id: string, tx: Tx = this.prisma) {
    return tx.solution.findUnique({ where: { id }, select: ownSolutionSelect });
  }

  listByAuthor(
    authorId: string,
    status: SolutionStatus | undefined,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const where = { authorId, status };
    return Promise.all([
      tx.solution.findMany({
        where,
        select: ownSolutionSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(page),
      }),
      tx.solution.count({ where }),
    ]);
  }

  findAccessState(id: string, tx: Tx = this.prisma) {
    return tx.solution.findUnique({
      where: { id },
      select: solutionAccessSelect,
    });
  }

  /**
   * Back to PENDING, with the new text if there is one. Locks the row until the transaction
   * ends and always changes `updatedAt`, also when only the images change.
   */
  async markEdited(
    id: string,
    authorId: string,
    contentMd: string | undefined,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.solution.updateMany({
      where: {
        id,
        authorId,
        status: { in: EDITABLE_STATUSES },
        resource: { status: 'APPROVED' },
      },
      data: { contentMd, status: 'PENDING' },
    });
    return count === 1;
  }

  /** Hard delete of the author's own unpublished solution. Its reviews cascade. */
  async deleteWithdrawable(id: string, authorId: string, tx: Tx = this.prisma) {
    const { count } = await tx.solution.deleteMany({
      where: { id, authorId, status: { in: WITHDRAWABLE_STATUSES } },
    });
    return count === 1;
  }

  /** APPROVED → REMOVED by its author: no reason to store. */
  async markRemovedByAuthor(
    id: string,
    authorId: string,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.solution.updateMany({
      where: { id, authorId, status: 'APPROVED' },
      data: {
        status: 'REMOVED',
        removedAt: new Date(),
        removedById: authorId,
      },
    });
    return count === 1;
  }

  /** APPROVED → REMOVED by a moderator, with who, when and why. */
  async markRemoved(
    id: string,
    removedById: string,
    reason: string,
    tx: Tx = this.prisma,
  ) {
    const { count } = await tx.solution.updateMany({
      where: { id, status: 'APPROVED' },
      data: {
        status: 'REMOVED',
        removalReason: reason,
        removedAt: new Date(),
        removedById,
      },
    });
    return count === 1;
  }

  findForModeration(id: string, tx: Tx = this.prisma) {
    return tx.solution.findUnique({
      where: { id },
      select: moderationSolutionSelect,
    });
  }

  /**
   * PENDING → APPROVED, only for the version the moderator saw, on a public resource, with
   * every image CLEAN (all checked in the same statement).
   */
  async markApproved(id: string, seenUpdatedAt: Date, tx: Tx = this.prisma) {
    const { count } = await tx.solution.updateMany({
      where: {
        id,
        source: 'COMMUNITY',
        status: 'PENDING',
        updatedAt: seenUpdatedAt,
        resource: { status: 'APPROVED' },
        images: { none: { scanStatus: { not: 'CLEAN' } } },
      },
      data: { status: 'APPROVED' },
    });
    return count === 1;
  }

  /** Whom to tell about a decision. */
  findPeople(id: string, tx: Tx = this.prisma) {
    return tx.solution.findUnique({
      where: { id },
      select: solutionPeopleSelect,
    });
  }

  /** PENDING → REJECTED. */
  async markRejected(id: string, tx: Tx = this.prisma) {
    const { count } = await tx.solution.updateMany({
      where: { id, source: 'COMMUNITY', status: 'PENDING' },
      data: { status: 'REJECTED' },
    });
    return count === 1;
  }

  /** Holds a solution of any status until the transaction ends. False when it is gone. */
  async lock(id: string, tx: Tx) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM solutions WHERE id = ${id}::uuid FOR UPDATE`;
    return rows.length === 1;
  }

  /** Only a new `updatedAt`: what a moderator read before is no longer the latest version. */
  touch(id: string, tx: Tx) {
    return tx.solution.update({
      where: { id },
      data: { updatedAt: new Date() },
      select: { id: true },
    });
  }

  /**
   * Holds a public solution until the transaction ends, so votes on it run one after
   * another. False when it is missing or not public.
   */
  async lockPublic(id: string, tx: Tx) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM solutions s
      JOIN resources r ON r.id = s.resource_id
      WHERE s.id = ${id}::uuid AND s.status = 'APPROVED' AND r.status = 'APPROVED'
      FOR UPDATE OF s`;
    return rows.length === 1;
  }

  /** Adds `delta` (0 only reads) and returns the new score. */
  async addToScore(id: string, delta: number, tx: Tx) {
    if (delta === 0) {
      const row = await tx.solution.findUniqueOrThrow({
        where: { id },
        select: { score: true },
      });
      return row.score;
    }
    const row = await tx.solution.update({
      where: { id },
      data: { score: { increment: delta } },
      select: { score: true },
    });
    return row.score;
  }
}
