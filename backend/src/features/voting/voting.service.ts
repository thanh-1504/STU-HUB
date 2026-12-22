import { Injectable } from '@nestjs/common';
import { TransactionService } from '../../core/prisma/transaction.service';
import type { AuthUser } from '../../shared/types/auth-user';
import { PublicResourcesService } from '../resources/public-resources.service';
import { SolutionsService } from '../solutions/solutions.service';
import { VotingRepository } from './voting.repository';
import type { MyVote, VoteResult, VoteValue } from './voting.types';

@Injectable()
export class VotingService {
  constructor(
    private readonly repository: VotingRepository,
    private readonly tx: TransactionService,
    private readonly solutions: SolutionsService,
    private readonly resources: PublicResourcesService,
  ) {}

  /** Casts, changes or (null) withdraws the vote. Sending the same vote again changes nothing. */
  setVote(
    user: AuthUser,
    solutionId: string,
    value: VoteValue | null,
  ): Promise<VoteResult> {
    return this.tx.run(async (tx) => {
      // The lock comes first: the old vote read below cannot change before the score does.
      await this.solutions.lockPublic(tx, solutionId);
      const old = await this.repository.findVote(user.id, solutionId, tx);
      const delta = (value ?? 0) - (old?.value ?? 0);
      if (delta !== 0) {
        if (value === null) {
          await this.repository.deleteVote(user.id, solutionId, tx);
        } else {
          await this.repository.saveVote(user.id, solutionId, value, tx);
        }
      }
      const score = await this.solutions.applyScoreChange(
        tx,
        solutionId,
        delta,
      );
      return { score, myVote: value };
    });
  }

  async listOwn(user: AuthUser, resourceId: string): Promise<MyVote[]> {
    await this.resources.getType(resourceId); // NOT_FOUND when hidden
    const rows = await this.repository.listOwnForResource(user.id, resourceId);
    return rows.map(({ solutionId, value }) => ({ solutionId, value }));
  }
}
