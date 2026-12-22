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
  ReportReason,
  ResourceStatus,
  ResourceType,
  SolutionStatus,
  UserRole,
} from '../src/generated/prisma/enums';
import { FakeJobs } from './fake-jobs';
import { FakeScanner } from './fake-scanner';
import { FakeStorage } from './fake-storage';

const PASSWORD = 'matkhau1!';

interface Account {
  id: string;
  token: string;
}
interface Report {
  id: string;
  targetType: string;
  openReportCount: number;
  closedCount: number;
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Reports (e2e)', () => {
  let app: NestExpressApplication;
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
  let other: Account;
  let moderator: Account;
  let admin: Account;
  let examId: string;

  const http = () => request(app.getHttpServer());
  const dataOf = <T>(res: request.Response) => (res.body as { data: T }).data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    account?: Account,
    body?: object,
  ) => {
    const req = http()[method](`/api/v1${path}`);
    if (account) void req.auth(account.token, { type: 'bearer' });
    return body ? req.send(body) : req;
  };
  async function expectError(
    pending: PromiseLike<request.Response>,
    status: number,
    code: string,
  ) {
    const res = await pending;
    expect([res.status, res.body]).toMatchObject([
      status,
      { success: false, error: { code } },
    ]);
  }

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

  async function newResource(
    status: ResourceStatus = 'APPROVED',
    type: ResourceType = 'EXAM',
  ) {
    const row = await prisma.resource.create({
      data: {
        type,
        subjectId,
        title: 'Đề cuối kỳ',
        academicYear: 2024,
        status,
      },
    });
    return row.id;
  }

  async function newSolution(
    resourceId: string,
    status: SolutionStatus = 'APPROVED',
  ) {
    const row = await prisma.solution.create({
      data: { resourceId, authorId: student.id, status, contentMd: 'x' },
    });
    return row.id;
  }
  /** Written directly, without the limit of 20 per 10 minutes. */
  async function newComment(
    data: {
      parentId?: string;
      solutionId?: string;
      body?: string;
      createdAt?: Date;
    } = {},
    resourceId = examId,
    author = student,
  ) {
    const row = await prisma.comment.create({
      data: { body: 'Bình luận', resourceId, authorId: author.id, ...data },
    });
    return row.id;
  }
  const report = (
    targetType: string,
    targetId: string,
    account?: Account,
    body: object = { reason: 'SPAM' },
  ) => send('post', '/reports', account, { targetType, targetId, ...body });
  /** Written directly, without the limit of 20 per 10 minutes. */
  async function newReport(
    target: { resourceId?: string; solutionId?: string; commentId?: string },
    data: { reason?: ReportReason; reporterId?: string; createdAt?: Date } = {},
  ) {
    const row = await prisma.report.create({
      data: { reason: 'SPAM', reporterId: other.id, ...target, ...data },
    });
    return row.id;
  }
  const resolve = (id: string, body: object, account = moderator) =>
    send('post', `/mod/reports/${id}/resolve`, account, body);
  const DISMISS = { action: 'DISMISS' };
  const REMOVE = { action: 'REMOVE_TARGET', reason: 'Vi phạm bản quyền' };
  const statusOf = async (id: string) =>
    (await prisma.report.findUnique({ where: { id } }))?.status;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(StorageService)
      .useValue(new FakeStorage())
      .overrideProvider(ClamavService)
      .useValue(new FakeScanner())
      .overrideProvider(JobsService)
      .useValue(new FakeJobs())
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger(false);
    setupApp(app);
    await app.init();

    const faculty = await prisma.faculty.create({
      data: { code: `RP-${key}`, name: 'Test RP', slug: `rp-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: {
        facultyId,
        code: `RP-${key}`.toUpperCase(),
        name: 'Môn S3',
        slug: 'mon-s3',
        kind: 'BOTH',
      },
    });
    subjectId = subject.id;
    [student, other, moderator, admin] = await Promise.all([
      newAccount(),
      newAccount(),
      newAccount('MODERATOR'),
      newAccount('ADMIN'),
    ]);
    examId = await newResource();
  });

  afterAll(async () => {
    await app.close();
    await prisma.resource.deleteMany({ where: { subjectId } });
    await prisma.subject.deleteMany({ where: { facultyId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
  });

  describe('POST /reports', () => {
    it('saves a report and leaves the item visible', async () => {
      const id = await newResource();
      const res = await report('RESOURCE', id, student, {
        reason: 'WRONG_CONTENT',
        details: '  Thiếu trang 2  ',
      }).expect(201);
      expect(dataOf(res)).toEqual({
        id: expect.any(String) as unknown,
        status: 'OPEN',
        createdAt: expect.any(String) as unknown,
      });
      const row = await prisma.report.findFirst({ where: { resourceId: id } });
      expect(row).toMatchObject({
        reporterId: student.id,
        details: 'Thiếu trang 2',
      });
      await send('get', `/resources/${id}`).expect(200);
    });

    it('accepts solutions, comments and one own content', async () => {
      const solutionId = await newSolution(examId);
      await report('SOLUTION', solutionId, student).expect(201);
      const onSolution = await newComment({ solutionId });
      await report('COMMENT', onSolution, student).expect(201);
      await report('COMMENT', await newComment(), other).expect(201);
    });

    it('needs sign-in and valid input', async () => {
      await expectError(report('RESOURCE', examId), 401, 'UNAUTHENTICATED');
      for (const body of [
        { reason: 'OTHER' },
        { reason: 'OTHER', details: ' \u200b ' },
        { reason: 'SPAM', details: 'x'.repeat(1001) },
        { reason: 'BORING' },
        { reason: 'SPAM', status: 'RESOLVED' },
      ]) {
        await expectError(
          report('RESOURCE', examId, moderator, body),
          400,
          'VALIDATION_FAILED',
        );
      }
    });

    it('answers NOT_FOUND for anything the public cannot see', async () => {
      const hidden = await newResource('REMOVED');
      const deleted = await newComment();
      await prisma.comment.update({
        where: { id: deleted },
        data: { deletedAt: new Date() },
      });
      const hiddenSolution = await newSolution(examId, 'PENDING');
      const targets: [string, string][] = [
        ['RESOURCE', randomUUID()],
        ['RESOURCE', hidden],
        ['SOLUTION', hiddenSolution],
        ['SOLUTION', await newSolution(hidden)],
        ['SOLUTION', examId],
        ['COMMENT', deleted],
        ['COMMENT', await newComment({}, hidden)],
        ['COMMENT', await newComment({ solutionId: hiddenSolution })],
      ];
      for (const [type, id] of targets) {
        await expectError(report(type, id, admin), 404, 'NOT_FOUND');
      }
    });

    it('allows one open report per user and item, also at the same moment', async () => {
      const solutionId = await newSolution(examId);
      const targets: [string, string][] = [
        ['RESOURCE', await newResource()],
        ['SOLUTION', solutionId],
        ['COMMENT', await newComment({ solutionId })],
      ];
      const person = await newAccount();
      for (const [type, id] of targets) {
        const results = await Promise.all(
          [1, 2, 3].map(() => report(type, id, person)),
        );
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
        await expectError(report(type, id, person), 409, 'ALREADY_REPORTED');
        await report(type, id, moderator).expect(201);
      }
    });

    it('can be repeated once the first one is closed', async () => {
      const id = await newResource();
      const first = dataOf<Report>(await report('RESOURCE', id, other));
      await resolve(first.id, DISMISS).expect(200);
      await report('RESOURCE', id, other).expect(201);
    });

    it('stops after 20 in 10 minutes', async () => {
      const person = await newAccount();
      for (let i = 0; i < 20; i++) {
        await report('RESOURCE', randomUUID(), person).expect(404);
      }
      await expectError(
        report('RESOURCE', examId, person),
        429,
        'RATE_LIMITED',
      );
    });
  });

  describe('GET /mod/reports', () => {
    it('is for moderators only', async () => {
      await expectError(send('get', '/mod/reports'), 401, 'UNAUTHENTICATED');
      await expectError(send('get', '/mod/reports', student), 403, 'FORBIDDEN');
      await expectError(
        resolve(randomUUID(), DISMISS, student),
        403,
        'FORBIDDEN',
      );
    });

    it('puts copyright first, then the oldest, and never shows the reporter', async () => {
      // Far in the past, so reports of other tests come after these.
      const at = (minute: number) => ({
        createdAt: new Date(Date.UTC(2000, 0, 1, 0, minute)),
      });
      const resourceId = await newResource();
      const solutionId = await newSolution(examId);
      const commentId = await newComment({ body: 'Nội dung xấu' });
      await prisma.comment.update({
        where: { id: commentId },
        data: { deletedAt: new Date() },
      });
      const late = await newReport({ commentId }, at(3));
      const early = await newReport({ solutionId }, at(1));
      const copyright = await newReport(
        { resourceId },
        { reason: 'COPYRIGHT', ...at(2) },
      );
      await newReport({ resourceId }, { reporterId: student.id });

      const res = await send(
        'get',
        '/mod/reports?pageSize=50',
        moderator,
      ).expect(200);
      const list = dataOf<Report[]>(res);
      expect(
        list
          .map((r) => r.id)
          .filter((id) => [late, early, copyright].includes(id)),
      ).toEqual([copyright, early, late]);
      const find = (id: string) => list.find((r) => r.id === id);
      expect(find(copyright)).toMatchObject({
        targetType: 'RESOURCE',
        openReportCount: 2,
        resource: { id: resourceId, status: 'APPROVED' },
        solution: null,
        comment: null,
        resolvedBy: null,
      });
      expect(find(early)).toMatchObject({
        targetType: 'SOLUTION',
        solution: { id: solutionId, excerpt: 'x', resource: { id: examId } },
      });
      expect(find(late)).toMatchObject({
        targetType: 'COMMENT',
        comment: {
          id: commentId,
          body: 'Nội dung xấu',
          deletedAt: expect.any(String) as unknown,
          author: { id: student.id },
        },
      });
      expect(JSON.stringify(find(late))).not.toContain(other.id);
      expect(JSON.stringify(res.body)).not.toMatch(/reporter|@example/);
    });

    it('lists closed reports by status, the last decision first', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 2; i++) {
        const id = await newReport({ resourceId: await newResource() });
        await resolve(id, DISMISS).expect(200);
        ids.unshift(id);
      }
      const path = '/mod/reports?status=DISMISSED&pageSize=2';
      const list = dataOf<Report[]>(await send('get', path, admin).expect(200));
      expect(list.map((r) => r.id)).toEqual(ids);
      expect(list[0]).toMatchObject({ resolvedBy: { id: moderator.id } });
      await expectError(
        send('get', '/mod/reports?status=X', admin),
        400,
        'VALIDATION_FAILED',
      );
    });
  });

  describe('POST /mod/reports/:id/resolve', () => {
    it('dismisses one report and keeps the item and the other reports', async () => {
      const resourceId = await newResource();
      const id = await newReport({ resourceId });
      const another = await newReport(
        { resourceId },
        { reporterId: student.id },
      );
      const res = await resolve(id, DISMISS).expect(200);
      expect(dataOf(res)).toEqual({
        id,
        status: 'DISMISSED',
        resolvedAt: expect.any(String) as unknown,
        closedCount: 1,
      });
      expect(await statusOf(another)).toBe('OPEN');
      await send('get', `/resources/${resourceId}`).expect(200);
      await expectError(resolve(id, DISMISS), 409, 'INVALID_STATE');
      await expectError(resolve(id, REMOVE), 409, 'INVALID_STATE');
      await expectError(resolve(randomUUID(), DISMISS), 404, 'NOT_FOUND');
    });

    it('removes a resource with its reason and closes all its open reports', async () => {
      const resourceId = await newResource();
      const id = await newReport({ resourceId }, { reason: 'COPYRIGHT' });
      const another = await newReport(
        { resourceId },
        { reporterId: student.id },
      );
      const elsewhere = await newReport({ resourceId: await newResource() });
      await expectError(
        resolve(id, { action: 'REMOVE_TARGET' }),
        400,
        'VALIDATION_FAILED',
      );
      expect(await statusOf(id)).toBe('OPEN');
      const res = await resolve(id, REMOVE).expect(200);
      expect(dataOf(res)).toMatchObject({ status: 'RESOLVED', closedCount: 2 });
      expect(await statusOf(another)).toBe('RESOLVED');
      expect(await statusOf(elsewhere)).toBe('OPEN');
      const row = await prisma.resource.findUnique({
        where: { id: resourceId },
      });
      expect(row).toMatchObject({
        status: 'REMOVED',
        removalReason: REMOVE.reason,
        removedById: moderator.id,
      });
      await send('get', `/resources/${resourceId}`).expect(404);
    });

    it('removes a solution', async () => {
      const solutionId = await newSolution(examId);
      await resolve(await newReport({ solutionId }), REMOVE).expect(200);
      const row = await prisma.solution.findUnique({
        where: { id: solutionId },
      });
      expect(row).toMatchObject({
        status: 'REMOVED',
        removalReason: REMOVE.reason,
      });
    });

    it('removes a comment, without a reason, and keeps its text', async () => {
      const commentId = await newComment({ body: 'Tệ' });
      const id = await newReport({ commentId });
      await expectError(resolve(id, REMOVE), 400, 'VALIDATION_FAILED');
      await resolve(id, { action: 'REMOVE_TARGET' }).expect(200);
      const row = await prisma.comment.findUnique({ where: { id: commentId } });
      expect(row).toMatchObject({
        body: 'Tệ',
        deletedAt: expect.any(Date) as unknown,
      });
    });

    it('refuses a reason for DISMISS and unknown actions', async () => {
      const id = await newReport({ resourceId: await newResource() });
      for (const body of [
        { action: 'DISMISS', reason: 'x' },
        { action: 'FIX_ANSWER_KEY' },
        {},
      ]) {
        await expectError(resolve(id, body), 400, 'VALIDATION_FAILED');
      }
    });

    it('lets staff remove their own content but not clear it', async () => {
      const commentId = await newComment({}, examId, moderator);
      const id = await newReport({ commentId });
      await expectError(resolve(id, DISMISS), 403, 'FORBIDDEN');
      await resolve(id, { action: 'REMOVE_TARGET' }).expect(200);
      const solution = await prisma.solution.create({
        data: {
          resourceId: examId,
          authorId: moderator.id,
          status: 'APPROVED',
          contentMd: 'x',
        },
      });
      const second = await newReport({ solutionId: solution.id });
      await expectError(resolve(second, DISMISS), 403, 'FORBIDDEN');
      await resolve(second, DISMISS, admin).expect(200);
    });

    it('only closes the reports of an item that is already down', async () => {
      for (const status of ['REMOVED', 'REJECTED'] as const) {
        const resourceId = await newResource(status);
        const id = await newReport({ resourceId });
        await resolve(id, REMOVE).expect(200);
        const row = await prisma.resource.findUnique({
          where: { id: resourceId },
        });
        expect(row).toMatchObject({ status, removalReason: null });
      }
      const pending = await newSolution(examId, 'PENDING');
      const id = await newReport({ solutionId: pending });
      await expectError(resolve(id, REMOVE), 409, 'INVALID_STATE');
      expect(await statusOf(id)).toBe('OPEN');
    });

    it('lets one of two moderators win, whatever they choose', async () => {
      for (let i = 0; i < 5; i++) {
        const resourceId = await newResource();
        const id = await newReport({ resourceId });
        const another = await newReport(
          { resourceId },
          { reporterId: student.id },
        );
        const results = await Promise.all([
          resolve(id, REMOVE),
          resolve(id, REMOVE, admin),
          resolve(id, DISMISS, admin),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
        // The removal and the closing go together.
        const row = await prisma.resource.findUnique({
          where: { id: resourceId },
        });
        const isRemoved = row?.status === 'REMOVED';
        expect(await statusOf(id)).toBe(isRemoved ? 'RESOLVED' : 'DISMISSED');
        expect(await statusOf(another)).toBe(isRemoved ? 'RESOLVED' : 'OPEN');
      }
    });

    it('closes two reports of a removed item at once without a deadlock', async () => {
      for (let i = 0; i < 5; i++) {
        const resourceId = await newResource('REMOVED');
        const ids = [
          await newReport({ resourceId }),
          await newReport({ resourceId }, { reporterId: student.id }),
        ];
        const results = await Promise.all(ids.map((id) => resolve(id, REMOVE)));
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      }
    });

    it('never leaves an open report on an item removed at that moment', async () => {
      for (let i = 0; i < 5; i++) {
        const resourceId = await newResource();
        const id = await newReport({ resourceId });
        const [created] = await Promise.all([
          report('RESOURCE', resourceId, admin),
          resolve(id, REMOVE).expect(200),
        ]);
        expect([201, 404]).toContain(created.status);
        const open = await prisma.report.count({
          where: { resourceId, status: 'OPEN' },
        });
        expect(open).toBe(0);
      }
    });

    it('answers NOT_FOUND after the author deleted the solution for good', async () => {
      const solutionId = await newSolution(examId, 'REJECTED');
      const commentId = await newComment({ solutionId });
      const ids = [
        await newReport({ solutionId }),
        await newReport({ commentId }),
      ];
      await send('delete', `/solutions/${solutionId}`, student).expect(200);
      for (const id of ids) {
        await expectError(resolve(id, DISMISS), 404, 'NOT_FOUND');
      }
    });
  });
});
