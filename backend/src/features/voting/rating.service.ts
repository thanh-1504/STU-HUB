import { Injectable } from '@nestjs/common';
import { TransactionService } from '../../core/prisma/transaction.service';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import type { AuthUser } from '../../shared/types/auth-user';
import { PublicResourcesService } from '../resources/public-resources.service';
import { RatingRepository } from './rating.repository';
import type { MyRating, RatingResult } from './voting.types';

/** Stars on documents (exams and labs have voted solutions instead). */
@Injectable()
export class RatingService {
  constructor(
    private readonly repository: RatingRepository,
    private readonly tx: TransactionService,
    private readonly resources: PublicResourcesService,
  ) {}

  /** Gives, changes or (null) withdraws the stars. */
  setRating(
    user: AuthUser,
    resourceId: string,
    stars: number | null,
  ): Promise<RatingResult> {
    return this.tx.run(async (tx) => {
      // The lock comes first, so the summary below counts every rating before this one.
      const resource = await this.resources.lockPublic(tx, resourceId);
      if (resource.type !== 'DOCUMENT') {
        throw new AppException(ErrorCode.INVALID_STATE);
      }
      if (resource.uploaderId === user.id) {
        throw new AppException(ErrorCode.FORBIDDEN);
      }
      if (stars === null) {
        await this.repository.delete(user.id, resourceId, tx);
      } else {
        await this.repository.save(user.id, resourceId, stars, tx);
      }
      // From the rows, never from the old average: that one is rounded.
      const { average, count } = await this.repository.summarize(
        resourceId,
        tx,
      );
      const rating = await this.resources.applyRating(
        tx,
        resourceId,
        average,
        count,
      );
      return { ...rating, myStars: stars };
    });
  }

  async findOwn(user: AuthUser, resourceId: string): Promise<MyRating> {
    await this.resources.getType(resourceId); // NOT_FOUND when hidden
    const row = await this.repository.find(user.id, resourceId);
    return { stars: row?.stars ?? null };
  }
}
