import type { TransactionService } from '../../../core/prisma/transaction.service';
import type { Tx } from '../../../core/prisma/prisma.types';
import { AppException } from '../../../shared/errors/app.exception';
import { ErrorCode } from '../../../shared/errors/error-code';
import type { PublicResourcesService } from '../../resources/public-resources.service';
import type { SolutionsService } from '../../solutions/solutions.service';
import type { VotingRepository } from '../voting.repository';
import { VotingService } from '../voting.service';

const user = { id: 'user-1', role: 'USER' as const };
const tx = {} as Tx;

function setup(oldValue: number | null) {
  const repository = {
    findVote: jest
      .fn()
      .mockResolvedValue(oldValue === null ? null : { value: oldValue }),
    saveVote: jest.fn(),
    deleteVote: jest.fn(),
  };
  const solutions = {
    lockPublic: jest.fn().mockResolvedValue(undefined),
    applyScoreChange: jest.fn().mockResolvedValue(7),
  };
  const service = new VotingService(
    repository as unknown as VotingRepository,
    {
      run: (work: (t: Tx) => unknown) => work(tx),
    } as unknown as TransactionService,
    solutions as unknown as SolutionsService,
    {} as PublicResourcesService,
  );
  return { service, repository, solutions };
}

describe('VotingService.setVote', () => {
  it.each([
    [null, 1, 1],
    [null, -1, -1],
    [1, -1, -2],
    [-1, 1, 2],
    [1, null, -1],
    [-1, null, 1],
  ] as const)('from %s to %s changes the score by %s', async (old, next, d) => {
    const { service, repository, solutions } = setup(old);
    await expect(service.setVote(user, 's-1', next)).resolves.toEqual({
      score: 7,
      myVote: next,
    });
    expect(solutions.applyScoreChange).toHaveBeenCalledWith(tx, 's-1', d);
    expect(repository.saveVote).toHaveBeenCalledTimes(next === null ? 0 : 1);
    expect(repository.deleteVote).toHaveBeenCalledTimes(next === null ? 1 : 0);
  });

  it.each([
    [1, 1],
    [null, null],
  ] as const)('writes nothing when %s is sent again', async (old, next) => {
    const { service, repository, solutions } = setup(old);
    await service.setVote(user, 's-1', next);
    expect(solutions.applyScoreChange).toHaveBeenCalledWith(tx, 's-1', 0);
    expect(repository.saveVote).not.toHaveBeenCalled();
    expect(repository.deleteVote).not.toHaveBeenCalled();
  });

  it('reads no vote when the solution is not public', async () => {
    const { service, repository, solutions } = setup(null);
    solutions.lockPublic.mockRejectedValue(
      new AppException(ErrorCode.NOT_FOUND),
    );
    await expect(service.setVote(user, 's-1', 1)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(repository.findVote).not.toHaveBeenCalled();
  });
});
