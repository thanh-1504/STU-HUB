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
interface Comment {
  id: string;
  isDeleted: boolean;
  body: string | null;
  author: { id: string } | null;
  replies: Comment[];
}

/** Every row hangs on the faculty and accounts made here; afterAll deletes exactly those. */
describe('Comments and ratings (e2e)', () => {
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
  const comment = (body: object, account?: Account, resourceId = examId) =>
    send('post', `/resources/${resourceId}/comments`, account, body);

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
      data: { code: `CR-${key}`, name: 'Test CR', slug: `cr-${key}` },
    });
    facultyId = faculty.id;
    const subject = await prisma.subject.create({
      data: {
        facultyId,
        code: `S3-${key}`.toUpperCase(),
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

  describe('comments', () => {
    it('shows a new comment to guests at once, as plain text', async () => {
      const resourceId = await newResource();
      const body = { body: '  Câu 3 **sai**\n<b>?</b>  ' };
      const res = await comment(body, student, resourceId).expect(201);
      const expected = {
        id: expect.any(String) as unknown,
        solutionId: null,
        isDeleted: false,
        body: 'Câu 3 **sai**\n<b>?</b>',
        author: { id: student.id, displayName: `USER ${key}` },
        createdAt: expect.any(String) as unknown,
        replies: [],
      };
      expect(dataOf<Comment>(res)).toEqual(expected);
      const list = await send('get', `/resources/${resourceId}/comments`);
      expect(list.body).toMatchObject({ meta: { total: 1 } });
      expect(dataOf<Comment[]>(list)).toEqual([expected]);
    });

    it('lists newest comments first with replies oldest first, by page', async () => {
      const resourceId = await newResource();
      const at = (minutes: number) => ({
        createdAt: new Date(Date.now() - minutes * 60_000),
      });
      const old = await newComment(at(30), resourceId);
      const recent = await newComment(at(20), resourceId);
      const late = await newComment({ parentId: old, ...at(1) }, resourceId);
      const early = await newComment({ parentId: old, ...at(5) }, resourceId);
      const path = `/resources/${resourceId}/comments`;
      const all = dataOf<Comment[]>(await send('get', path).expect(200));
      expect(all.map((c) => c.id)).toEqual([recent, old]);
      expect(all[1].replies.map((c) => c.id)).toEqual([early, late]);
      const page = await send('get', `${path}?page=2&pageSize=1`).expect(200);
      expect(page.body).toMatchObject({
        data: [{ id: old }],
        meta: { total: 2, totalPages: 2 },
      });
      await send('get', `${path}?solutionId=x`).expect(400);
    });

    it('keeps the comments of a solution apart', async () => {
      const resourceId = await newResource();
      const solutionId = await newSolution(resourceId);
      const onResource = await newComment({}, resourceId);
      const res = await comment({ body: 'x', solutionId }, other, resourceId);
      expect(res.status).toBe(201);
      const { id } = dataOf<Comment>(res);
      const path = `/resources/${resourceId}/comments`;
      const ids = async (query = '') =>
        dataOf<Comment[]>(await send('get', path + query)).map((c) => c.id);
      expect(await ids()).toEqual([onResource]);
      expect(await ids(`?solutionId=${solutionId}`)).toEqual([id]);
    });

    it('needs a public resource and a public solution of it', async () => {
      const both = async (resourceId: string, solutionId?: string) => {
        const query = solutionId ? `?solutionId=${solutionId}` : '';
        await expectError(
          send('get', `/resources/${resourceId}/comments${query}`),
          404,
          'NOT_FOUND',
        );
        await expectError(
          comment({ body: 'x', solutionId }, moderator, resourceId),
          404,
          'NOT_FOUND',
        );
      };
      for (const status of ['PENDING', 'REMOVED'] as const) {
        await both(await newResource(status));
      }
      await both(examId, await newSolution(examId, 'PENDING'));
      await both(examId, await newSolution(await newResource()));
      await expectError(comment({ body: 'x' }), 401, 'UNAUTHENTICATED');
    });

    it('refuses a bad body or parent', async () => {
      const root = await newComment();
      const reply = await newComment({ parentId: root });
      const solutionId = await newSolution(examId);
      const elsewhere = await newComment({}, await newResource());
      const author = await newAccount();
      for (const body of [
        {},
        { body: ' \n ' },
        { body: '\u200b\u2060' },
        { body: 'x'.repeat(2001) },
        { body: 'a\u0000b' },
        { body: 'x', authorId: other.id },
        { body: 'x', parentId: reply },
        { body: 'x', parentId: elsewhere },
        { body: 'x', parentId: randomUUID() },
        { body: 'x', parentId: root, solutionId },
      ]) {
        await expectError(comment(body, author), 400, 'VALIDATION_FAILED');
      }
      await comment({ body: 'ề'.repeat(2000), parentId: root }, author).expect(
        201,
      );
    });

    it('allows 100 replies, also when the last ones arrive together', async () => {
      const root = await newComment();
      await prisma.comment.createMany({
        data: Array.from({ length: 98 }, () => ({
          resourceId: examId,
          parentId: root,
          authorId: student.id,
          body: 'x',
        })),
      });
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          comment({ body: 'x', parentId: root }, other),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([
        201, 201, 409, 409, 409,
      ]);
    });

    it('refuses a reply while its parent is being deleted', async () => {
      const root = await newComment();
      let reply: Promise<request.Response> | undefined;
      await prisma.$transaction(async (tx) => {
        await tx.comment.update({
          where: { id: root },
          data: { deletedAt: new Date() },
        });
        reply = Promise.resolve(comment({ body: 'x', parentId: root }, admin));
        // Until the deletion commits, the reply waits for the row.
        await new Promise((resolve) => setTimeout(resolve, 500));
      });
      expect((await reply)?.status).toBe(409);
    });

    it('allows 20 per 10 minutes', async () => {
      const author = await newAccount();
      for (let i = 0; i < 20; i++) await comment({}, author).expect(400);
      await expectError(comment({ body: 'x' }, author), 429, 'RATE_LIMITED');
    });

    it('keeps the place of a deleted comment but never its text or author', async () => {
      const resourceId = await newResource();
      const root = await newComment({ body: 'BI-MAT' }, resourceId);
      const reply = await newComment({ parentId: root }, resourceId, other);
      const remove = () => send('delete', `/comments/${root}`, student);
      expect((await remove().expect(200)).body).toMatchObject({ data: null });
      const first = await prisma.comment.findUniqueOrThrow({
        where: { id: root },
      });
      expect(first.body).toBe('BI-MAT'); // evidence for reports
      await remove().expect(200);
      const second = await prisma.comment.findUniqueOrThrow({
        where: { id: root },
      });
      expect(second.deletedAt).toEqual(first.deletedAt);

      const res = await send('get', `/resources/${resourceId}/comments`);
      expect(dataOf<Comment[]>(res)).toMatchObject([
        {
          id: root,
          isDeleted: true,
          body: null,
          author: null,
          replies: [{ id: reply, isDeleted: false }],
        },
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/BI-MAT|@example/);
      await expectError(
        comment({ body: 'x', parentId: root }, other, resourceId),
        409,
        'INVALID_STATE',
      );
    });

    it('lets the author and staff delete, nobody else', async () => {
      const remove = (id: string, account?: Account) =>
        send('delete', `/comments/${id}`, account);
      const id = await newComment();
      await remove(id).expect(401);
      await expectError(remove(id, other), 403, 'FORBIDDEN');
      await remove(id, moderator).expect(200);
      await remove(await newComment(), admin).expect(200);
      await expectError(remove(randomUUID(), admin), 404, 'NOT_FOUND');

      const hidden = await newComment({}, await newResource('REMOVED'));
      await expectError(remove(hidden, other), 404, 'NOT_FOUND');
      await remove(hidden, student).expect(200);
      const onHidden = await newComment({
        solutionId: await newSolution(examId, 'REMOVED'),
      });
      await expectError(remove(onHidden, other), 404, 'NOT_FOUND');
    });

    it('goes with its solution when the author deletes that', async () => {
      const thread = async (status: SolutionStatus) => {
        const solutionId = await newSolution(examId, status);
        const root = await newComment({ solutionId }, examId, other);
        await newComment({ solutionId, parentId: root }, examId, admin);
        await send('delete', `/solutions/${solutionId}`, student).expect(200);
        await expectError(
          send('get', `/resources/${examId}/comments?solutionId=${solutionId}`),
          404,
          'NOT_FOUND',
        );
        return prisma.comment.count({ where: { solutionId } });
      };
      const kept = await newComment();
      expect(await thread('PENDING')).toBe(0); // deleted for good, like the solution
      expect(await thread('APPROVED')).toBe(2); // hidden, like the solution
      expect(await prisma.comment.count({ where: { id: kept } })).toBe(1);
    });

    it('shows no author once the account is gone', async () => {
      const resourceId = await newResource();
      await prisma.comment.create({
        data: { resourceId, body: 'Còn chữ' },
      });
      const res = await send('get', `/resources/${resourceId}/comments`);
      expect(dataOf<Comment[]>(res)).toMatchObject([
        { isDeleted: false, body: 'Còn chữ', author: null },
      ]);
    });
  });

  describe('ratings', () => {
    const newDocument = () => newResource('APPROVED', 'DOCUMENT');
    const rate = (id: string, account: Account | undefined, stars: unknown) =>
      send('put', `/resources/${id}/rating`, account, { stars });
    const withdraw = (id: string, account: Account) =>
      send('delete', `/resources/${id}/rating`, account);
    const mine = async (id: string, account: Account) =>
      dataOf<object>(
        await send('get', `/resources/${id}/my-rating`, account).expect(200),
      );

    it('gives, repeats, changes and withdraws stars', async () => {
      const id = await newDocument();
      const result = async (pending: PromiseLike<request.Response>) => {
        const res = await pending;
        expect(res.status).toBe(200);
        return dataOf<object>(res);
      };
      expect(await mine(id, other)).toEqual({ stars: null });
      await rate(id, student, 5).expect(200);
      await rate(id, moderator, 4).expect(200);
      const third = { ratingAvg: 4.33, ratingCount: 3, myStars: 4 };
      expect(await result(rate(id, other, 4))).toEqual(third);
      expect(await result(rate(id, other, 4))).toEqual(third);
      expect(await mine(id, other)).toEqual({ stars: 4 });
      expect(await result(rate(id, other, 1))).toEqual({
        ratingAvg: 3.33,
        ratingCount: 3,
        myStars: 1,
      });
      const detail = await send('get', `/resources/${id}`).expect(200);
      expect(dataOf<object>(detail)).toMatchObject({
        ratingAvg: 3.33,
        ratingCount: 3,
      });
      for (let i = 0; i < 2; i++) {
        expect(await result(withdraw(id, other))).toEqual({
          ratingAvg: 4.5,
          ratingCount: 2,
          myStars: null,
        });
      }
      await withdraw(id, student).expect(200);
      expect(await result(withdraw(id, moderator))).toEqual({
        ratingAvg: 0,
        ratingCount: 0,
        myStars: null,
      });
    });

    it('is only for other people’s public documents', async () => {
      const id = await newDocument();
      for (const stars of [0, 6, 4.5, '5', null]) {
        await expectError(rate(id, other, stars), 400, 'VALIDATION_FAILED');
      }
      await rate(id, undefined, 5).expect(401);
      await send('get', `/resources/${id}/my-rating`).expect(401);
      for (const type of ['EXAM', 'LAB'] as const) {
        const wrong = await newResource('APPROVED', type);
        await expectError(rate(wrong, other, 5), 409, 'INVALID_STATE');
      }
      const hidden = await newResource('REMOVED', 'DOCUMENT');
      await expectError(rate(hidden, other, 5), 404, 'NOT_FOUND');
      await expectError(withdraw(hidden, other), 404, 'NOT_FOUND');
      await expectError(
        send('get', `/resources/${hidden}/my-rating`, other),
        404,
        'NOT_FOUND',
      );
      await prisma.resource.update({
        where: { id },
        data: { uploaderId: student.id },
      });
      await expectError(rate(id, student, 5), 403, 'FORBIDDEN');
    });

    it('stays right when ratings arrive together', async () => {
      const id = await newDocument();
      const people = [student, other, moderator, admin];
      await Promise.all(
        people.flatMap((person, i) => [
          rate(id, person, 1),
          withdraw(id, person),
          rate(id, person, i + 2),
        ]),
      );
      const rows = await prisma.documentRating.findMany({
        where: { resourceId: id },
      });
      const row = await prisma.resource.findUniqueOrThrow({ where: { id } });
      const sum = rows.reduce((total, r) => total + r.stars, 0);
      expect(row.ratingCount).toBe(rows.length);
      expect(row.ratingAvg.toNumber()).toBeCloseTo(
        rows.length ? sum / rows.length : 0,
        2,
      );
    });

    it('puts the best rated documents first', async () => {
      const [low, high] = [await newDocument(), await newDocument()];
      await rate(low, other, 3).expect(200);
      await rate(high, other, 5).expect(200);
      const res = await send(
        'get',
        `/resources?subjectId=${subjectId}&type=DOCUMENT&sort=-ratingAvg&pageSize=50`,
      ).expect(200);
      const ids = dataOf<{ id: string }[]>(res).map((r) => r.id);
      expect(ids).toContain(low);
      expect(ids.indexOf(high)).toBeLessThan(ids.indexOf(low));
    });
  });
});
