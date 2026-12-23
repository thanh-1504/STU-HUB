import type { TransactionService } from '../../../core/prisma/transaction.service';
import type { AuthUser } from '../../../shared/types/auth-user';
import type { SubmissionService } from '../../moderation/submission.service';
import type { PublicResourcesService } from '../../resources/public-resources.service';
import type { UploadService } from '../../upload/upload.service';
import type { SolutionEditLimitService } from '../solution-edit-limit.service';
import type { SolutionImageLinksService } from '../solution-image-links.service';
import type { SolutionImagesRepository } from '../solution-images.repository';
import type { SolutionNotifierService } from '../solution-notifier.service';
import type { SolutionScanService } from '../solution-scan.service';
import type { SolutionsRepository } from '../solutions.repository';
import { SolutionsService } from '../solutions.service';

describe('SolutionsService: image copies after a failed transaction', () => {
  const user: AuthUser = { id: 'u-1', role: 'USER' };
  const dto = { contentMd: 'x', images: [{ uploadId: 'up-1' }] };
  const run = jest.fn();
  const createRow = jest.fn();
  const upload = {
    acceptSolutionImages: jest.fn().mockResolvedValue([{ r2Key: 'copy-1' }]),
    discard: jest.fn(),
    removeStaging: jest.fn(),
  };
  const queue = jest.fn();

  const service = new SolutionsService(
    {
      create: createRow,
      findOwnById: jest.fn().mockResolvedValue({ images: [] }),
    } as unknown as SolutionsRepository,
    { run } as unknown as TransactionService,
    {
      getType: jest.fn().mockResolvedValue('EXAM'),
    } as unknown as PublicResourcesService,
    {
      createPendingForSolution: jest.fn(),
    } as unknown as SubmissionService,
    {} as SolutionEditLimitService,
    upload as unknown as UploadService,
    { replace: jest.fn() } as unknown as SolutionImagesRepository,
    {} as SolutionImageLinksService,
    { queue } as unknown as SolutionScanService,
    {} as SolutionNotifierService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    createRow.mockResolvedValue({ id: 's-1' });
  });

  it('deletes the copies when a query fails: nothing was saved', async () => {
    run.mockImplementation((work: (tx: object) => Promise<unknown>) =>
      work({}),
    );
    createRow.mockRejectedValue(new Error('query failed'));
    await expect(service.create(user, 'r-1', dto)).rejects.toThrow(
      'query failed',
    );
    expect(upload.discard).toHaveBeenCalledWith(['copy-1'], expect.any(String));
    expect(upload.removeStaging).not.toHaveBeenCalled();
  });

  it('keeps the copies when only the commit fails: it may have been saved', async () => {
    run.mockImplementation(async (work: (tx: object) => Promise<unknown>) => {
      await work({});
      throw new Error('connection lost');
    });
    await expect(service.create(user, 'r-1', dto)).rejects.toThrow(
      'connection lost',
    );
    expect(upload.discard).not.toHaveBeenCalled();
    expect(upload.removeStaging).not.toHaveBeenCalled();
  });
});
