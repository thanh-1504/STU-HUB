import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import { type PageQuery, toSkipTake } from '../../shared/utils/pagination';
import {
  commentAccessSelect,
  commentSelect,
  parentSelect,
} from './comments.selects';
import type { CommentPlace } from './comments.types';

@Injectable()
export class CommentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Newest comments first, each with all its replies, oldest first. Deleted ones too. */
  findPage(
    { resourceId, solutionId }: CommentPlace,
    page: PageQuery,
    tx: Tx = this.prisma,
  ) {
    const where = { resourceId, solutionId, parentId: null };
    return Promise.all([
      tx.comment.findMany({
        where,
        select: commentSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(page),
      }),
      tx.comment.count({ where }),
    ]);
  }

  /** The comment to reply to, held until the transaction ends. Null when it is missing. */
  async lockParent(id: string, tx: Tx) {
    await tx.$queryRaw`
      SELECT id FROM comments WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.comment.findUnique({ where: { id }, select: parentSelect });
  }

  create(
    data: CommentPlace & {
      authorId: string;
      parentId: string | null;
      body: string;
    },
    tx: Tx = this.prisma,
  ) {
    return tx.comment.create({ data, select: commentSelect });
  }

  findAccessState(id: string, tx: Tx = this.prisma) {
    return tx.comment.findUnique({
      where: { id },
      select: commentAccessSelect,
    });
  }

  /** The body stays in the row, as evidence for reports. False: it was deleted before. */
  async markDeleted(id: string, tx: Tx = this.prisma) {
    const { count } = await tx.comment.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return count === 1;
  }
}
