import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { Tx } from '../../core/prisma/prisma.types';
import type { VoteValue } from './voting.types';

@Injectable()
export class VotingRepository {
  constructor(private readonly prisma: PrismaService) {}

  findVote(userId: string, solutionId: string, tx: Tx = this.prisma) {
    return tx.solutionVote.findUnique({
      where: { userId_solutionId: { userId, solutionId } },
      select: { value: true },
    });
  }

  saveVote(
    userId: string,
    solutionId: string,
    value: VoteValue,
    tx: Tx = this.prisma,
  ) {
    return tx.solutionVote.upsert({
      where: { userId_solutionId: { userId, solutionId } },
      create: { userId, solutionId, value },
      update: { value },
      select: { value: true },
    });
  }

  deleteVote(userId: string, solutionId: string, tx: Tx = this.prisma) {
    return tx.solutionVote.deleteMany({ where: { userId, solutionId } });
  }

  /** The user's votes on the public solutions of a resource. */
  listOwnForResource(userId: string, resourceId: string, tx: Tx = this.prisma) {
    return tx.solutionVote.findMany({
      where: { userId, solution: { resourceId, status: 'APPROVED' } },
      select: { solutionId: true, value: true },
      orderBy: { solutionId: 'asc' },
    });
  }
}
