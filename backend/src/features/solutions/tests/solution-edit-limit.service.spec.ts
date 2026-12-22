import { ThrottlerStorageService } from '@nestjs/throttler';
import { EDITS_PER_DAY } from '../solutions.constants';
import { SolutionEditLimitService } from '../solution-edit-limit.service';

describe('SolutionEditLimitService', () => {
  // 23:00 in Vietnam.
  const now = Date.parse('2026-12-22T16:00:00.000Z');
  const HOUR = 60 * 60 * 1000;
  let storage: ThrottlerStorageService;
  let limit: SolutionEditLimitService;

  beforeEach(() => {
    storage = new ThrottlerStorageService();
    limit = new SolutionEditLimitService(storage);
  });
  afterEach(() => storage.onApplicationShutdown());

  it('refuses the edit after the last allowed one until midnight in Vietnam', async () => {
    for (let i = 0; i < EDITS_PER_DAY; i++) await limit.take('s-1', now);
    await expect(limit.take('s-1', now)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      details: { retryAfterSec: 3600 },
    });
    await expect(limit.take('s-1', now + HOUR)).resolves.toBeUndefined();
  });

  it('counts each solution on its own', async () => {
    for (let i = 0; i < EDITS_PER_DAY; i++) await limit.take('s-1', now);
    await expect(limit.take('s-2', now)).resolves.toBeUndefined();
  });
});
