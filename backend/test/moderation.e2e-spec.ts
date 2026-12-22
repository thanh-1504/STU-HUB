import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { ClamavService } from '../src/core/antivirus/clamav.service';
import { JobsService } from '../src/core/jobs/jobs.service';
import { PG_SESSION_OPTIONS } from '../src/core/prisma/prisma.constants';
import { StorageService } from '../src/core/storage/storage.service';
import { PrismaClient } from '../src/generated/prisma/client';
import type {
  FileKind,
  ResourceStatus,
  ScanStatus,
  UserRole,
} from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeScanner } from './fake-scanner';
import { FakeStorage } from './fake-storage';
import { testFiles } from './test-files';

const PASSWORD = 'matkhau1!';
const HOUR = 60 * 60 * 1000;
const VIRUS_REASON = 'File có mã độc hoặc không quét được';

interface Account {
  id: string;
  token: string;
}
interface Detail {
  id: string;
  status: string;
  updatedAt: string;
  approvedAt: string | null;
  uploader: { id: string };
  files: { id: string; scanStatus: string; mimeType: string }[];
  reviews: {
    decision: string | null;
    reason: string | null;
    reviewer: { id: string } | null;
  }[];
  removal: { reason: string; removedBy: { id: string } | null } | null;
}
interface QueueItem {
  reviewId: string;
  resource: { id: string; scanStatus: string; fileCount: number };
}
interface SeedFile {
  body?: Buffer;
  scan?: ScanStatus;
  kind?: FileKind;
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Virus scan and moderation (e2e)', () => {
  let app: NestExpressApplication;
  const storage = new FakeStorage();
  const scanner = new FakeScanner();
  const jobs = new FakeJobs();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      options: PG_SESSION_OPTIONS,
    }),
  });
  const key = randomUUID().slice(0, 8);
  const emails: string[] = [];
  let facultyId: string;
  let subjectId: string;
  let student: Account;
  let moderator: Account;
  let otherModerator: Account;
  let admin: Account;

  const http = () => request(app.getHttpServer());
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const errorOf = (code: string) => ({ success: false, error: { code } });
  const get = (path: string, account: Account) =>
    http().get(`/api/v1${path}`).auth(account.token, { type: 'bearer' });
  const post = (path: string, account: Account, body?: object) =>
    http()
      .post(`/api/v1${path}`)
      .auth(account.token, { type: 'bearer' })
      .send(body);
  const expectStatus = (res: request.Response, status: number) => {
    expect(res.status).toBe(status);
    return res;
  };
  const scan = (resourceId: string) =>
    jobs.run('process-resource', { resourceId });

  async function newAccount(
    role: UserRole = 'USER',
    isTrusted = false,
  ): Promise<Account> {
    const email = `e2e-${randomUUID()}@example.com`;
    emails.push(email);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash(PASSWORD, 4),
        displayName: `${role} ${key}`,
        role,
        isTrusted,
        emailVerifiedAt: new Date(),
      },
    });
    const res = await http()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      id: user.id,
      token: dataOf<{ accessToken: string }>(res).accessToken,
    };
  }

  /** A resource with an open review, as POST /resources leaves it. */
  async function seed(
    files: SeedFile[] = [{}],
    options: {
      uploader?: Account;
      status?: ResourceStatus;
      createdAt?: Date;
    } = {},
  ) {
    const id = randomUUID();
    const createdAt = options.createdAt ?? new Date();
    const rows = files.map((file, i) => {
      const r2Key = `resources/${id}/${i}.bin`;
      storage.objects.set(r2Key, file.body ?? testFiles.pdf());
      const sha256 = randomUUID().replaceAll('-', '').repeat(2);
      return {
        r2Key,
        originalName: `đề ${i}.pdf`,
        mimeType: 'application/pdf',
        fileKind: file.kind ?? ('PDF' as const),
        sizeBytes: 100n,
        sha256,
        dedupeKey: sha256,
        scanStatus: file.scan ?? ('CLEAN' as const),
        createdAt,
      };
    });
    await prisma.resource.create({
      data: {
        id,
        type: 'EXAM',
        subjectId,
        uploaderId: (options.uploader ?? student).id,
        title: 'Đề cuối kỳ',
        academicYear: 2024,
        status: options.status ?? 'PENDING',
        createdAt,
        files: { create: rows },
        reviews: { create: { createdAt } },
      },
    });
    return id;
  }

  /** Approves the version that is in the database now, as after opening the detail. */
  async function approve(id: string, account: Account) {
    const row = await prisma.resource.findUnique({ where: { id } });
    return post(`/mod/resources/${id}/approve`, account, {
      updatedAt: (row?.updatedAt ?? new Date()).toISOString(),
    });
  }

  const virus = () => Buffer.from(`${FakeScanner.MARK} ${randomUUID()}`);
  const rowOf = (id: string) =>
    prisma.resource.findUniqueOrThrow({
      where: { id },
      include: { files: { orderBy: { r2Key: 'asc' } }, reviews: true },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(storage)
      .overrideProvider(ClamavService)
      .useValue(scanner)
      .overrideProvider(JobsService)
      .useValue(jobs)
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();

    const faculty = await prisma.faculty.create({
      data: { code: `MA-${key}`, name: 'Test MA', slug: `ma-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: {
        facultyId,
        code: `M1-${key}`.toUpperCase(),
        name: 'Môn M1',
        slug: 'mon-m1',
        kind: 'BOTH',
      },
    });
    subjectId = subject.id;
    [student, moderator, otherModerator, admin] = await Promise.all([
      newAccount(),
      newAccount('MODERATOR'),
      newAccount('MODERATOR'),
      newAccount('ADMIN'),
    ]);
  });

  afterEach(() => {
    scanner.down = false;
    scanner.isConfigured = true;
    scanner.beforeAnswer = undefined;
  });

  afterAll(async () => {
    await app.close();
    await prisma.resource.deleteMany({ where: { subjectId } });
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('virus scan', () => {
    /** Through the real endpoints, so the queued job is the one POST /resources sends. */
    async function submit(body: Buffer) {
      const links = await post('/uploads', student, {
        purpose: 'RESOURCE',
        files: [
          {
            name: 'de.pdf',
            mimeType: 'application/pdf',
            sizeBytes: body.length,
          },
        ],
      }).expect(201);
      const [link] = dataOf<{ uploadId: string; url: string }[]>(links);
      storage.put(link.url, body);
      return post('/resources', student, {
        type: 'EXAM',
        subjectId,
        title: 'Đề gửi thật',
        academicYear: 2024,
        files: [{ uploadId: link.uploadId, originalName: 'de.pdf' }],
      });
    }

    it('queues a scan per submission, and a clean file becomes CLEAN', async () => {
      const res = await submit(testFiles.pdf());
      expect(res.status).toBe(201);
      const { id } = dataOf<{ id: string }>(res);
      expect(jobs.sent.at(-1)).toEqual({
        name: 'process-resource',
        data: { resourceId: id },
        options: { singletonKey: id },
      });

      await scan(id);
      const row = await rowOf(id);
      expect(row.status).toBe('PENDING');
      expect(row.files[0].scanStatus).toBe('CLEAN');

      // A second run finds nothing to do.
      const before = scanner.scans;
      await scan(id);
      expect(scanner.scans).toBe(before);
    });

    it('blocks an infected file for good', async () => {
      const body = Buffer.concat([testFiles.pdf(), virus()]);
      const res = await submit(body);
      expect(res.status).toBe(201);
      const { id } = dataOf<{ id: string }>(res);
      await scan(id);

      const again = await submit(body);
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject(errorOf('FILE_BLOCKED'));
      const list = await get('/me/uploads?status=REJECTED', student);
      expect(
        dataOf<{ id: string; rejectionReason: string }[]>(list).find(
          (item) => item.id === id,
        )?.rejectionReason,
      ).toBe(VIRUS_REASON);
    });

    it('rejects the submission and frees only its clean files', async () => {
      const id = await seed([
        { scan: 'PENDING' },
        { scan: 'PENDING', body: virus() },
      ]);
      await scan(id);

      const row = await rowOf(id);
      expect(row.status).toBe('REJECTED');
      expect(row.files.map((f) => f.scanStatus)).toEqual(['CLEAN', 'INFECTED']);
      expect(row.files[0].dedupeKey).toBeNull();
      expect(row.files[1].dedupeKey).toBe(row.files[1].sha256);
      expect(row.reviews).toEqual([
        expect.objectContaining({
          decision: 'REJECTED',
          reviewerId: null,
          reason: VIRUS_REASON,
        }),
      ]);
      expect(row.reviews[0].decidedAt).not.toBeNull();
    });

    it('finishes a rejection that an earlier run did not reach', async () => {
      const id = await seed([{ scan: 'INFECTED' }]);
      await scan(id);
      expect((await rowOf(id)).status).toBe('REJECTED');
    });

    it('blocks an infected file that an earlier run left unblocked', async () => {
      const id = await seed([{ scan: 'INFECTED' }], { status: 'REJECTED' });
      await prisma.resourceFile.updateMany({
        where: { resourceId: id },
        data: { dedupeKey: null },
      });
      await scan(id);
      const [file] = (await rowOf(id)).files;
      expect(file.dedupeKey).toBe(file.sha256);
    });

    it('keeps files PENDING and fails the job while ClamAV is down', async () => {
      const id = await seed([{ scan: 'PENDING' }]);
      scanner.down = true;
      await expect(scan(id)).rejects.toThrow('fake scanner is down');
      expect((await rowOf(id)).files[0].scanStatus).toBe('PENDING');
    });

    it('skips the scan without ClamAV, and never marks a file CLEAN', async () => {
      const id = await seed([{ scan: 'PENDING' }]);
      scanner.isConfigured = false;
      await scan(id);
      expect((await rowOf(id)).files[0].scanStatus).toBe('PENDING');
    });

    it('stops quietly when the resource is withdrawn during the scan', async () => {
      const id = await seed([{ scan: 'PENDING' }, { scan: 'PENDING' }]);
      scanner.beforeAnswer = async () => {
        await prisma.resource.deleteMany({ where: { id } });
        for (const r2Key of storage.keysUnder(`resources/${id}/`)) {
          storage.objects.delete(r2Key);
        }
      };
      await expect(scan(id)).resolves.toBeUndefined();
      await expect(scan(id)).resolves.toBeUndefined();
    });

    it('fails the job when the file is missing but the resource is not', async () => {
      const id = await seed([{ scan: 'PENDING' }]);
      storage.objects.delete(`resources/${id}/0.bin`);
      await expect(scan(id)).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    });

    it('blocks an infected file again when a moderator rejected during the scan', async () => {
      const id = await seed([{ scan: 'PENDING', body: virus() }]);
      scanner.beforeAnswer = async () => {
        await post(`/mod/resources/${id}/reject`, moderator, {
          reason: 'Sai môn',
        }).expect(200);
        expect((await rowOf(id)).files[0].dedupeKey).toBeNull();
      };
      await scan(id);

      const row = await rowOf(id);
      expect(row.files[0].scanStatus).toBe('INFECTED');
      expect(row.files[0].dedupeKey).toBe(row.files[0].sha256);
      // The moderator's decision stands.
      expect(row.reviews).toEqual([
        expect.objectContaining({
          reviewerId: moderator.id,
          reason: 'Sai môn',
        }),
      ]);
    });
  });

  describe('scheduled jobs', () => {
    it('queues only scans that waited over 15 minutes', async () => {
      const stuck = await seed([{ scan: 'PENDING' }, { scan: 'PENDING' }], {
        createdAt: new Date(Date.now() - 16 * 60 * 1000),
      });
      const unrejected = await seed([{ scan: 'INFECTED' }], {
        createdAt: new Date(Date.now() - 16 * 60 * 1000),
      });
      const fresh = await seed([{ scan: 'PENDING' }]);
      const from = jobs.sent.length;
      await jobs.run('recover-resource-scans');
      const ids = jobs.sent
        .slice(from)
        .map((job) => (job.data as { resourceId: string }).resourceId);
      expect(ids.filter((id) => id === stuck)).toHaveLength(1);
      expect(ids).toContain(unrejected);
      expect(ids).not.toContain(fresh);
    });

    it('deletes old objects without a row, and nothing else', async () => {
      const old = new Date(Date.now() - 8 * 24 * HOUR);
      const used = `resources/${await seed()}/0.bin`;
      const orphan = `resources/${randomUUID()}/a.pdf`;
      const young = `resources/${randomUUID()}/b.pdf`;
      storage.modified.set(young, new Date(Date.now() - 6 * 24 * HOUR));
      const staging = `staging/${randomUUID()}/c`;
      for (const name of [orphan, young, staging]) {
        storage.objects.set(name, Buffer.from('x'));
      }
      for (const name of [used, orphan, staging]) {
        storage.modified.set(name, old);
      }
      await jobs.run('clean-orphan-files');
      expect(storage.objects.has(orphan)).toBe(false);
      for (const name of [used, young, staging]) {
        expect(storage.objects.has(name)).toBe(true);
      }
    });

    it('deletes nothing when most of the bucket looks unknown', async () => {
      const names = Array.from(
        { length: 30 },
        () => `resources/${randomUUID()}/x.pdf`,
      );
      for (const name of names) {
        storage.objects.set(name, Buffer.from('x'));
        storage.modified.set(name, new Date(Date.now() - 8 * 24 * HOUR));
      }
      await jobs.run('clean-orphan-files');
      expect(names.every((name) => storage.objects.has(name))).toBe(true);
      for (const name of names) storage.objects.delete(name);
    });
  });

  describe('access', () => {
    it('is for moderators and admins only', async () => {
      const id = await seed();
      await http().get('/api/v1/mod/queue').expect(401);
      await get('/mod/queue', student).expect(403);
      await get(`/mod/resources/${id}`, student).expect(403);
      for (const action of ['approve', 'reject', 'remove']) {
        const res = await post(`/mod/resources/${id}/${action}`, student, {
          reason: 'x',
        }).expect(403);
        expect(res.body).toMatchObject(errorOf('FORBIDDEN'));
      }
      await get('/mod/queue', admin).expect(200);
      await get(`/mod/resources/${id}`, admin).expect(200);
    });
  });

  describe('GET /mod/queue', () => {
    it('lists open reviews: trusted uploaders first, then oldest', async () => {
      const trusted = await newAccount('USER', true);
      const ago = (hours: number) => ({
        createdAt: new Date(Date.now() - hours * HOUR),
      });
      const newer = await seed([{}], ago(48));
      const older = await seed([{}, { scan: 'PENDING' }], ago(72));
      const first = await seed([{}], { uploader: trusted, ...ago(1) });
      const decided = await seed([{}], ago(96));
      expectStatus(await approve(decided, moderator), 200);

      const res = await get(
        '/mod/queue?targetType=RESOURCE&pageSize=50',
        moderator,
      ).expect(200);
      const items = dataOf<QueueItem[]>(res);
      const ids = items.map((item) => item.resource.id);
      const mine = [first, older, newer].map((id) => ids.indexOf(id));
      expect(mine).not.toContain(-1);
      expect(mine).toEqual([...mine].sort((a, b) => a - b));
      expect(ids).not.toContain(decided);
      expect(items[mine[1]].resource).toMatchObject({
        scanStatus: 'PENDING',
        fileCount: 2,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/@example|r2Key|sha256/);
    });

    it('pages, filters and checks its query', async () => {
      const page = await get('/mod/queue?pageSize=1&page=2', moderator);
      expect(dataOf<QueueItem[]>(page)).toHaveLength(1);
      expect(page.body).toMatchObject({ meta: { page: 2, pageSize: 1 } });
      const high = await get('/mod/queue?riskLevel=HIGH', moderator);
      expect(high.body).toMatchObject({ data: [], meta: { total: 0 } });
      await get('/mod/queue?targetType=COMMENT', moderator).expect(400);
      await get('/mod/queue?riskLevel=MAX', moderator).expect(400);
    });
  });

  describe('GET /mod/resources/:id', () => {
    it('shows everything a reviewer needs, and no internal field', async () => {
      const id = await seed();
      const res = await get(`/mod/resources/${id}`, moderator).expect(200);
      expect(dataOf<Detail>(res)).toMatchObject({
        id,
        status: 'PENDING',
        uploader: { id: student.id, isTrusted: false },
        files: [{ scanStatus: 'CLEAN', sizeBytes: 100 }],
        reviews: [{ decision: null, reviewer: null, decidedAt: null }],
        removal: null,
        approvedAt: null,
      });
      expect(JSON.stringify(res.body)).not.toMatch(
        /@example|r2Key|sha256|dedupeKey/,
      );
      await get(`/mod/resources/${randomUUID()}`, moderator).expect(404);
      await get('/mod/resources/abc', moderator).expect(400);
    });
  });

  describe('POST /mod/resources/:id/approve', () => {
    it('publishes a clean resource and records the reviewer', async () => {
      const id = await seed();
      const res = expectStatus(await approve(id, moderator), 200);
      const detail = dataOf<Detail>(res);
      expect(detail.status).toBe('APPROVED');
      expect(detail.approvedAt).not.toBeNull();
      expect(detail.reviews).toEqual([
        expect.objectContaining({
          decision: 'APPROVED',
          reviewer: expect.objectContaining({ id: moderator.id }) as unknown,
        }),
      ]);
      const again = expectStatus(await approve(id, otherModerator), 409);
      expect(again.body).toMatchObject(errorOf('INVALID_STATE'));
    });

    it.each(['PENDING', 'INFECTED'] as const)(
      'refuses while a file is %s',
      async (status) => {
        const id = await seed([{}, { scan: status }]);
        const res = expectStatus(await approve(id, moderator), 409);
        expect(res.body).toMatchObject(errorOf('SCAN_NOT_CLEAN'));
        expect((await rowOf(id)).status).toBe('PENDING');
      },
    );

    it('refuses the reviewer’s own submission, admins included', async () => {
      for (const account of [moderator, admin]) {
        const id = await seed([{}], { uploader: account });
        const reject = post(`/mod/resources/${id}/reject`, account, {
          reason: 'x',
        });
        for (const res of [await approve(id, account), await reject]) {
          expect(res.status).toBe(403);
          expect(res.body).toMatchObject(errorOf('FORBIDDEN'));
        }
      }
      expectStatus(await approve(randomUUID(), admin), 404);
    });

    it('refuses a version the uploader has edited since it was read', async () => {
      const id = await seed();
      const seen = dataOf<Detail>(
        await get(`/mod/resources/${id}`, moderator).expect(200),
      ).updatedAt;
      await http()
        .patch(`/api/v1/resources/${id}`)
        .auth(student.token, { type: 'bearer' })
        .send({ title: 'Tiêu đề đã sửa' })
        .expect(200);
      const path = `/mod/resources/${id}/approve`;
      const res = await post(path, moderator, { updatedAt: seen }).expect(409);
      expect(res.body).toMatchObject(errorOf('INVALID_STATE'));
      const row = await rowOf(id);
      expect(row.status).toBe('PENDING');
      expect(row.reviews[0].decision).toBeNull();

      for (const body of [{}, { updatedAt: 'x' }]) {
        await post(path, moderator, body).expect(400);
      }
      expectStatus(await approve(id, moderator), 200);
    });

    it('refuses the version read before the files could be opened', async () => {
      const id = await seed([{ scan: 'PENDING' }]);
      const seen = dataOf<Detail>(
        await get(`/mod/resources/${id}`, moderator).expect(200),
      ).updatedAt;
      await jobs.run('process-resource', { resourceId: id });
      const res = await post(`/mod/resources/${id}/approve`, moderator, {
        updatedAt: seen,
      }).expect(409);
      expect(res.body).toMatchObject(errorOf('INVALID_STATE'));
      expect((await rowOf(id)).status).toBe('PENDING');
      expectStatus(await approve(id, moderator), 200);
    });

    it('lets only one of two simultaneous decisions win', async () => {
      for (let round = 0; round < 5; round++) {
        const id = await seed();
        const updatedAt = (await rowOf(id)).updatedAt.toISOString();
        const results = await Promise.all([
          post(`/mod/resources/${id}/approve`, moderator, { updatedAt }),
          post(`/mod/resources/${id}/reject`, otherModerator, {
            reason: 'Mờ',
          }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const row = await rowOf(id);
        expect(row.reviews).toHaveLength(1);
        expect(row.reviews[0].decision).toBe(row.status);
      }
    });

    it('rolls the resource back when its review is already decided', async () => {
      const id = await seed();
      await prisma.moderationReview.updateMany({
        where: { resourceId: id },
        data: { decision: 'REJECTED', decidedAt: new Date() },
      });
      expectStatus(await approve(id, moderator), 409);
      expect((await rowOf(id)).status).toBe('PENDING');
    });
  });

  describe('POST /mod/resources/:id/reject', () => {
    it('needs a usable reason', async () => {
      const id = await seed();
      for (const body of [
        {},
        { reason: '   ' },
        { reason: 'x'.repeat(1001) },
        { reason: 'a\u0000b' },
        { reason: 'x', extra: 1 },
      ]) {
        const res = await post(
          `/mod/resources/${id}/reject`,
          moderator,
          body,
        ).expect(400);
        expect(res.body).toMatchObject(errorOf('VALIDATION_FAILED'));
      }
    });

    it('works before the scan ends, tells the uploader why and frees the files', async () => {
      const id = await seed([{ scan: 'PENDING' }, { scan: 'INFECTED' }]);
      const reason = 'Ảnh trang 2 bị mờ\nGửi lại giúp mình';
      const res = await post(`/mod/resources/${id}/reject`, moderator, {
        reason: `  ${reason} `,
      }).expect(200);
      expect(dataOf<Detail>(res)).toMatchObject({
        status: 'REJECTED',
        reviews: [{ decision: 'REJECTED', reason }],
      });
      const { files } = await rowOf(id);
      expect(files[0].dedupeKey).toBeNull();
      expect(files[1].dedupeKey).toBe(files[1].sha256);
      const list = await get('/me/uploads?pageSize=50', student).expect(200);
      expect(
        dataOf<{ id: string; rejectionReason: string | null }[]>(list).find(
          (item) => item.id === id,
        )?.rejectionReason,
      ).toBe(reason);
      await post(`/mod/resources/${id}/reject`, moderator, { reason }).expect(
        409,
      );
    });
  });

  describe('POST /mod/resources/:id/remove', () => {
    it('takes an approved resource down and keeps its files blocked', async () => {
      const id = await seed();
      const pending = await post(`/mod/resources/${id}/remove`, moderator, {
        reason: 'x',
      }).expect(409);
      expect(pending.body).toMatchObject(errorOf('INVALID_STATE'));
      expectStatus(await approve(id, moderator), 200);
      await post(`/mod/resources/${id}/remove`, moderator, {}).expect(400);

      const reason = 'Vi phạm bản quyền';
      const res = await post(`/mod/resources/${id}/remove`, admin, {
        reason,
      }).expect(200);
      expect(dataOf<Detail>(res)).toMatchObject({
        status: 'REMOVED',
        removal: { reason, removedBy: { id: admin.id } },
        reviews: [{ decision: 'APPROVED' }],
      });
      const [file] = (await rowOf(id)).files;
      expect(file.dedupeKey).toBe(file.sha256);
      const list = await get('/me/uploads?status=REMOVED', student);
      expect(dataOf<object[]>(list)).toContainEqual(
        expect.objectContaining({ id, removalReason: reason }),
      );
      await post(`/mod/resources/${id}/remove`, admin, { reason }).expect(409);
      await post(`/mod/resources/${randomUUID()}/remove`, admin, {
        reason,
      }).expect(404);
    });
  });

  describe('file links', () => {
    async function withFile(file: SeedFile = {}, status?: ResourceStatus) {
      const id = await seed([file], { status });
      const [{ id: fileId }] = (await rowOf(id)).files;
      return `/resources/${id}/files/${fileId}`;
    }

    it('lets the uploader and staff open a pending file, nobody else', async () => {
      const path = await withFile();
      for (const account of [student, moderator, admin]) {
        const before = Date.now();
        const res = await get(`${path}/download`, account).expect(200);
        const link = dataOf<{ url: string; expiresAt: string }>(res);
        expect(link.url).toContain('X-Amz-Signature');
        const lifetime = new Date(link.expiresAt).getTime() - before;
        expect(lifetime).toBeGreaterThan(4 * 60 * 1000);
        expect(lifetime).toBeLessThan(6 * 60 * 1000);
      }
      expect(storage.downloads.at(-1)?.options).toEqual({
        disposition: 'attachment',
        fileName: 'đề 0.pdf',
        contentType: 'application/pdf',
        expiresInSec: 300,
      });
      const other = await newAccount();
      const res = await get(`${path}/download`, other).expect(404);
      expect(res.body).toMatchObject(errorOf('NOT_FOUND'));
      await http().get(`/api/v1${path}/download`).expect(401);
      await http().get(`/api/v1${path}/preview`).expect(404);
    });

    it('lets guests preview, but not download, an approved file', async () => {
      const path = await withFile({}, 'APPROVED');
      await http().get(`/api/v1${path}/preview`).expect(200);
      expect(storage.downloads.at(-1)?.options.disposition).toBe('inline');
      await http().get(`/api/v1${path}/download`).expect(401);
      const removed = await withFile({}, 'REMOVED');
      await http().get(`/api/v1${removed}/preview`).expect(404);
    });

    it('never serves a file that is not CLEAN, not even to staff', async () => {
      for (const scan of ['PENDING', 'INFECTED'] as const) {
        const path = await withFile({ scan });
        for (const account of [student, moderator]) {
          const res = await get(`${path}/download`, account).expect(409);
          expect(res.body).toMatchObject(errorOf('SCAN_NOT_CLEAN'));
        }
      }
    });

    it('previews only PDFs and images, and only files of that resource', async () => {
      const docx = await withFile({ kind: 'DOCX' }, 'APPROVED');
      const res = await http().get(`/api/v1${docx}/preview`).expect(400);
      expect(res.body).toMatchObject(errorOf('INVALID_FILE_TYPE'));
      await get(`${docx}/download`, student).expect(200);

      const fileId = docx.split('/').at(-1);
      const other = await seed([{}], { status: 'APPROVED' });
      await http()
        .get(`/api/v1/resources/${other}/files/${fileId}/preview`)
        .expect(404);
      await http()
        .get(`/api/v1/resources/${other}/files/abc/preview`)
        .expect(400);
    });
  });
});
