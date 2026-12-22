import { Injectable } from '@nestjs/common';
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler';
import { AppException } from '../../shared/errors/app.exception';
import { ErrorCode } from '../../shared/errors/error-code';
import { startOfVietnamDay } from '../../shared/utils/vietnam-day';
import { EDITS_PER_DAY } from './solutions.constants';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 10 edits per solution per day in Vietnam. Counted in the throttler's storage (memory of
 * this process today), so both move together when there is more than one process.
 */
@Injectable()
export class SolutionEditLimitService {
  constructor(
    @InjectThrottlerStorage() private readonly storage: ThrottlerStorage,
  ) {}

  /** Counts one edit. Call it after the ownership check, so nobody else uses it up. */
  async take(solutionId: string, now = Date.now()): Promise<void> {
    const day = startOfVietnamDay(new Date(now)).getTime();
    const { isBlocked } = await this.storage.increment(
      `solution-edit:${solutionId}:${day}`,
      DAY_MS,
      EDITS_PER_DAY,
      0, // no extra blocking time: the key changes at midnight
      'solution-edit',
    );
    if (isBlocked) {
      throw new AppException(ErrorCode.RATE_LIMITED, {
        retryAfterSec: Math.max(1, Math.ceil((day + DAY_MS - now) / 1000)),
      });
    }
  }
}
