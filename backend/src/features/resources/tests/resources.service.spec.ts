import type { JobsService } from '../../../core/jobs/jobs.service';
import type { StorageService } from '../../../core/storage/storage.service';
import type { TransactionService } from '../../../core/prisma/transaction.service';
import type { Tx } from '../../../core/prisma/prisma.types';
import { Prisma } from '../../../generated/prisma/client';
import { AppException } from '../../../shared/errors/app.exception';
import { ErrorCode } from '../../../shared/errors/error-code';
import type { CatalogService } from '../../catalog/catalog.service';
import type { SubmissionService } from '../../moderation/submission.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import type { UploadService } from '../../upload/upload.service';
import type { AcceptedFile } from '../../upload/upload.types';
import type { CreateResourceDto } from '../dto/create-resource.dto';
import type { ResourcesRepository } from '../resources.repository';
import { ResourcesService } from '../resources.service';

const user = { id: 'user-1', role: 'USER' as const };
const tx = {} as Tx;

const accepted = (sha256: string): AcceptedFile => ({
  r2Key: `resources/r/${sha256}.pdf`,
  originalName: `${sha256}.pdf`,
  mimeType: 'application/pdf',
  fileKind: 'PDF',
  sizeBytes: 100,
  sha256,
});

const dto = {
  type: 'EXAM',
  subjectId: 'subject-1',
  title: 'Đề thi',
  academicYear: 2024,
  files: [{ uploadId: 'upload-1', originalName: 'a.pdf' }],
} as CreateResourceDto;

const ownRow = {
  id: 'r-1',
  type: 'EXAM',
  title: 'Đề thi',
  description: null,
  academicYear: 2024,
  semester: null,
  examTerm: null,
  status: 'PENDING',
  removalReason: null,
  createdAt: new Date('2026-12-22T00:00:00.000Z'),
  subject: { id: 'subject-1', code: 'S', name: 'Môn' },
  lecturer: null,
  files: [],
  reviews: [],
};

function setup(files: AcceptedFile[] = [accepted('aaa')]) {
  const repository = {
    findFilesByDedupeKeys: jest.fn().mockResolvedValue([]),
    createWithFiles: jest.fn().mockResolvedValue({ id: 'r-1' }),
    findOwnById: jest.fn().mockResolvedValue(ownRow),
    findAccessState: jest.fn(),
    updatePending: jest.fn().mockResolvedValue(true),
    findFileKeys: jest.fn().mockResolvedValue([{ r2Key: 'k1' }]),
    deleteWithdrawable: jest.fn().mockResolvedValue(true),
    findFileForLink: jest.fn(),
    countDownload: jest.fn().mockResolvedValue(1),
  };
  const transactions = {
    run: jest.fn((work: (t: Tx) => Promise<unknown>) => work(tx)),
  };
  const catalog = {
    findSubjectFaculty: jest.fn().mockResolvedValue('faculty-1'),
    findLecturerFaculty: jest.fn().mockResolvedValue('faculty-1'),
  };
  const upload = {
    acceptFiles: jest.fn().mockResolvedValue(files),
    discard: jest.fn(),
    removeStaging: jest.fn(),
  };
  const submission = { createPendingForResource: jest.fn() };
  const jobs = { send: jest.fn().mockResolvedValue(undefined) };
  const storage = { createDownloadUrl: jest.fn() };
  const service = new ResourcesService(
    repository as unknown as ResourcesRepository,
    transactions as unknown as TransactionService,
    catalog as unknown as CatalogService,
    upload as unknown as UploadService,
    submission as unknown as SubmissionService,
    jobs as unknown as JobsService,
    storage as unknown as StorageService,
    {} as NotificationsService,
  );
  return {
    service,
    repository,
    transactions,
    catalog,
    upload,
    submission,
    jobs,
    storage,
  };
}

async function codeOf(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppException);
  return error as AppException;
}

describe('ResourcesService.create', () => {
  it('saves the resource and opens its review in one transaction, then clears staging', async () => {
    const { service, repository, submission, upload } = setup();

    await service.create(user, dto);

    const [resource, files, usedTx] = repository.createWithFiles.mock
      .calls[0] as [{ id: string; uploaderId: string }, unknown[], Tx];
    expect(resource.uploaderId).toBe('user-1');
    expect(usedTx).toBe(tx);
    expect(files).toEqual([
      expect.objectContaining({ dedupeKey: 'aaa', sizeBytes: 100n }),
    ]);
    expect(submission.createPendingForResource).toHaveBeenCalledWith(
      tx,
      resource.id,
    );
    // The response is read before the commit, so nothing can fail after it.
    expect(repository.findOwnById.mock.calls).toEqual([[resource.id, tx]]);
    expect(upload.removeStaging).toHaveBeenCalledWith('user-1', ['upload-1']);
    expect(upload.discard).not.toHaveBeenCalled();
  });

  it('queues the scan after the commit, and still succeeds when queuing fails', async () => {
    const { service, transactions, jobs } = setup();
    jobs.send.mockRejectedValue(new Error('no queue'));

    await expect(service.create(user, dto)).resolves.toMatchObject({
      id: 'r-1',
    });

    const [name, data, options] = jobs.send.mock.calls[0] as [
      string,
      { resourceId: string },
      object,
    ];
    expect(name).toBe('process-resource');
    expect(options).toEqual({ singletonKey: data.resourceId });
    expect(transactions.run.mock.invocationCallOrder[0]).toBeLessThan(
      jobs.send.mock.invocationCallOrder[0],
    );
  });

  it('checks the catalog before touching any file', async () => {
    const { service, catalog, upload } = setup();
    catalog.findSubjectFaculty.mockResolvedValue(null);
    expect((await codeOf(service.create(user, dto))).details).toEqual([
      { field: 'subjectId', issue: 'not_found' },
    ]);

    catalog.findSubjectFaculty.mockResolvedValue('faculty-1');
    catalog.findLecturerFaculty.mockResolvedValue('faculty-2');
    const error = await codeOf(
      service.create(user, { ...dto, lecturerId: 'lecturer-1' }),
    );
    expect(error.details).toEqual([
      { field: 'lecturerId', issue: 'wrong_faculty' },
    ]);
    const term = await codeOf(
      service.create(user, { ...dto, type: 'DOCUMENT', examTerm: 'FINAL' }),
    );
    expect(term.details).toEqual([{ field: 'examTerm', issue: 'not_allowed' }]);
    expect(upload.acceptFiles).not.toHaveBeenCalled();
  });

  it.each([
    ['PENDING', 'CLEAN', ErrorCode.DUPLICATE_FILE, undefined],
    ['APPROVED', 'CLEAN', ErrorCode.DUPLICATE_FILE, { resourceId: 'old' }],
    ['REMOVED', 'CLEAN', ErrorCode.FILE_BLOCKED, undefined],
    ['REJECTED', 'INFECTED', ErrorCode.FILE_BLOCKED, undefined],
  ])(
    'a file already in a %s resource (%s) → %s',
    async (status, scanStatus, code, details) => {
      const { service, repository, upload } = setup();
      repository.findFilesByDedupeKeys.mockResolvedValue([
        { dedupeKey: 'aaa', scanStatus, resource: { id: 'old', status } },
      ]);

      const error = await codeOf(service.create(user, dto));

      expect(error.code).toBe(code);
      expect(error.details).toEqual(details);
      expect(repository.createWithFiles).not.toHaveBeenCalled();
      expect(upload.discard).toHaveBeenCalledWith(
        ['resources/r/aaa.pdf'],
        expect.any(String),
      );
    },
  );

  it('refuses the same file twice in one submission', async () => {
    const { service, upload } = setup([accepted('aaa'), accepted('aaa')]);
    expect((await codeOf(service.create(user, dto))).code).toBe(
      ErrorCode.DUPLICATE_FILE,
    );
    expect(upload.discard).toHaveBeenCalled();
  });

  it('turns a race on the unique hash into DUPLICATE_FILE and deletes the copies', async () => {
    const { service, repository, upload } = setup();
    repository.createWithFiles.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    expect((await codeOf(service.create(user, dto))).code).toBe(
      ErrorCode.DUPLICATE_FILE,
    );
    expect(upload.discard).toHaveBeenCalledWith(
      ['resources/r/aaa.pdf'],
      expect.any(String),
    );
    expect(upload.removeStaging).not.toHaveBeenCalled();
  });

  it('rolls back, deletes the copies and keeps staging when the response cannot be read', async () => {
    const { service, repository, upload } = setup();
    const failure = new Error('read failed');
    repository.findOwnById.mockRejectedValue(failure);

    await expect(service.create(user, dto)).rejects.toBe(failure);
    expect(upload.discard).toHaveBeenCalledTimes(1);
    expect(upload.removeStaging).not.toHaveBeenCalled();
  });

  describe('when the commit fails', () => {
    const lost = new Error('connection lost');

    function setupLostCommit() {
      const mocks = setup();
      mocks.transactions.run.mockImplementation(async (work) => {
        await work(tx);
        throw lost;
      });
      return mocks;
    }

    it('reports success when the resource was saved after all', async () => {
      const { service, upload, jobs } = setupLostCommit();
      await expect(service.create(user, dto)).resolves.toMatchObject({
        id: 'r-1',
      });
      expect(upload.discard).not.toHaveBeenCalled();
      expect(upload.removeStaging).toHaveBeenCalledWith('user-1', ['upload-1']);
      expect(jobs.send).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['is not found', () => Promise.resolve(null)],
      ['cannot be looked up', () => Promise.reject(new Error('no database'))],
    ])('keeps every file when the resource %s', async (_, lookUp) => {
      const { service, repository, upload } = setupLostCommit();
      repository.findOwnById
        .mockResolvedValueOnce(ownRow)
        .mockImplementationOnce(lookUp);
      await expect(service.create(user, dto)).rejects.toBe(lost);
      expect(upload.discard).not.toHaveBeenCalled();
      expect(upload.removeStaging).not.toHaveBeenCalled();
    });
  });
});

describe('ResourcesService ownership', () => {
  const state = (uploaderId: string, status: string) => ({
    uploaderId,
    status,
    type: 'EXAM',
    subjectId: 'subject-1',
    examTerm: null,
    lecturerId: null,
  });

  it.each([
    ['missing', null, ErrorCode.NOT_FOUND],
    ["someone else's pending", state('other', 'PENDING'), ErrorCode.NOT_FOUND],
    [
      "someone else's approved",
      state('other', 'APPROVED'),
      ErrorCode.FORBIDDEN,
    ],
    ['own approved', state('user-1', 'APPROVED'), ErrorCode.INVALID_STATE],
  ])('refuses to edit a %s resource', async (_, found, code) => {
    const { service, repository } = setup();
    repository.findAccessState.mockResolvedValue(found);
    expect(
      (await codeOf(service.update(user, 'r-1', { title: 'X' }))).code,
    ).toBe(code);
    expect(repository.updatePending).not.toHaveBeenCalled();
  });

  it('reports INVALID_STATE when a moderator decided during the edit', async () => {
    const { service, repository } = setup();
    repository.findAccessState.mockResolvedValue(state('user-1', 'PENDING'));
    repository.updatePending.mockResolvedValue(false);
    expect(
      (await codeOf(service.update(user, 'r-1', { title: 'X' }))).code,
    ).toBe(ErrorCode.INVALID_STATE);
  });

  it('checks the kept lecturer against a new subject', async () => {
    const { service, repository, catalog } = setup();
    repository.findAccessState.mockResolvedValue({
      ...state('user-1', 'PENDING'),
      lecturerId: 'lecturer-1',
    });
    catalog.findLecturerFaculty.mockResolvedValue('faculty-2');
    const error = await codeOf(
      service.update(user, 'r-1', { subjectId: 'subject-2' }),
    );
    expect(error.details).toEqual([
      { field: 'lecturerId', issue: 'wrong_faculty' },
    ]);
    // Clearing the lecturer in the same request is fine.
    await service.update(user, 'r-1', {
      subjectId: 'subject-2',
      lecturerId: null,
    });
  });

  it('does not let an old faculty mismatch block edits of other fields', async () => {
    const { service, repository, catalog } = setup();
    repository.findAccessState.mockResolvedValue({
      ...state('user-1', 'PENDING'),
      lecturerId: 'lecturer-1',
    });
    catalog.findLecturerFaculty.mockResolvedValue('faculty-2');

    await service.update(user, 'r-1', { title: 'X' });
    // A form may send the unchanged fields too.
    await service.update(user, 'r-1', {
      title: 'X',
      subjectId: 'subject-1',
      lecturerId: 'lecturer-1',
    });
    expect(repository.updatePending).toHaveBeenCalledTimes(2);
    expect(
      (
        await codeOf(
          service
            .update(user, 'r-1', { examTerm: 'FINAL' })
            .then(() =>
              service.update(user, 'r-1', { lecturerId: 'lecturer-2' }),
            ),
        )
      ).details,
    ).toEqual([{ field: 'lecturerId', issue: 'wrong_faculty' }]);
  });

  it('withdraws, then deletes the files from storage', async () => {
    const { service, repository, upload } = setup();
    repository.findAccessState.mockResolvedValue(state('user-1', 'REJECTED'));
    await expect(service.withdraw(user, 'r-1')).resolves.toBeNull();
    expect(upload.discard).toHaveBeenCalledWith(
      ['k1'],
      'withdrawn resourceId=r-1',
    );

    repository.deleteWithdrawable.mockResolvedValue(false);
    upload.discard.mockClear();
    expect((await codeOf(service.withdraw(user, 'r-1'))).code).toBe(
      ErrorCode.INVALID_STATE,
    );
    expect(upload.discard).not.toHaveBeenCalled();
  });
});

describe('ResourcesService.download', () => {
  const file = {
    r2Key: 'k1',
    originalName: 'a.pdf',
    mimeType: 'application/pdf',
    fileKind: 'PDF',
    scanStatus: 'CLEAN',
    resource: { status: 'APPROVED', uploaderId: 'user-2' },
  };

  it('still gives the link when the count fails', async () => {
    const { service, repository, storage } = setup();
    repository.findFileForLink.mockResolvedValue(file);
    storage.createDownloadUrl.mockResolvedValue('https://r2/a');
    repository.countDownload.mockRejectedValue(new Error('database'));
    await expect(service.download(user, 'r-1', 'f-1')).resolves.toMatchObject({
      url: 'https://r2/a',
    });
    expect(repository.countDownload).toHaveBeenCalledWith('user-1', 'r-1');
  });

  it('counts nothing when the file is refused', async () => {
    const { service, repository } = setup();
    repository.findFileForLink.mockResolvedValue({
      ...file,
      scanStatus: 'PENDING',
    });
    const error = await codeOf(service.download(user, 'r-1', 'f-1'));
    expect(error.code).toBe(ErrorCode.SCAN_NOT_CLEAN);
    expect(repository.countDownload).not.toHaveBeenCalled();
  });
});
